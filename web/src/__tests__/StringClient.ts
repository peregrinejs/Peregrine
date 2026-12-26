import { from } from 'rxjs'

import BaseConnector from '../BaseConnector'
import type Connection from '../Connection'
import type RemoteObservableEvent from '../RemoteObservableEvent'
import StringClient from '../StringClient'
import AsyncIterableSubject from '../lib/AsyncIterableSubject'
import wait from '../lib/wait'

type Interface = {
  a$: AsyncIterable<number>
  b$: AsyncIterable<number>
}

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
  emit(observable: string, data: number): void {
    this.handleRemoteObservableEvent({ observable, data })
  }
}

const createClient = async () => {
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

const collect = <T>(iterable: AsyncIterable<T>): T[] => {
  const values: T[] = []

  const read = async () => {
    for await (const value of iterable) {
      values.push(value)
    }
  }

  read()

  return values
}

beforeEach(() => {
  jest.spyOn(console, 'debug').mockImplementation(() => undefined)
})

afterEach(() => {
  jest.restoreAllMocks()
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
  expect(b).toEqual(range(100).map(n => -n))
})

it('should deliver a synchronous burst of events to an rxjs observable', async () => {
  const { client, connector } = await createClient()
  const values: number[] = []
  from(client.get('a$')).subscribe(value => values.push(value))

  range(100).forEach(n => connector.emit('a$', n))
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
