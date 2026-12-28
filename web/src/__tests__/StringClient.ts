import { from } from 'rxjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type Connection from '../Connection'
import type { SendableData } from '../Connection'

import AndroidConnection from '../AndroidConnection'
import AndroidConnector from '../AndroidConnector'
import BaseConnector from '../BaseConnector'
import { ErrorMessages } from '../Client'
import assert from '../lib/assert'
import Deferred from '../lib/Deferred'
import wait from '../lib/wait'
import StringClient from '../StringClient'

class TestConnector extends BaseConnector {
  readonly observers: { id: string; name: string }[] = []

  protected readonly connection: Connection = {
    send: (data: SendableData) => {
      if (data.type === 'subscribe') {
        this.observers.push({ id: data.id, name: data.observable })
      } else if (data.type === 'unsubscribe') {
        const index = this.observers.findIndex(({ id }) => id === data.id)
        assert(index !== -1, 'Not subscribed.')
        this.observers.splice(index, 1)
      }
    },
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

  return { client, connector }
}

const android = { navigator: { userAgent: 'Android' } } as Window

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
  await flush()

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
  await flush()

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
  await flush()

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
  await flush()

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
  await flush()
  expect(connector.observers).toHaveLength(2)

  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(1, { status: 'next', data: 2 })
  await flush()
  expect(first).toEqual([1])
  expect(second).toEqual([2])
})

it('should not connect before the first use', async () => {
  const connector = new TestConnector({ context: android })
  const connect = vi
    .spyOn(AndroidConnector, 'connect')
    .mockResolvedValue(connector as unknown as AndroidConnector)
  const client = new StringClient<{
    a$: AsyncIterable<number>
    echo: (data: string) => Promise<unknown>
  }>({ context: android })
  client.get('echo')
  client.get('a$')
  await flush()
  expect(connect).not.toHaveBeenCalled()

  void collect(client.get('a$'))
  await client.url('test://file')
  await client.url('test://file')
  expect(connect).toHaveBeenCalledTimes(1)
})

it('should not subscribe for a reader that stopped before it connected', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const next = reader.next()
  await reader.return?.()
  await flush()

  expect(await next).toEqual({ value: undefined, done: true })
  expect(connector.observers).toHaveLength(0)
})

it('should subscribe before function calls that follow, and call in order', async () => {
  const { client, connector } = await createClient()
  const order: string[] = []
  const subscribe = connector.subscribe.bind(connector)
  vi.spyOn(connector, 'subscribe').mockImplementation((...args) => {
    order.push('subscribe')
    return subscribe(...args)
  })
  vi.spyOn(connector, 'invoke').mockImplementation(async ({ id, data }) => {
    order.push(data as string)
    return { type: 'response', id, status: 'success', data: '' }
  })

  for (const expected of [
    ['subscribe', 'a', 'b'],
    ['subscribe', 'a', 'b', 'subscribe', 'a', 'b'],
  ]) {
    void collect(client.get('a$'))
    await Promise.all([client.get('echo')('a'), client.get('echo')('b')])
    expect(order).toEqual(expected)
  }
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
  await flush()

  for (const n of range(3)) {
    connector.emit('a$', n)
  }

  expect(await reading).toBe(2)
  expect(connector.observers).toHaveLength(0)
})

it('should end a loop after the last event', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  await flush()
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
  await flush()
  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(0, { status: 'error', error })

  expect(await reader.next()).toEqual({ value: 1, done: false })
  await expect(reader.next()).rejects.toMatchObject(error)
  expect(await reader.next()).toEqual({ value: undefined, done: true })
  expect(connector.observers).toHaveLength(0)
})

it('should ignore events that arrive after a loop stopped', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const other = collect(client.get('a$'))
  await flush()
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
  const connector = new TestConnector({ context: android })
  const connected = new Deferred<void>()
  vi.spyOn(AndroidConnector, 'connect').mockImplementation(async () => {
    await connected.promise
    return connector as unknown as AndroidConnector
  })
  const client = new StringClient<{ a$: AsyncIterable<number> }>({
    context: android,
  })
  const values = collect(client.get('a$'))
  await flush()
  expect(connector.observers).toHaveLength(0)

  connected.resolve()
  await flush()
  expect(connector.observers).toHaveLength(1)
  connector.emit('a$', 1)
  await flush()
  expect(values).toEqual([1])
})

