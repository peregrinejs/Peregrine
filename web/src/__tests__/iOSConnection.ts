import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { ReceivableData } from '../Connection'

import { ErrorMessages } from '../Client'
import iOSConnection from '../iOSConnection'
import wait from '../lib/wait'

class FakeEventSource {
  static last: FakeEventSource

  onopen: (() => void) | null = null
  onmessage: ((event: { data: string }) => void) | null = null
  closed = false

  constructor(readonly url: URL) {
    FakeEventSource.last = this
  }

  emit(data: string): void {
    if (!this.closed) {
      this.onmessage?.({ data })
    }
  }

  close(): void {
    this.closed = true
  }
}

const request = { id: '1', function: 'echo', data: 'hi' }

const createConnection = () => {
  const fetch = vi.fn<Window['fetch']>(async () => new Response())
  const onReceive = vi.fn<(data: ReceivableData) => void>()
  const connection = new iOSConnection({
    rpcURL: new URL('peregrine:///__rpc__/'),
    context: { fetch } as unknown as Window,
    onReceive,
  })

  return { connection, fetch, onReceive }
}

const connect = async () => {
  const result = createConnection()
  const connected = result.connection.connect()
  const source = FakeEventSource.last
  source.onopen?.()
  await connected

  return { ...result, source }
}

/**
 * Call a function, and return everything that the connection receives.
 */
const invoke = async (respond: () => Promise<Response>) => {
  const { connection, fetch, onReceive } = await connect()
  fetch.mockImplementation(respond)
  connection.send(request)
  await vi.waitFor(() => {
    expect(onReceive).toHaveBeenCalled()
  })

  return onReceive.mock.calls.map(([data]) => data)
}

beforeEach(() => {
  vi.stubGlobal('EventSource', FakeEventSource)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('should connect once the event source opens', async () => {
  const { connection } = createConnection()
  const connected = connection.connect()
  const source = FakeEventSource.last
  expect(source.url.href).toBe('peregrine:///__rpc__/subscribe')

  await wait(0)
  expect(await Promise.race([connected, Promise.resolve('pending')])).toBe(
    'pending',
  )

  source.onopen?.()
  await connected
})

it.each([
  ['data', 'count$', '{"count":1}', { count: 1 }],
  ['no data', 'ping$', '', null],
  ['data that contains $', 'price$', '"$5 or US$5"', '$5 or US$5'],
])('should receive an event with %s', async (_, observable, message, data) => {
  const { onReceive, source } = await connect()
  source.emit(observable + message)
  expect(onReceive.mock.calls).toEqual([[{ observable, data }]])
})

it.each([
  ['text', 'héllo', 'héllo'],
  ['JSON', { name: 'héllo' }, '{"name":"héllo"}'],
])('should call a function with %s', async (_, data, expectedBody) => {
  const { connection, fetch } = await connect()
  connection.send({ ...request, data })
  expect(fetch).toHaveBeenCalledTimes(1)

  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('peregrine:///__rpc__/invoke/echo')
  expect(init?.method).toBe('POST')
  expect(await new Response(init?.body).text()).toBe(expectedBody)
})

it.each([
  ['an ArrayBuffer', new Uint8Array([0, 1, 254, 255]).buffer, [0, 1, 254, 255]],
  ['an empty ArrayBuffer', new ArrayBuffer(0), []],
  ['a Uint8Array', new Uint8Array([0, 1, 254, 255]), [0, 1, 254, 255]],
  [
    'part of a buffer',
    new Uint8Array([0, 1, 254, 255]).subarray(1, 3),
    [1, 254],
  ],
  [
    'a DataView',
    new DataView(new Uint8Array([0, 1, 254, 255]).buffer, 2),
    [254, 255],
  ],
])('should call a function with %s', async (_, data, expectedBytes) => {
  const { connection, fetch } = await connect()
  connection.send({ ...request, data })

  const body = await new Response(fetch.mock.calls[0][1]?.body).arrayBuffer()
  expect([...new Uint8Array(body)]).toEqual(expectedBytes)
})

it.each([
  ['JSON', 'application/json; charset=utf-8', '{"a":1}', { a: 1 }],
  ['text', 'text/plain; charset=utf-8', '{"a":1}', '{"a":1}'],
  [
    'binary',
    'application/octet-stream',
    new Uint8Array([0, 255]),
    new Uint8Array([0, 255]).buffer,
  ],
])('should receive a %s response', async (_, contentType, body, data) => {
  const headers = { 'Content-Type': contentType }
  const received = await invoke(async () => new Response(body, { headers }))
  expect(received).toStrictEqual([{ id: '1', status: 'success', data }])
})

it('should pass on an error response', async () => {
  const error = { message: 'No', code: 'DENIED' }
  const body = JSON.stringify(error)
  const received = await invoke(async () => new Response(body, { status: 400 }))
  expect(received).toEqual([{ id: '1', status: 'error', error }])
})

it('should report a failed fetch as an error response', async () => {
  const received = await invoke(async () => {
    throw new TypeError('Load failed')
  })
  const error = { message: 'TypeError: Load failed', code: null }
  expect(received).toEqual([{ id: '1', status: 'error', error }])
})

it('should stop sending and receiving after it disconnects', async () => {
  const { connection, fetch, onReceive, source } = await connect()
  await connection.disconnect()
  source.emit('count$1')
  expect(onReceive).not.toHaveBeenCalled()
  expect(() => {
    connection.send(request)
  }).toThrow(ErrorMessages.NOT_CONNECTED)
  expect(fetch).not.toHaveBeenCalled()
})
