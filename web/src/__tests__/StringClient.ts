import { from } from 'rxjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type Connection from '../Connection'
import type { SendableData } from '../Connection'

import AndroidConnector from '../AndroidConnector'
import BaseConnector from '../BaseConnector'
import { ErrorMessages } from '../Client'
import assert from '../lib/assert'
import Deferred from '../lib/Deferred'
import wait from '../lib/wait'
import StringClient from '../StringClient'

class TestConnector extends BaseConnector {
  readonly observers: { id: string; name: string }[] = []

  createConnection(): Connection {
    return {
      connect: async () => undefined,
      disconnect: async () => undefined,
      send: (data: SendableData) => {
        if (data.type === 'subscribe') {
          this.observers.push({ id: data.id, name: data.observable })
        } else if (data.type === 'unsubscribe') {
          const index = this.observers.findIndex(({ id }) => id === data.id)
          assert(index !== -1, 'Not subscribed.')
          this.observers.splice(index, 1)
        }
      },
      receive: () => undefined,
    }
  }

  async url(path: string): Promise<URL> {
    return new URL(path)
  }

  answer(
    index: number,
    event:
      | { status: 'next'; data: unknown }
      | { status: 'done' }
      | { status: 'error'; error: { message: string; code: string | null } },
  ): void {
    this.handleRemoteObservableEvent({
      type: 'event',
      id: this.observers[index].id,
      ...event,
    })
  }

  /**
   * Receive an event the way a connection does: synchronously.
   */
  emit(name: string, data: unknown): void {
    for (const entry of this.observers) {
      if (entry.name === name) {
        this.handleRemoteObservableEvent({
          type: 'event',
          id: entry.id,
          status: 'next',
          data,
        })
      }
    }
  }
}

const createClient = async () => {
  type Interface = {
    a$: AsyncIterable<number>
    b$: AsyncIterable<number>
    echo: (data: string) => Promise<unknown>
  }

  const connector = new TestConnector({ context: {} as Window })
  const client = new StringClient<Interface>({ connector })
  await client.connect()

  return { client, connector }
}

const range = (length: number) => Array.from({ length }, (_, i) => i + 1)

/**
 * Let all pending promise callbacks run.
 */
const flush = () => wait(0)

const collect = <T>(iterable: AsyncIterable<T>): T[] => {
  const values: T[] = []

  const read = async () => {
    for await (const value of iterable) {
      values.push(value)
    }
  }

  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  read()

  return values
}

