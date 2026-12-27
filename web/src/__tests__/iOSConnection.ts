import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import type { ReceivableData } from '../Connection'
import type RemoteObservableEvent from '../RemoteObservableEvent'

import { ErrorMessages } from '../Client'
import iOSConnection from '../iOSConnection'
import iOSConnector from '../iOSConnector'
import AsyncIterableSubject from '../lib/AsyncIterableSubject'
import wait from '../lib/wait'
import StringClient from '../StringClient'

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
  vi.restoreAllMocks()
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
  ['an extra $ in its name', 'a$b$', '1', 1],
  ['an extra $ in its name and no data', 'a$b$', '', null],
  ['an extra $ in its name and data', 'a$b$', '{"$c":"$5"}', { $c: '$5' }],
  ['an extra $ before a number in its name', 'a$1$', '2', 2],
])('should receive an event with %s', async (_, observable, message, data) => {
  const { onReceive, source } = await connect()
  source.emit(observable + message)
  expect(onReceive.mock.calls).toEqual([[{ observable, data }]])
})

it.each([
  ['invalid JSON', 'count${'],
  ['invalid JSON and an extra $ in its name', 'a$b${'],
  ['no observable name', '{"count":1}'],
])('should ignore an event with %s', async (_, message) => {
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { onReceive, source } = await connect()
  expect(() => {
    source.emit(message)
  }).not.toThrow()
  expect(onReceive).not.toHaveBeenCalled()
  expect(logError).toHaveBeenCalledTimes(1)

  source.emit('count$1')
  expect(onReceive.mock.calls).toEqual([[{ observable: 'count$', data: 1 }]])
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
  ['user.getName', 'user.getName'],
  ['a?b', 'a%3Fb'],
  ['a#b', 'a%23b'],
  ['a%2Fb', 'a%252Fb'],
  ['a b', 'a%20b'],
  ['a\nb', 'a%0Ab'],
  ['é😀', '%C3%A9%F0%9F%98%80'],
  ['...', '...'],
])('should escape the function name %j', async (name, escapedName) => {
  const { connection, fetch } = await connect()
  connection.send({ ...request, function: name })
  expect(fetch.mock.calls[0][0]).toBe(
    `peregrine:///__rpc__/invoke/${escapedName}`,
  )
})

it.each(['', '.', '..', '/', 'a/b', '/a', 'a/'])(
  'should not call a function with the unsupported name %j',
  async (name) => {
    const { connection, fetch } = await connect()
    expect(() => {
      connection.send({ ...request, function: name })
    }).toThrow(`Function name is not supported on iOS: '${name}'`)
    expect(fetch).not.toHaveBeenCalled()
  },
)

it('should reject a call to a function with an unsupported name', async () => {
  const connector = new iOSConnector({
    context: {} as Window,
    events: new AsyncIterableSubject<RemoteObservableEvent>(),
  })
  const connected = connector.connect()
  FakeEventSource.last.onopen?.()
  await connected

  await expect(
    connector.invoke({ ...request, function: 'a/b' }),
  ).rejects.toThrow("Function name is not supported on iOS: 'a/b'")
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
  ['null', 'application/json; charset=utf-8', 'null', null],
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
  const received = await invoke(async () =>
    Response.json(error, { status: 400 }),
  )
  expect(received).toEqual([{ id: '1', status: 'error', error }])
})

it.each([
  ['text', 'Unknown RPC operation: a', 'Unknown RPC operation: a'],
  ['text that is valid JSON', '{"message":"No"}', '{"message":"No"}'],
  ['no text', '', ErrorMessages.BAD_RESPONSE],
])(
  'should pass on a plain text error response with %s',
  async (_, body, message) => {
    const headers = { 'Content-Type': 'text/plain; charset=utf-8' }
    const received = await invoke(
      async () => new Response(body, { status: 404, headers }),
    )
    const error = { message, code: null }
    expect(received).toEqual([{ id: '1', status: 'error', error }])
  },
)

it.each([
  ['invalid JSON', 200, '{', /^SyntaxError: /, null],
  ['an error that is invalid JSON', 500, 'Oops', /^SyntaxError: /, null],
  ['an error that is null', 400, 'null', ErrorMessages.BAD_RESPONSE, null],
  ['an error without a message', 400, '{}', ErrorMessages.BAD_RESPONSE, null],
  [
    'an error with a message of the wrong type',
    400,
    '{"message":1,"code":"DENIED"}',
    ErrorMessages.BAD_RESPONSE,
    'DENIED',
  ],
  ['an error without a code', 400, '{"message":"No"}', 'No', null],
  [
    'an error with a code of the wrong type',
    400,
    '{"message":"No","code":1}',
    'No',
    null,
  ],
])(
  'should reject a call that receives %s',
  async (_, status, body, message, code) => {
    const headers = { 'Content-Type': 'application/json' }
    const fetch = async () => new Response(body, { status, headers })
    const events = new AsyncIterableSubject<RemoteObservableEvent>()
    const context = { fetch } as unknown as Window
    const connector = new iOSConnector({ context, events })
    const client = new StringClient({ connector, events })
    const connected = client.connect()
    await vi.waitFor(() => {
      expect(FakeEventSource.last.onopen).not.toBeNull()
    })
    FakeEventSource.last.onopen?.()
    await connected

    await expect(client.invoke('echo')).rejects.toMatchObject({
      name: 'ClientError',
      message: expect.stringMatching(message) as string,
      code,
    })
  },
)