it('should end a loop with the error when it cannot subscribe', async () => {
  const { client, connector } = await createClient()
  const error = new Error('No')
  vi.spyOn(connector, 'subscribe').mockImplementation(() => {
    throw error
  })
  const reader = client.get('a$')[Symbol.asyncIterator]()

  await expect(reader.next()).rejects.toBe(error)
})

it('should answer waiting requests in order when an observable fails', async () => {
  const { client, connector } = await createClient()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const requests = [reader.next(), reader.next(), reader.next()]
  const error = { message: 'No', code: 'NO' }
  await flush()
  connector.answer(0, { status: 'next', data: 1 })
  connector.answer(0, { status: 'error', error })

  expect(await settle(requests)).toEqual([
    { value: 1, done: false },
    expect.objectContaining({ name: 'ClientError', ...error }),
    { value: undefined, done: true },
  ])
})

type EchoInterface = {
  a$: AsyncIterable<number>
  echo: (data: string) => Promise<string>
}

/**
 * Create a client whose connection attempts wait to be settled by the test.
 */
const createPendingClient = () => {
  const connector = new TestConnector({ context: android })
  const attempts: Deferred<void>[] = []

  vi.spyOn(AndroidConnector, 'connect').mockImplementation(async () => {
    const attempt = new Deferred<void>()
    attempts.push(attempt)
    await attempt.promise
    return connector as unknown as AndroidConnector
  })
  vi.spyOn(connector, 'url').mockResolvedValue(new URL('test://file'))
  vi.spyOn(connector, 'subscribe').mockReturnValue('1')
  vi.spyOn(connector, 'invoke').mockImplementation(async ({ id, data }) => ({
    type: 'response',
    id,
    status: 'success',
    data,
  }))

  const client = new StringClient<EchoInterface>({ context: android })

  return { client, attempts }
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

const useAll = (client: StringClient<EchoInterface>) => [
  client.get('echo')('hi'),
  client.url('file'),
  client.get('a$')[Symbol.asyncIterator]().next(),
]

it('should fail every use that waits for a connection that fails', async () => {
  const { client, attempts } = createPendingClient()
  const uses = useAll(client)
  await flush()
  expect(attempts).toHaveLength(1)
  const error = new Error('no connection')
  attempts[0].reject(error)

  expect(await settle(uses)).toEqual([error, error, error])
})

it('should connect again on the next use after a connection fails', async () => {
  const { client, attempts } = createPendingClient()
  const failing = client.url('file')
  await flush()
  attempts[0].reject(new Error('no connection'))
  await expect(failing).rejects.toThrow('no connection')

  const uses = useAll(client)
  expect(await settle(uses)).toEqual(['pending', 'pending', 'pending'])
  expect(attempts).toHaveLength(2)
  attempts[1].resolve()

  expect(await settle(uses)).toEqual(['hi', new URL('test://file'), 'pending'])
  expect(attempts).toHaveLength(2)
})

it('should not leave an unhandled rejection when a connection fails', async () => {
  const onUnhandledRejection = vi.fn()
  process.on('unhandledRejection', onUnhandledRejection)

  try {
    const { client, attempts } = createPendingClient()
    const reader = client.get('a$')[Symbol.asyncIterator]()
    await reader.return?.()
    await flush()
    attempts[0].reject(new Error('no connection'))
    await flush()
  } finally {
    process.off('unhandledRejection', onUnhandledRejection)
  }

  expect(onUnhandledRejection).not.toHaveBeenCalled()
})

it('should fail when the platform is not recognized', async () => {
  const context = { navigator: { userAgent: '' } } as Window
  const client = new StringClient<EchoInterface>({ context })

  await expect(client.url('file')).rejects.toThrow(
    ErrorMessages.UNKNOWN_PLATFORM,
  )
})

it('should look up the global window when it connects', async () => {
  vi.spyOn(AndroidConnection.prototype, 'connect').mockResolvedValue()
  const client = new StringClient<EchoInterface>()
  await expect(client.url('file')).rejects.toThrow(
    'Cannot connect without a `window`.',
  )

  vi.stubGlobal('window', { navigator: { userAgent: 'Android' } })
  expect(await client.url('file')).toEqual(
    new URL('https://peregrine/__user__/file'),
  )
})

it('should prefer the context option over the global window', async () => {
  vi.spyOn(AndroidConnection.prototype, 'connect').mockResolvedValue()
  vi.stubGlobal('window', { navigator: { userAgent: '' } })
  const context = { navigator: { userAgent: 'Android' } } as Window
  const client = new StringClient<EchoInterface>({ context })

  expect(await client.url('file')).toEqual(
    new URL('https://peregrine/__user__/file'),
  )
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