beforeEach(() => {
  vi.spyOn(console, 'debug').mockImplementation(() => undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('should deliver every event to a slow reader without delaying others', async () => {
  const { client, connector } = await createClient()
  const slow = client.get('a$')[Symbol.asyncIterator]()
  const first = slow.next()
  const fast = collect(client.get('a$'))

  for (const n of range(5)) {
    connector.emit('a$', n)
    await flush()
  }

  expect(fast).toEqual(range(5))
  expect(await first).toEqual({ value: 1, done: false })

  for (const n of [2, 3, 4, 5]) {
    expect(await slow.next()).toEqual({ value: n, done: false })
  }
})

it('should deliver a synchronous burst of events in order', async () => {
  const { client, connector } = await createClient()
  const a = collect(client.get('a$'))
  const b = collect(client.get('b$'))

  for (const n of range(100)) {
    connector.emit('a$', n)
    connector.emit('b$', -n)
  }

  await flush()

  expect(a).toEqual(range(100))
  expect(b).toEqual(range(100).map((n) => -n))
})

it('should deliver a synchronous burst of events to an rxjs observable', async () => {
  const { client, connector } = await createClient()
  const values: number[] = []
  from(client.get('a$')).subscribe((value) => {
    values.push(value)
  })

  for (const n of range(100)) {
    connector.emit('a$', n)
  }
  await flush()

  expect(values).toEqual(range(100))
})

it('should keep delivering events when another reader stops or fails', async () => {
  const { client, connector } = await createClient()

  const stop = async () => {
    for await (const value of client.get('a$')) {
      return value
    }
  }

  const fail = async () => {
    for await (const value of client.get('a$')) {
      throw new Error(`failed on ${value}`)
    }
  }

  const stopped = stop()
  const failed = expect(fail()).rejects.toThrow('failed on 1')
  const values = collect(client.get('a$'))

  for (const n of range(3)) {
    connector.emit('a$', n)
  }
  await flush()

  expect(await stopped).toBe(1)
  await failed
  expect(values).toEqual(range(3))
})

it('should subscribe when an observable is read, not when it is accessed', async () => {
  const { client, connector } = await createClient()
  const a$ = client.get('a$')
  await flush()
  expect(connector.observers).toHaveLength(0)

  const first = collect(a$)
  const second = collect(a$)
  expect(connector.observers).toHaveLength(2)

  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(1, { status: 'next', data: 2 })
  await flush()
  expect(first).toEqual([1])
  expect(second).toEqual([2])
})

it('should subscribe on every connection while an observable is read', async () => {
  const connector = new TestConnector({ context: {} as Window })
  const client = new StringClient<{ a$: AsyncIterable<number> }>({ connector })
  const values = collect(client.get('a$'))

  await client.connect()
  expect(connector.observers).toHaveLength(1)
  connector.emit('a$', 1)

  await client.disconnect()
  expect(connector.observers).toHaveLength(0)
  await flush()
  expect(values).toEqual([1])

  await client.connect()
  expect(connector.observers).toHaveLength(1)
  connector.emit('a$', 2)
  await flush()
  expect(values).toEqual([1, 2])
})

it('should not subscribe for a reader that stopped before connecting', async () => {
  const connector = new TestConnector({ context: {} as Window })
  const client = new StringClient<{ a$: AsyncIterable<number> }>({ connector })
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const next = reader.next()
  await reader.return?.()
  await client.connect()

  expect(await next).toEqual({ value: undefined, done: true })
  expect(connector.observers).toHaveLength(0)
})

it('should unsubscribe when a loop from before connecting stops', async () => {
  const connector = new TestConnector({ context: {} as Window })
  const client = new StringClient<{ a$: AsyncIterable<number> }>({ connector })
  const reader = client.get('a$')[Symbol.asyncIterator]()
  await client.connect()
  await client.disconnect()
  await client.connect()
  expect(connector.observers).toHaveLength(1)

  await reader.return?.()
  expect(connector.observers).toHaveLength(0)
})

it('should subscribe before a function call that follows', async () => {
  const { client, connector } = await createClient()
  const order: string[] = []
  const subscribe = connector.subscribe.bind(connector)
  vi.spyOn(connector, 'subscribe').mockImplementation((...args) => {
    order.push('subscribe')
    return subscribe(...args)
  })
  vi.spyOn(connector, 'invoke').mockImplementation(async ({ id }) => {
    order.push('call')
    return { type: 'response', id, status: 'success', data: '' }
  })

  void collect(client.get('a$'))
  await client.get('echo')('hi')
  await client.disconnect()
  const connecting = client.connect()
  await client.get('echo')('hi')
  await connecting

  expect(order).toEqual(['subscribe', 'call', 'subscribe', 'call'])
})

it('should unsubscribe when a loop breaks', async () => {
  const { client, connector } = await createClient()
  const read = async () => {
    for await (const value of client.get('a$')) {
      if (value === 2) {
        return value
      }
    }
  }
  const reading = read()

  for (const n of range(3)) {
    connector.emit('a$', n)
  }

  expect(await reading).toBe(2)
  expect(connector.observers).toHaveLength(0)
})

it('should end a loop after the last event', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(0, { status: 'done' })
  expect(connector.observers).toHaveLength(0)

  expect(await reader.next()).toEqual({ value: 1, done: false })
  expect(await reader.next()).toEqual({ value: undefined, done: true })
  expect(await reader.next()).toEqual({ value: undefined, done: true })
  expect(connector.observers).toHaveLength(0)
})

it('should throw an error once, after the last event', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const error = { message: 'No', code: 'NO' }
  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(0, { status: 'error', error })

  expect(await reader.next()).toEqual({ value: 1, done: false })
  await expect(reader.next()).rejects.toMatchObject(error)
  expect(await reader.next()).toEqual({ value: undefined, done: true })
  expect(connector.observers).toHaveLength(0)
})

it.each([
  ['ended', { status: 'done' } as const],
  [
    'failed',
    { status: 'error', error: { message: 'No', code: null } } as const,
  ],
])(
  'should not subscribe again for a loop that has %s',
  async (_, lastEvent) => {
    const { client, connector } = await createClient()
    const reader = client.get('a$')[Symbol.asyncIterator]()
    connector.answer(0, lastEvent)
    await Promise.allSettled([reader.next()])
    await client.disconnect()
    await client.connect()

    expect(connector.observers).toHaveLength(0)
  },
)

it('should not subscribe again for a loop that stopped', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  expect(await reader.return?.()).toEqual({ value: undefined, done: true })
  await client.disconnect()
  await client.connect()

  expect(connector.observers).toHaveLength(0)
})