it('should reject a call with an argument that cannot be converted', async () => {
  const fetch = vi.fn<Window['fetch']>(async () => new Response())
  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context, events })
  const client = new StringClient<{
    echo: (data: object) => Promise<unknown>
  }>({ connector, events })
  const connected = client.connect()
  await wait(0)
  FakeEventSource.last.onopen?.()
  await connected

  const circular: Record<string, unknown> = {}
  circular.self = circular
  await expect(client.invoke('echo', circular)).rejects.toMatchObject({
    name: 'ClientError',
    message: expect.stringContaining('circular structure') as string,
    code: null,
  })
  expect(fetch).not.toHaveBeenCalled()
})

it('should not keep a call to a function with an unsupported name', async () => {
  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const connector = new iOSConnector({ context: {} as Window, events })
  const client = new StringClient({ connector, events })
  const connected = client.connect()
  await wait(0)
  FakeEventSource.last.onopen?.()
  await connected

  await expect(client.invoke('a/b')).rejects.toThrow(
    "Function name is not supported on iOS: 'a/b'",
  )
  expect(connector['invocations'].size).toBe(0)
})

it('should not keep a call after its response', async () => {
  const fetch = async () => new Response('hi')
  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context, events })
  const connected = connector.connect()
  FakeEventSource.last.onopen?.()
  await connected

  const call = connector.invoke(request)
  expect(connector['invocations'].size).toBe(1)
  await call
  expect(connector['invocations'].size).toBe(0)
})

it('should reject waiting calls when the client disconnects', async () => {
  const respond: ((response: Response) => void)[] = []
  const fetch = () =>
    new Promise<Response>((resolve) => {
      respond.push(resolve)
    })
  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context, events })
  const client = new StringClient<
    Record<'a' | 'b' | 'c', () => Promise<unknown>>
  >({ connector, events })

  const connectClient = async () => {
    const connected = client.connect()
    await wait(0)
    FakeEventSource.last.onopen?.()
    await connected
  }

  const text = (body: string) =>
    new Response(body, { headers: { 'Content-Type': 'text/plain' } })

  await connectClient()
  const calls = Promise.allSettled([client.invoke('a'), client.invoke('b')])
  await wait(0)
  expect(respond).toHaveLength(2)

  await client.disconnect()
  expect(connector['invocations'].size).toBe(0)

  await connectClient()
  const newCall = client.invoke('c')
  await wait(0)

  // The first request can still finish, but its call has already failed.
  const logDebug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  respond[0](text('late'))
  await wait(0)
  expect(logDebug.mock.calls).toContainEqual(
    expect.arrayContaining([
      expect.stringContaining('could not find invocation'),
    ]),
  )

  respond[2](text('new'))
  expect(await newCall).toBe('new')
  const reason = new Error(ErrorMessages.NOT_CONNECTED)
  expect(await calls).toEqual([
    { status: 'rejected', reason },
    { status: 'rejected', reason },
  ])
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

const createClient = () => {
  const sources: FakeEventSource[] = []

  vi.stubGlobal(
    'EventSource',
    class extends FakeEventSource {
      constructor(url: URL) {
        super(url)
        sources.push(this)
        setTimeout(() => this.onopen?.())
      }
    },
  )

  const fetch: Window['fetch'] = async (_, init) =>
    new Response(init?.body, { headers: { 'Content-Type': 'text/plain' } })
  const events = new AsyncIterableSubject<RemoteObservableEvent>()
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context, events })
  const client = new StringClient<{
    echo: (data: string) => Promise<string>
    count$: AsyncIterable<number>
  }>({ connector, events })

  const counts: number[] = []
  const count$ = client.get('count$')
  const read = async () => {
    for await (const count of count$) {
      counts.push(count)
    }
  }
  void read()

  const emit = async (count: number) => {
    for (const source of sources) {
      source.emit(`count$${count}`)
    }
    await wait(0)
  }

  return { client, counts, emit }
}

it('should have one connection after connecting while connected', async () => {
  const { client, counts, emit } = createClient()
  await client.connect()
  await client.connect()
  await emit(1)
  expect(counts).toEqual([1])

  await client.disconnect()
  await emit(2)
  expect(counts).toEqual([1])
})

it('should have one connection after connecting while connecting', async () => {
  const { client, counts, emit } = createClient()
  const first = client.connect()
  const call = client.invoke('echo', 'hi')
  await Promise.all([first, client.connect()])
  expect(await call).toBe('hi')
  await emit(1)
  expect(counts).toEqual([1])

  await client.disconnect()
  await emit(2)
  expect(counts).toEqual([1])
})

it('should be connected after connecting while disconnecting', async () => {
  const { client, counts, emit } = createClient()
  await client.connect()
  const disconnecting = client.disconnect()
  const connecting = client.connect()
  const call = client.invoke('echo', 'first')
  await Promise.all([disconnecting, connecting])
  expect(await call).toBe('first')
  expect(await client.invoke('echo', 'second')).toBe('second')
  await emit(1)
  expect(counts).toEqual([1])
})
