import { afterEach, expect, it, vi } from 'vitest'

import type Data from '../Data'
import type { IncomingMessage } from '../Transport'

import ErrorMessages from '../ErrorMessages'
import iOSConnector from '../iOSConnector'
import iOSTransport from '../iOSTransport'
import wait from '../lib/wait'
import StringClient from '../StringClient'

const request = {
  type: 'invoke' as const,
  id: '1',
  function: 'echo',
  data: 'hi',
}

const createTransport = () => {
  const fetch = vi.fn<Window['fetch']>(async () => new Response())
  const onReceive = vi.fn<(message: IncomingMessage) => void>()
  const transport = new iOSTransport({
    rpcURL: new URL('peregrine:///__rpc__/'),
    context: Object.assign(new EventTarget(), { fetch }) as unknown as Window,
    onReceive,
  })

  return { transport, fetch, onReceive }
}

/**
 * Call a function, and return everything that the transport receives.
 */
const invoke = async (respond: () => Promise<Response>) => {
  const { transport, fetch, onReceive } = createTransport()
  fetch.mockImplementation(respond)
  transport.send(request)
  await vi.waitFor(() => {
    expect(onReceive).toHaveBeenCalled()
  })

  return onReceive.mock.calls.map(([data]) => data)
}

afterEach(() => {
  vi.restoreAllMocks()
})

it.each([
  ['text', 'héllo', '"héllo"'],
  ['text that is JSON', '{"a":1}', '"{\\"a\\":1}"'],
  ['an empty text', '', '""'],
  ['a number', 5, '5'],
  ['a boolean', false, 'false'],
  ['half of a surrogate pair', '😀a😀'.slice(0, 4), '"😀a�"'],
  [
    'half of a surrogate pair in an object',
    { a: ['😀'.slice(1)] },
    '{"a":["�"]}',
  ],
  ['null', null, 'null'],
  ['an object', { name: 'héllo' }, '{"name":"héllo"}'],
  ['a date', new Date(0), '"1970-01-01T00:00:00.000Z"'],
  ['no value', undefined, ''],
])('should call a function with %s as JSON', async (_, data, expectedBody) => {
  const { transport, fetch } = createTransport()
  transport.send({ ...request, data: data as Data })
  expect(fetch).toHaveBeenCalledTimes(1)

  const [url, init] = fetch.mock.calls[0]
  expect(url).toBe('peregrine:///__rpc__/invoke/echo')
  expect(init?.method).toBe('POST')
  expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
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
  const { transport, fetch } = createTransport()
  transport.send({ ...request, function: name })
  expect(fetch.mock.calls[0][0]).toBe(
    `peregrine:///__rpc__/invoke/${escapedName}`,
  )
})

it.each(['', '.', '..', '/', 'a/b', '/a', 'a/'])(
  'should not call a function with the unsupported name %j',
  async (name) => {
    const { transport, fetch } = createTransport()
    expect(() => {
      transport.send({ ...request, function: name })
    }).toThrow(`Name is not supported on iOS: '${name}'`)
    expect(fetch).not.toHaveBeenCalled()
  },
)

it('should reject a call to a function with an unsupported name', async () => {
  const connector = new iOSConnector({
    context: {} as Window,
  })

  await expect(
    connector.invoke({ ...request, function: 'a/b' }),
  ).rejects.toThrow("Name is not supported on iOS: 'a/b'")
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
  const { transport, fetch } = createTransport()
  transport.send({ ...request, data })

  const init = fetch.mock.calls[0][1]
  const body = await new Response(init?.body).arrayBuffer()
  expect(init?.headers).toEqual({ 'Content-Type': 'application/octet-stream' })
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
  expect(received).toStrictEqual([
    { type: 'response', id: '1', status: 'success', data },
  ])
})

