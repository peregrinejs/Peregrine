import { getEventListeners } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'

import type { ReceivableData } from '../Connection'

import { ErrorMessages } from '../Client'
import iOSConnection from '../iOSConnection'
import iOSConnector from '../iOSConnector'
import Deferred from '../lib/Deferred'
import wait from '../lib/wait'
import StringClient from '../StringClient'

const request = {
  type: 'invoke' as const,
  id: '1',
  function: 'echo',
  data: 'hi',
}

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
  await result.connection.connect()
  return result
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

afterEach(() => {
  vi.restoreAllMocks()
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
  })
  await connector.connect()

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
    await client.connect()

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
  await client.connect()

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
  await client.connect()

  await expect(client.invoke('a/b')).rejects.toThrow(
    "Function name is not supported on iOS: 'a/b'",
  )
  expect(connector['invocations'].size).toBe(0)
})

it('should not keep a call after its response', async () => {
  const fetch = async () => new Response('hi')
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context })
  await connector.connect()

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
  const context = { fetch } as unknown as Window
  const connector = new iOSConnector({ context })
  const client = new StringClient<
    Record<'a' | 'b' | 'c', () => Promise<unknown>>
  >({ connector })

  const text = (body: string) =>
    new Response(body, { headers: { 'Content-Type': 'text/plain' } })

  await client.connect()
  const calls = Promise.allSettled([client.invoke('a'), client.invoke('b')])
  await wait(0)
  expect(respond).toHaveLength(2)

  await client.disconnect()
  expect(connector['invocations'].size).toBe(0)

  await client.connect()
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
  expect(received).toEqual([
    { type: 'response', id: '1', status: 'error', error },
  ])
})

it('should stop sending after it disconnects', async () => {
  const { connection, fetch } = await connect()
  await connection.disconnect()
  expect(() => {
    connection.send(request)
  }).toThrow(ErrorMessages.NOT_CONNECTED)
  expect(fetch).not.toHaveBeenCalled()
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
  const connector = new iOSConnector({ context: context as unknown as Window })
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
  const { client, read, requests, unsubscribed } = createRequests()
  await client.connect()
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

it('should abort the request when the reader stops or the client disconnects', async () => {
  const { client, context, read, requests, unsubscribed } = createRequests()
  const addEventListener = vi.spyOn(context, 'addEventListener')
  await client.connect()
  const reader = client.get('a$')[Symbol.asyncIterator]()
  const values = read('b$')
  await wait(0)
  expect(requests.map(({ signal }) => signal.aborted)).toEqual([false, false])

  await reader.return?.()
  expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, false])

  await client.disconnect()
  expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, true])
  await wait(0)
  expect(values).toEqual([])
  expect(addEventListener).not.toHaveBeenCalled()
  expect(unsubscribed).toEqual(requests.map(getId))
})

it('should throw the error for an observable that cannot be read', async () => {
  const { client, fetch, read } = createRequests()
  await client.connect()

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
        "Observable name is not supported on iOS: 'a/b$'",
      ) as string,
    }),
  ])
})

it('should abort the request when an event is malformed', async () => {
  const { client, read, requests } = createRequests()
  await client.connect()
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

it('should start again when the user comes back to the page', async () => {
  const { client, context, read, requests, unsubscribed } = createRequests()
  await client.connect()
  const values = read('count$')
  await wait(0)
  requests[0].respond('[1]')
  await wait(0)
  requests[1].break()
  await wait(0)
  expect(requests).toHaveLength(2)

  expect(getEventListeners(context, 'pageshow')).toHaveLength(1)
  context.dispatchEvent(new Event('pageshow'))
  expect(getEventListeners(context, 'pageshow')).toHaveLength(0)
  await wait(0)
  expect(requests).toHaveLength(3)
  expect(unsubscribed).toEqual([getId(requests[1])])
  expect(getId(requests[2])).not.toBe(getId(requests[1]))
  requests[2].respond('[1,2]')
  await wait(0)
  expect(values).toEqual([1, 1, 2])
})

it('should not subscribe again after the reader has stopped', async () => {
  const { client, context, requests } = createRequests()
  await client.connect()
  const reader = client.get('count$')[Symbol.asyncIterator]()
  await wait(0)
  requests[0].break()
  await wait(0)
  await reader.return?.()

  context.dispatchEvent(new Event('pageshow'))
  await wait(0)
  expect(requests).toHaveLength(1)
})

it('should keep one subscription when it connects again', async () => {
  const { client, read, requests } = createRequests()
  read('count$')
  await Promise.all([client.connect(), client.connect()])
  await client.connect()
  await wait(0)
  expect(requests).toHaveLength(1)

  await Promise.all([client.disconnect(), client.connect()])
  await wait(0)
  expect(requests.map(({ signal }) => signal.aborted)).toEqual([true, false])
})

it('should subscribe with a new id for each connection', async () => {
  const { client, read, requests, unsubscribed } = createRequests()
  await client.connect()
  const values = read('count$')
  await wait(0)
  await Promise.all([client.disconnect(), client.connect()])
  await wait(0)

  expect(requests).toHaveLength(2)
  expect(getId(requests[1])).not.toBe(getId(requests[0]))
  expect(unsubscribed).toEqual([getId(requests[0])])
  requests[1].respond('[1]')
  await wait(0)
  expect(values).toEqual([1])
})

it.each([
  ['a response', async () => new Response('[1]')],
  ['an empty response', async () => new Response('')],
  [
    'an error',
    async () => {
      throw new TypeError('Load failed')
    },
  ],
])(
  'should ignore %s that arrives after connecting again',
  async (_, respond) => {
    const { client, fetch, read, requests } = createRequests()
    const late = new Deferred<void>()
    fetch.mockImplementationOnce(async () => {
      await late.promise
      return respond()
    })
    await client.connect()
    const values = read('count$')
    await client.disconnect()
    await client.connect()
    await wait(0)
    late.resolve()
    await wait(0)

    expect(values).toEqual([])
    expect(requests).toHaveLength(1)
    requests[0].respond('[2]')
    await wait(0)
    expect(values).toEqual([2])
  },
)

it('should ignore a request to unsubscribe that fails', async () => {
  const { client, fetch, read, requests } = createRequests()
  await client.connect()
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
  const { connection, fetch } = await connect()
  const ids = ['1', '2']

  for (const id of ids) {
    fetch.mockResolvedValue(new Response('[1]'))
    connection.send({ type: 'subscribe', id, observable: 'count$' })
    connection.send({ type: 'unsubscribe', id })
  }

  expect(connection['subscriptions'].size).toBe(0)
  await wait(0)
})