it('should ignore events that arrive after a loop stopped', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const other = collect(client.get('a$'))
  const [{ id }] = connector.observers
  await reader.return?.()

  expect(() => {
    connector['handleRemoteObservableEvent']({
      type: 'event',
      id,
      status: 'next',
      data: 1,
    })
  }).not.toThrow()
  await flush()
  expect(await reader.next()).toEqual({ value: undefined, done: true })
  expect(other).toEqual([])
})

it('should subscribe once for a loop that starts while connecting', async () => {
  const connector = new TestConnector({ context: {} as Window })
  const connection = connector.createConnection()
  const connected = new Deferred<void>()
  vi.spyOn(connector, 'createConnection').mockReturnValue(connection)
  vi.spyOn(connection, 'connect').mockReturnValue(connected.promise)
  const client = new StringClient<{ a$: AsyncIterable<number> }>({ connector })
  const connecting = client.connect()
  await flush()
  const values = collect(client.get('a$'))
  expect(connector.observers).toHaveLength(0)

  connected.resolve()
  await connecting
  expect(connector.observers).toHaveLength(1)
  connector.emit('a$', 1)
  await flush()
  expect(values).toEqual([1])
})

it('should wait for the next connection when a loop starts while disconnecting', async () => {
  const connector = new TestConnector({ context: {} as Window })
  const connection = connector.createConnection()
  const disconnected = new Deferred<void>()
  vi.spyOn(connector, 'createConnection').mockReturnValue(connection)
  vi.spyOn(connection, 'disconnect').mockReturnValue(disconnected.promise)
  const client = new StringClient<{ a$: AsyncIterable<number> }>({ connector })
  await client.connect()

  const disconnecting = client.disconnect()
  await flush()
  const values = [collect(client.get('a$'))]
  expect(connector.observers).toHaveLength(0)
  disconnected.resolve()
  await disconnecting
  values.push(collect(client.get('a$')))
  expect(connector.observers).toHaveLength(0)

  await client.connect()
  expect(connector.observers).toHaveLength(2)
  connector.emit('a$', 1)
  await flush()
  expect(values).toEqual([[1], [1]])
})

it('should keep a loop waiting when connecting fails', async () => {
  const connector = new TestConnector({ context: {} as Window })
  const client = new StringClient<{ a$: AsyncIterable<number> }>({ connector })
  const connection = connector.createConnection()
  vi.spyOn(connection, 'connect').mockRejectedValueOnce(new Error('No'))
  vi.spyOn(connector, 'createConnection').mockReturnValue(connection)
  const values = collect(client.get('a$'))
  await expect(client.connect()).rejects.toThrow('No')
  expect(connector.observers).toHaveLength(0)

  await client.connect()
  connector.emit('a$', 1)
  await flush()
  expect(values).toEqual([1])
})

it('should answer waiting requests in order when an observable fails', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const requests = [reader.next(), reader.next(), reader.next()]
  const error = { message: 'No', code: 'NO' }
  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(0, { status: 'error', error })

  expect(await settle(requests)).toEqual([
    { value: 1, done: false },
    expect.objectContaining({ name: 'ClientError', ...error }),
    { value: undefined, done: true },
  ])
})

type EchoInterface = { echo: (data: string) => Promise<string> }

/**
 * Create a client whose connection attempts wait to be settled by the test.
 */
const createPendingClient = () => {
  const connector = new TestConnector({ context: {} as Window })
  const attempts: Deferred<void>[] = []

  vi.spyOn(connector, 'connect').mockImplementation(() => {
    const attempt = new Deferred<void>()
    attempts.push(attempt)
    return attempt.promise
  })
  vi.spyOn(connector, 'disconnect').mockResolvedValue()
  vi.spyOn(connector, 'url').mockResolvedValue(new URL('test://file'))
  vi.spyOn(connector, 'invoke').mockImplementation(async ({ id, data }) => ({
    type: 'response',
    id,
    status: 'success',
    data,
  }))

  return { client: new StringClient<EchoInterface>({ connector }), attempts }
}

