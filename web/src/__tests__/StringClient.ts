import v8 from 'node:v8'
import vm from 'node:vm'
import { from } from 'rxjs'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type Connection from '../Connection'
import type RemoteObservableEvent from '../RemoteObservableEvent'

import AndroidConnector from '../AndroidConnector'
import BaseConnector from '../BaseConnector'
import { ErrorMessages } from '../Client'
import AsyncIterableSubject from '../lib/AsyncIterableSubject'
import Deferred from '../lib/Deferred'
import wait from '../lib/wait'
import StringClient from '../StringClient'

class TestConnector extends BaseConnector {
  createConnection(): Connection {
    return {
      connect: async () => undefined,
      disconnect: async () => undefined,
      send: () => undefined,
      receive: () => undefined,
    }
  }

  async url(path: string): Promise<URL> {
    return new URL(path)
  }

  /**
   * Receive an event the way a connection does: synchronously.
   */
  emit(observable: string, data: unknown): void {
    this.handleRemoteObservableEvent({ observable, data })
  }
}

const createClient = async () => {
  type Interface = {
    a$: AsyncIterable<number>
    b$: AsyncIterable<number>
  }

  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const connector = new TestConnector({ context: {} as Window, events })
  const client = new StringClient<Interface>({ connector, events })
  await client.connect()

  return { client, connector }
}

const range = (length: number) => Array.from({ length }, (_, i) => i + 1)

/**
 * Let all pending promise callbacks run.
 */
const flush = () => wait(0)

const collectGarbage = async () => {
  v8.setFlagsFromString('--expose-gc')
  await flush() // a WeakRef keeps its target alive until the current job ends
  const gc = vm.runInNewContext('gc') as () => void
  gc()
}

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

it('should deliver events when another observable is never read', async () => {
  const { client, connector } = await createClient()
  const unread$ = client.get('a$')
  const sameName = collect(client.get('a$'))
  const otherName = collect(client.get('b$'))

  for (const n of range(5)) {
    connector.emit('a$', n)
    connector.emit('b$', n)
    await flush()
  }

  expect(sameName).toEqual(range(5))
  expect(otherName).toEqual(range(5))
  expect(unread$).toBeDefined()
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

it('should deliver every event in order to an observable that is read late', async () => {
  const { client, connector } = await createClient()
  connector.emit('a$', 0)
  await flush()
  const late$ = client.get('a$')

  for (const n of range(2000)) {
    connector.emit('a$', n)
  }

  await flush()
  const values = collect(late$)
  connector.emit('a$', 2001)
  await flush()

  expect(values).toEqual(range(2001))
})

it('should keep delivering events after a disconnect and reconnect', async () => {
  const { client, connector } = await createClient()
  const values = collect(client.get('a$'))

  connector.emit('a$', 1)
  await client.disconnect()
  await client.connect()
  connector.emit('a$', 2)
  await flush()

  expect(values).toEqual([1, 2])
})

it('should ignore events for observables that were never accessed', async () => {
  const { client, connector } = await createClient()
  const values = collect(client.get('a$'))

  connector.emit('b$', 1)
  connector.emit('unknown$', 2)
  connector.emit('a$', 3)
  await flush()

  expect(values).toEqual([3])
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

it('should only keep events in memory for observables that are kept', async () => {
  const { client, connector } = await createClient()

  const emitTracked = (name: string) => {
    const data = {}
    connector.emit(name, data)
    return new WeakRef(data)
  }

  client.get('a$')
  const kept$ = client.get('b$')
  const dropped = emitTracked('a$')
  const kept = emitTracked('b$')
  vi.mocked(console.debug).mockClear() // the mock holds on to logged events
  await collectGarbage()

  expect(dropped.deref()).toBeUndefined()
  expect(kept.deref()).toBeDefined()

  const values = collect<unknown>(kept$)
  await flush()
  expect(values).toEqual([{}])
  await client.disconnect() // keeps the client itself in memory until here
})

type EchoInterface = { echo: (data: string) => Promise<string> }

/**
 * Create a client whose connection attempts wait to be settled by the test.
 */
const createPendingClient = () => {
  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const connector = new TestConnector({ context: {} as Window, events })
  const attempts: Deferred<void>[] = []

  vi.spyOn(connector, 'connect').mockImplementation(() => {
    const attempt = new Deferred<void>()
    attempts.push(attempt)
    return attempt.promise
  })
  vi.spyOn(connector, 'disconnect').mockResolvedValue()
  vi.spyOn(connector, 'url').mockResolvedValue(new URL('test://file'))
  vi.spyOn(connector, 'invoke').mockImplementation(async ({ id, data }) => ({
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
    const events = new AsyncIterableSubject<RemoteObservableEvent>()
    const connector = new TestConnector({ context: {} as Window, events })
    const connection = connector.createConnection()
    const error = new Error('no disconnection')
    vi.spyOn(connector, 'createConnection').mockReturnValue(connection)
    vi.spyOn(connection, 'disconnect').mockRejectedValue(error)
    const client = new StringClient<EchoInterface>({ connector, events })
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