it('should pass on an error response', async () => {
  const error = { message: 'No', code: 'DENIED' }
  const received = await invoke(async () =>
    Response.json(error, { status: 400 }),
  )
  expect(received).toEqual([
    { type: 'response', id: '1', status: 'error', error },
  ])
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
    expect(received).toEqual([
      { type: 'response', id: '1', status: 'error', error },
    ])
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
    const context = { fetch } as unknown as Window
    const connector = new iOSConnector({ context })
    const client = new StringClient({ connector })

    await expect(client.invoke('echo')).rejects.toMatchObject({
      name: 'ClientError',
      message: expect.stringMatching(message) as string,
      code,
    })
  },
)

it('should reject a call with an argument that cannot be converted', async () => {
  const fetch = vi.fn<Window['fetch']>(async () => new Response())
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context })
  const client = new StringClient<{
    echo: (data: object) => Promise<unknown>
  }>({ connector })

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
  const connector = new iOSConnector({ context: {} as Window })
  const client = new StringClient({ connector })

  await expect(client.invoke('a/b')).rejects.toThrow(
    "Name is not supported on iOS: 'a/b'",
  )
  expect(connector['invocations'].size).toBe(0)
})

it('should not keep a call after its response', async () => {
  const fetch = async () => new Response('hi')
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context })

  const call = connector.invoke(request)
  expect(connector['invocations'].size).toBe(1)
  await call
  expect(connector['invocations'].size).toBe(0)
})

it('should report a failed fetch as an error response', async () => {
  const received = await invoke(async () => {
    throw new TypeError('Load failed')
  })
  const error = { message: 'TypeError: Load failed', code: null }
  expect(received).toEqual([
    { type: 'response', id: '1', status: 'error', error },
  ])
})

/**
 * Create a client for a native side that keeps the requests for events.
 */
const createRequests = () => {
  const requests: {
    url: string
    signal: AbortSignal
    respond: (text: string) => void
    break: () => void
  }[] = []
  const unsubscribed: string[] = []

  const fetch = vi.fn<Window['fetch']>(async (input, init) => {
    const url = input as string

    if (url.includes('/unsubscribe/')) {
      unsubscribed.push(url.split('/').pop() ?? '')
      return new Response()
    }

    let controller!: ReadableStreamDefaultController<Uint8Array>
    const signal = init?.signal as AbortSignal
    signal.throwIfAborted()
    const body = new ReadableStream<Uint8Array>({
      start: (streamController) => {
        controller = streamController
      },
    })
    const fail = () => {
      controller.error(new TypeError('Load failed'))
    }
    signal.addEventListener('abort', fail)
    requests.push({
      url,
      signal,
      respond: (text) => {
        controller.enqueue(new TextEncoder().encode(text))
        controller.close()
      },
      break: fail,
    })
    return new Response(body)
  })
  const context = Object.assign(new EventTarget(), { fetch })
  const connector = new iOSConnector({
    context: context as unknown as Window,
  })
  const client = new StringClient<Record<string, AsyncIterable<unknown>>>({
    connector,
  })

  const read = (name: string) => {
    const values: unknown[] = []
    const run = async () => {
      try {
        for await (const value of client.get(name)) {
          values.push(value)
        }
        values.push('done')
      } catch (error) {
        values.push(error)
      }
    }
    void run()
    return values
  }

  return { client, context, fetch, read, requests, unsubscribed }
}

const getId = ({ url }: { url: string }) => url.split('/').pop()

it('should request events with an id for each reader until the observable ends', async () => {
  const { read, requests, unsubscribed } = createRequests()
  const first = read('count$')
  const second = read('a?b$')
  await wait(0)
  expect(requests.map(({ url }) => url)).toEqual([
    expect.stringMatching(
      /^peregrine:\/\/\/__rpc__\/subscribe\/count%24\/\w+$/,
    ),
    expect.stringMatching(
      /^peregrine:\/\/\/__rpc__\/subscribe\/a%3Fb%24\/\w+$/,
    ),
  ])
  expect(getId(requests[0])).not.toBe(getId(requests[1]))

  requests[0].respond('["é\\n😀",null,[1]]')
  requests[1].respond('[{"a":"$5"}]')
  await wait(0)
  expect(requests).toHaveLength(4)
  expect(requests[2].url).toBe(requests[0].url)
  expect(requests[3].url).toBe(requests[1].url)

  requests[2].respond('[2]')
  await wait(0)
  requests[4].respond('')
  await wait(0)
  expect(first).toEqual(['é\n😀', null, [1], 2, 'done'])
  expect(second).toEqual([{ a: '$5' }])
  expect(requests).toHaveLength(5)
  expect(unsubscribed).toEqual([getId(requests[0])])
})