/**
 * Get the results of promises, without waiting for those that are pending.
 */
const settle = (promises: Promise<unknown>[]): Promise<unknown[]> => {
  const timeout = async () => {
    await flush()
    return 'pending'
  }

  return Promise.all(
    promises.map(async (promise) => {
      try {
        return await Promise.race([promise, timeout()])
      } catch (error) {
        return error
      }
    }),
  )
}

const callAll = (client: StringClient<EchoInterface>) => [
  client.get('echo')('hi'),
  client.url('file'),
  client.disconnect(),
]

const notConnected = new Error(ErrorMessages.NOT_CONNECTED)

it('should reject calls that wait for a connection that fails', async () => {
  const { client, attempts } = createPendingClient()
  const connecting = client.connect()
  const calls = callAll(client)
  await flush()
  const error = new Error('no connection')
  attempts[0].reject(error)

  expect(await settle([connecting, ...calls])).toEqual([
    error,
    error,
    error,
    error,
  ])
})

it('should complete calls that wait for a connection that succeeds', async () => {
  const { client, attempts } = createPendingClient()
  const connecting = client.connect()
  const calls = [client.get('echo')('hi'), client.url('file')]
  expect(await settle(calls)).toEqual(['pending', 'pending'])
  attempts[0].resolve()
  await connecting

  expect(await settle(calls)).toEqual(['hi', new URL('test://file')])
})

it('should not be connected after a failure until it connects again', async () => {
  const { client, attempts } = createPendingClient()
  const failing = client.connect()
  await flush()
  attempts[0].reject(new Error('no connection'))
  await expect(failing).rejects.toThrow('no connection')

  expect(await settle(callAll(client))).toEqual([
    notConnected,
    notConnected,
    notConnected,
  ])

  const connecting = client.connect()
  await flush()
  attempts[1].resolve()
  await connecting

  expect(await settle(callAll(client))).toEqual([
    'hi',
    new URL('test://file'),
    undefined,
  ])
})

it('should not be connected after the platform is not recognized', async () => {
  const client = new StringClient<EchoInterface>()
  const context = { navigator: { userAgent: '' } } as Window
  await expect(client.connect(context)).rejects.toThrow(
    ErrorMessages.UNKNOWN_PLATFORM,
  )

  expect(await settle(callAll(client))).toEqual([
    notConnected,
    notConnected,
    notConnected,
  ])
})

it('should say that a context is required when connecting without one', async () => {
  vi.spyOn(AndroidConnector.prototype, 'connect').mockResolvedValue()
  const client = new StringClient<EchoInterface>()
  await expect(client.connect()).rejects.toThrow(
    '`connect()` requires a context, such as `window`.',
  )

  expect(await settle(callAll(client))).toEqual([
    notConnected,
    notConnected,
    notConnected,
  ])

  await client.connect({ navigator: { userAgent: 'Android' } } as Window)
  expect(await client.url('file')).toEqual(
    new URL('https://peregrine/__user__/file'),
  )
})

it('should use the global window when connecting without a context', async () => {
  vi.spyOn(AndroidConnector.prototype, 'connect').mockResolvedValue()
  const client = new StringClient<EchoInterface>()
  vi.stubGlobal('window', { navigator: { userAgent: 'Android' } })
  await client.connect()

  expect(await client.url('file')).toEqual(
    new URL('https://peregrine/__user__/file'),
  )
})

it('should prefer an explicit context over the global window', async () => {
  vi.spyOn(AndroidConnector.prototype, 'connect').mockResolvedValue()
  vi.stubGlobal('window', { navigator: { userAgent: '' } })
  const client = new StringClient<EchoInterface>()
  await client.connect({ navigator: { userAgent: 'Android' } } as Window)

  expect(await client.url('file')).toEqual(
    new URL('https://peregrine/__user__/file'),
  )
})

it('should only reject connect() when it fails and no calls wait', async () => {
  const onUnhandledRejection = vi.fn()
  process.on('unhandledRejection', onUnhandledRejection)

  try {
    const { client, attempts } = createPendingClient()
    const connecting = client.connect()
    await flush()
    attempts[0].reject(new Error('no connection'))
    await expect(connecting).rejects.toThrow('no connection')
    await flush()
  } finally {
    process.off('unhandledRejection', onUnhandledRejection)
  }

  expect(onUnhandledRejection).not.toHaveBeenCalled()
})

it('should share a connection attempt that fails', async () => {
  const { client, attempts } = createPendingClient()
  const connecting = [client.connect(), client.connect()]
  await flush()
  expect(attempts).toHaveLength(1)
  const error = new Error('no connection')
  attempts[0].reject(error)

  expect(await settle(connecting)).toEqual([error, error])
  expect(await settle(callAll(client))).toEqual([
    notConnected,
    notConnected,
    notConnected,
  ])
})

it('should connect again after an attempt that was disconnected fails', async () => {
  const { client, attempts } = createPendingClient()
  const first = client.connect()
  const disconnecting = client.disconnect()
  const second = client.connect()
  const call = client.get('echo')('hi')
  await flush()
  expect(attempts).toHaveLength(1)
  const error = new Error('no connection')
  attempts[0].reject(error)

  expect(await settle([first, disconnecting, second, call])).toEqual([
    error,
    error,
    'pending',
    'pending',
  ])

  attempts[1].resolve()
  expect(await settle([second, call])).toEqual([undefined, 'hi'])
  expect(await settle([client.get('echo')('hi')])).toEqual(['hi'])
})

it('should run overlapping calls one after the other', async () => {
  const { client, attempts } = createPendingClient()
  const calls = [
    client.connect(),
    client.disconnect(),
    client.connect(),
    client.disconnect(),
    client.connect(),
  ]

  for (const n of [1, 2, 3]) {
    await flush()
    expect(attempts).toHaveLength(n)
    attempts[n - 1].resolve()
  }

  expect(await settle(calls)).toEqual(calls.map(() => undefined))
  expect(await settle([client.get('echo')('hi')])).toEqual(['hi'])
})

it('should reject disconnecting while disconnecting', async () => {
  const { client } = await createClient()
  const disconnecting = [client.disconnect(), client.disconnect()]
  expect(await settle(disconnecting)).toEqual([undefined, notConnected])

  await client.connect()
  expect(await settle([client.disconnect()])).toEqual([undefined])
})

it('should reject waiting calls even if disconnecting fails', async () => {
  const onUnhandledRejection = vi.fn()
  process.on('unhandledRejection', onUnhandledRejection)

  try {
    const connector = new TestConnector({ context: {} as Window })
    const connection = connector.createConnection()
    const error = new Error('no disconnection')
    vi.spyOn(connector, 'createConnection').mockReturnValue(connection)
    vi.spyOn(connection, 'disconnect').mockRejectedValue(error)
    const client = new StringClient<EchoInterface>({ connector })
    await client.connect()
    const call = client.get('echo')('hi')
    expect(await settle([call])).toEqual(['pending'])

    expect(await settle([client.disconnect(), call])).toEqual([
      error,
      notConnected,
    ])
    expect(connector['invocations'].size).toBe(0)
    await flush()
  } finally {
    process.off('unhandledRejection', onUnhandledRejection)
  }

  expect(onUnhandledRejection).not.toHaveBeenCalled()
})

it('should pass the argument to a function and throw its error', async () => {
  const { client, connector } = await createClient()
  const error = { message: 'No', code: 'NO' }
  const invoke = vi
    .spyOn(connector, 'invoke')
    .mockImplementation(async ({ id }) => ({
      type: 'response',
      id,
      status: 'error',
      error,
    }))

  await expect(client.invoke('echo', 'hi')).rejects.toMatchObject({
    name: 'ClientError',
    ...error,
  })
  expect(invoke.mock.calls).toEqual([
    [
      {
        type: 'invoke',
        id: expect.any(String) as string,
        function: 'echo',
        data: 'hi',
      },
    ],
  ])
})

it('should get the same function every time', () => {
  const client = new StringClient<EchoInterface>()
  expect(client.get('echo')).toBe(client.get('echo'))
})

it('should not invoke an observable or get an endpoint without a name', () => {
  const client = new StringClient()
  expect(() => client.invoke('a$')).toThrow(ErrorMessages.BAD_INVOCATION)
  expect(() => client.get(1 as unknown as string)).toThrow(
    ErrorMessages.BAD_ENDPOINT_NAME,
  )
})

it('should ignore slashes at the start of a path', async () => {
  const { client, connector } = await createClient()
  const url = vi.spyOn(connector, 'url').mockResolvedValue(new URL('test://a'))
  await client.url('//photos/a.jpg')
  expect(url).toHaveBeenCalledWith('photos/a.jpg')
})