it('should abort the request when the reader stops', async () => {
  const { client, read, requests, unsubscribed } = createRequests()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const values = read('b$')
  await wait(0)
  expect(requests.map(({ signal }) => signal.aborted)).toEqual([false, false])

  await reader.return?.()
  expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, false])
  await wait(0)
  expect(values).toEqual([])
  expect(unsubscribed).toEqual([getId(requests[0])])
})

it('should throw the error for an observable that cannot be read', async () => {
  const { fetch, read } = createRequests()

  const error = { message: 'No', code: 'PEREGRINE_UNKNOWN_OBSERVABLE' }
  fetch.mockResolvedValueOnce(Response.json(error, { status: 400 }))
  const unknown = read('unknown$')
  fetch.mockRejectedValueOnce(new TypeError('Load failed'))
  const unreachable = read('count$')
  const unsupported = read('a/b$')
  await wait(0)

  expect(unknown).toEqual([
    expect.objectContaining({ name: 'ClientError', ...error }),
  ])
  expect(unreachable).toEqual([
    expect.objectContaining({ message: 'TypeError: Load failed', code: null }),
  ])
  expect(unsupported).toEqual([
    expect.objectContaining({
      message: expect.stringContaining(
        "Name is not supported on iOS: 'a/b$'",
      ) as string,
    }),
  ])
})

it('should abort the request when an event is malformed', async () => {
  const { read, requests } = createRequests()
  const values = read('count$')
  await wait(0)
  requests[0].respond('[{')
  await wait(0)
  expect(values).toEqual([
    expect.objectContaining({
      name: 'ClientError',
      message: expect.stringContaining('SyntaxError') as string,
    }),
  ])
  expect(requests[0].signal.aborted).toBe(true)
})

it('should start again when a request breaks', async () => {
  const { read, requests, unsubscribed } = createRequests()
  const values = read('count$')
  await wait(0)
  requests[0].respond('[1]')
  await wait(0)
  requests[1].break()
  await wait(0)
  expect(requests).toHaveLength(2)

  await wait(150)
  expect(requests).toHaveLength(3)
  expect(unsubscribed).toEqual([getId(requests[1])])
  expect(getId(requests[2])).not.toBe(getId(requests[1]))
  requests[2].respond('[1,2]')
  await wait(0)
  expect(values).toEqual([1, 1, 2])
})

it('should not subscribe again after the reader has stopped', async () => {
  const { client, requests } = createRequests()
  const reader = client.get('count$')[Symbol.asyncIterator]()
  await wait(0)
  requests[0].break()
  await wait(0)
  await reader.return?.()

  await wait(150)
  expect(requests).toHaveLength(1)
})

it('should unsubscribe when its window goes away', async () => {
  const { context, read, requests, unsubscribed } = createRequests()
  read('count$')
  await wait(0)

  context.dispatchEvent(new Event('pagehide'))
  expect(unsubscribed).toEqual([getId(requests[0])])
})

it('should ignore a request to unsubscribe that fails', async () => {
  const { client, fetch, read, requests } = createRequests()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const values = read('b$')
  await wait(0)
  fetch.mockRejectedValueOnce(new TypeError('Load failed'))
  await reader.return?.()
  await wait(0) // an unhandled rejection would fail the test run

  requests[1].respond('[1]')
  await wait(0)
  expect(values).toEqual([1])
})

it('should not keep a subscription that has ended', async () => {
  const { transport, fetch } = createTransport()
  const ids = ['1', '2']

  for (const id of ids) {
    fetch.mockResolvedValue(new Response('[1]'))
    transport.send({ type: 'subscribe', id, observable: 'count$' })
    transport.send({ type: 'unsubscribe', id })
  }

  expect(transport['subscriptions'].size).toBe(0)
  await wait(0)
})
