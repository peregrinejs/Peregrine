import { getEventListeners } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'

import type RemoteFunctionRequest from '../RemoteFunctionRequest'
import type { IncomingMessage } from '../Transport'

import AndroidConnector from '../AndroidConnector'
import AndroidTransport from '../AndroidTransport'
import ErrorMessages from '../ErrorMessages'
import wait from '../lib/wait'
import StringClient from '../StringClient'

class FakePort extends EventTarget {
  onmessage: ((event: { data: unknown }) => void) | null = null
  postMessage = vi.fn<(message: string) => void>()
  close = vi.fn<() => void>()
}

const request = {
  type: 'invoke' as const,
  id: '1',
  function: 'echo',
  data: { name: 'hi' },
}

const getClientId = (url = '') => url.slice(url.lastIndexOf('/') + 1)

const createTransport = () => {
  const fetch = vi.fn<(url: string) => Promise<Response>>(
    async () => new Response(),
  )
  const context = Object.assign(new EventTarget(), {
    fetch,
    navigator: { userAgent: 'Android' },
  })
  const onReceive = vi.fn<(message: IncomingMessage) => void>()
  const transport = new AndroidTransport({
    rpcURL: new URL('https://peregrine/__rpc__/'),
    context: context as unknown as Window,
    onReceive,
  })

  /**
   * Send a message to the window with a port, and return the port.
   *
   * By default, the source and origin are those of a native message.
   */
  const postToWindow = (
    data: unknown,
    { source = null, origin = '' }: { source?: unknown; origin?: string } = {},
  ): FakePort => {
    const port = new FakePort()
    const event = Object.assign(new Event('message'), {
      data,
      source,
      origin,
      ports: [port],
    })
    context.dispatchEvent(event)
    return port
  }

  const sendPort = (url = fetch.mock.lastCall?.[0]): FakePort =>
    postToWindow(`peregrine:connect:${getClientId(url)}`)

  return { transport, context, fetch, onReceive, postToWindow, sendPort }
}

const connect = async () => {
  const result = createTransport()
  const connected = result.transport['requestPort']()
  const port = result.sendPort()
  await connected

  return { ...result, port }
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('should connect once the port arrives and ignore other messages', async () => {
  const { transport, fetch, postToWindow, sendPort } = createTransport()
  const connected = transport['requestPort']()
  expect(fetch.mock.calls).toEqual([
    [expect.stringMatching(/^https:\/\/peregrine\/__rpc__\/connect\/\w+$/)],
  ])

  const otherPort = postToWindow({ type: 'unrelated' })
  await wait(0)
  expect(await Promise.race([connected, Promise.resolve('pending')])).toBe(
    'pending',
  )

  const port = sendPort()
  await connected

  transport.send(request)
  await wait(0)
  expect(port.postMessage).toHaveBeenCalledTimes(1)
  expect(otherPort.postMessage).not.toHaveBeenCalled()
})

// Depending on the version of the web view, the source of a message from a frame
// that has been removed is null, undefined, or an object.
it.each([
  ['the page or a same-origin frame', { source: {}, origin: 'https://app' }],
  ['a cross-origin frame', { source: {}, origin: 'https://example.com' }],
  ['a sandboxed frame', { source: {}, origin: 'null' }],
  ['a removed frame', { source: null, origin: 'https://example.com' }],
  ['a removed sandboxed frame', { source: null, origin: 'null' }],
])(
  'should ignore a port from %s and wait for the native one',
  async (_, sender) => {
    const { transport, fetch, postToWindow, sendPort } = createTransport()
    const connected = transport['requestPort']()

    const id = getClientId(fetch.mock.lastCall?.[0])
    const otherPort = postToWindow(`peregrine:connect:${id}`, sender)
    await wait(0)
    expect(await Promise.race([connected, Promise.resolve('pending')])).toBe(
      'pending',
    )

    const port = sendPort()
    await connected

    transport.send(request)
    await wait(0)
    expect(port.postMessage).toHaveBeenCalledTimes(1)
    expect(otherPort.postMessage).not.toHaveBeenCalled()
  },
)

it.each([
  ['a cross-origin frame', 'https://example.com'],
  ['a sandboxed frame', 'null'],
])(
  'should ignore an unreadable message from %s and wait for the port',
  async (_, origin) => {
    const { transport, context, sendPort } = createTransport()
    const connected = transport['requestPort']()
    await wait(0)

    context.dispatchEvent(
      Object.assign(new Event('messageerror'), { data: null, origin }),
    )
    const port = sendPort()
    await connected

    transport.send(request)
    await wait(0)
    expect(port.postMessage).toHaveBeenCalledTimes(1)
  },
)

it('should fail to connect if the native message is unreadable', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { transport, context } = createTransport()
  const connected = transport['requestPort']()
  await wait(0)

  context.dispatchEvent(
    Object.assign(new Event('messageerror'), { data: null, origin: '' }),
  )
  await expect(connected).rejects.toThrow('Could not connect to message port.')
  expect(getEventListeners(context, 'message')).toEqual([])
  expect(getEventListeners(context, 'messageerror')).toEqual([])
})

it('should send requests as JSON', async () => {
  const { transport, port } = await connect()
  transport.send(request)
  await wait(0)
  expect(port.postMessage).toHaveBeenCalledTimes(1)
  expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual(request)
})

it('should send half of a surrogate pair as a replacement character', async () => {
  const { transport, port } = await connect()
  transport.send({ ...request, data: { a: ['a😀'.slice(0, 2)] } })
  await wait(0)
  expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual({
    ...request,
    data: { a: ['a�'] },
  })
})

it.each([
  ['an ArrayBuffer', new ArrayBuffer(1)],
  ['a typed array', new Uint8Array([1, 2])],
  ['an empty typed array', new Uint8Array()],
  ['a DataView', new DataView(new ArrayBuffer(1))],
])('should reject %s', async (_, data) => {
  const { transport, port } = await connect()
  expect(() => {
    transport.send({ ...request, data })
  }).toThrow('Binary data is not supported on Android.')
  expect(port.postMessage).not.toHaveBeenCalled()
})

it.each([
  [
    'a response',
    { type: 'response', id: '1', status: 'success', data: { name: 'hi' } },
  ],
  [
    'an error response',
    {
      type: 'response',
      id: '1',
      status: 'error',
      error: { message: 'No', code: null },
    },
  ],
  [
    'a response with null',
    { type: 'response', id: '1', status: 'success', data: null },
  ],
])('should receive %s', async (_, data) => {
  const { onReceive, port } = await connect()
  port.onmessage?.({ data: JSON.stringify(data) })
  expect(onReceive.mock.calls).toEqual([[data]])
})

it.each([
  ['invalid JSON', '{'],
  ['binary data', new ArrayBuffer(1)],
  ['null', 'null'],
  ['a value that is not an object', '1'],
  ['no fields', '{}'],
  ['an id of the wrong type', '{"id":1,"status":"success","data":1}'],
  ['an empty id', '{"type":"response","id":"","status":"success"}'],
])('should ignore a message with %s', async (_, message) => {
  const logError = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { onReceive, port } = await connect()
  expect(() => {
    port.onmessage?.({ data: message })
  }).not.toThrow()
  expect(onReceive).not.toHaveBeenCalled()
  expect(logError).toHaveBeenCalledTimes(1)

  const response = { type: 'response', id: '1', status: 'success', data: 1 }
  port.onmessage?.({ data: JSON.stringify(response) })
  expect(onReceive.mock.calls).toEqual([[response]])
})

it.each([
  ['no type', { status: 'success', data: 1 }, ErrorMessages.BAD_RESPONSE, null],
  [
    'no status',
    { type: 'response', data: 1 },
    ErrorMessages.BAD_RESPONSE,
    null,
  ],
  [
    'an unknown status',
    { type: 'response', status: 'other', data: 1 },
    ErrorMessages.BAD_RESPONSE,
    null,
  ],
  [
    'no data',
    { type: 'response', status: 'success' },
    ErrorMessages.BAD_RESPONSE,
    null,
  ],
  [
    'no error',
    { type: 'response', status: 'error' },
    ErrorMessages.BAD_RESPONSE,
    null,
  ],
  [
    'an error that is null',
    { type: 'response', status: 'error', error: null },
    ErrorMessages.BAD_RESPONSE,
    null,
  ],
  [
    'an error with a message of the wrong type',
    {
      type: 'response',
      status: 'error',
      error: { message: 1, code: 'DENIED' },
    },
    ErrorMessages.BAD_RESPONSE,
    'DENIED',
  ],
  [
    'an error with a code of the wrong type',
    { type: 'response', status: 'error', error: { message: 'No', code: 1 } },
    'No',
    null,
  ],
])(
  'should reject a call that receives a response with %s',
  async (_, response, message, code) => {
    const { context, sendPort } = createTransport()
    const client = new StringClient({ context: context as unknown as Window })
    const call = client.invoke('echo')
    await wait(0)
    const port = sendPort()

    port.postMessage.mockImplementation((json) => {
      const { id } = JSON.parse(json) as RemoteFunctionRequest
      setTimeout(() => {
        port.onmessage?.({ data: JSON.stringify({ id, ...response }) })
      })
    })

    await expect(call).rejects.toMatchObject({
      name: 'ClientError',
      message,
      code,
    })
  },
)

const circular: Record<string, unknown> = {}
circular.self = circular

it.each([
  ['binary data', new ArrayBuffer(1), 'Binary data is not supported'],
  ['a typed array', new Uint8Array([1, 2]), 'Binary data is not supported'],
  ['a circular reference', circular, 'circular structure'],
])(
  'should reject and not keep a call with %s',
  async (_, argument, message) => {
    const { context, fetch } = createTransport()
    const connector = new AndroidConnector({
      context: context as unknown as Window,
    })
    const client = new StringClient<{
      echo: (data: object) => Promise<unknown>
    }>({ connector })

    await expect(client.invoke('echo', argument)).rejects.toThrow(message)
    expect(connector['invocations'].size).toBe(0)
    expect(fetch).not.toHaveBeenCalled()
  },
)

it.each([
  ['a response', { type: 'response', status: 'success', data: 1 }],
  [
    'an error response',
    { type: 'response', status: 'error', error: { message: 'No' } },
  ],
])(
  'should not keep a call after %s, and ignore a second one',
  async (_, response) => {
    const { context, sendPort } = createTransport()
    const connector = new AndroidConnector({
      context: context as unknown as Window,
    })

    const logDebug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const unknownCall: unknown = expect.stringContaining(
      'could not find invocation',
    )
    const message = { data: JSON.stringify({ id: '1', ...response }) }
    const call = connector.invoke(request)
    await wait(0)
    const port = sendPort()
    expect(connector['invocations'].size).toBe(1)

    port.onmessage?.(message)
    expect(connector['invocations'].size).toBe(0)
    expect(logDebug.mock.calls).not.toContainEqual(
      expect.arrayContaining([unknownCall]),
    )
    await expect(call).resolves.toMatchObject({ id: '1', ...response })

    port.onmessage?.(message)
    expect(logDebug.mock.calls).toContainEqual(
      expect.arrayContaining([unknownCall]),
    )
  },
)

it.each([
  [
    'the request fails',
    async () => {
      throw new TypeError('Load failed')
    },
  ],
  ['the response is an error', async () => new Response('', { status: 400 })],
])('should stop waiting for the port if %s', async (_, respond) => {
  const { transport, context, fetch } = createTransport()
  fetch.mockImplementation(respond)
  await expect(transport['requestPort']()).rejects.toThrow()

  expect(getEventListeners(context, 'message')).toEqual([])
  expect(getEventListeners(context, 'messageerror')).toEqual([])
})

it('should send what waited for the port in order, except loops that were left', async () => {
  const { fetch, sendPort, transport } = createTransport()
  transport.send(request)
  transport.send({ type: 'subscribe', id: '2', observable: 'a$' })
  transport.send({ type: 'subscribe', id: '3', observable: 'a$' })
  transport.send({ type: 'unsubscribe', id: '2' })
  transport.send({ ...request, id: '4' })
  await wait(0)
  const port = sendPort()
  await wait(0)

  expect(fetch).toHaveBeenCalledTimes(1)
  expect(
    port.postMessage.mock.calls.map(
      ([json]) => (JSON.parse(json) as { id: string }).id,
    ),
  ).toEqual(['1', '3', '4'])
})

it('should keep the order when the port arrives before the response', async () => {
  const { fetch, sendPort, transport } = createTransport()
  let respond = (_: Response): void => undefined
  fetch.mockReturnValueOnce(
    new Promise((resolve) => {
      respond = resolve
    }),
  )
  transport.send(request)
  const port = sendPort()
  transport.send({ ...request, id: '2' })
  expect(port.postMessage).not.toHaveBeenCalled()

  respond(new Response())
  await wait(0)
  expect(
    port.postMessage.mock.calls.map(
      ([json]) => (JSON.parse(json) as { id: string }).id,
    ),
  ).toEqual(['1', '2'])
})

it('should fail what waited for a connection that fails, and connect again for the next call', async () => {
  const { fetch, onReceive, sendPort, transport } = createTransport()
  fetch.mockRejectedValueOnce(new TypeError('Load failed'))
  transport.send(request)
  transport.send({ type: 'subscribe', id: '2', observable: 'a$' })
  transport.send({ type: 'subscribe', id: '3', observable: 'a$' })
  transport.send({ type: 'unsubscribe', id: '3' })
  await wait(0)

  const error = { message: 'TypeError: Load failed', code: null }
  expect(onReceive.mock.calls).toEqual([
    [{ type: 'response', id: '1', status: 'error', error }],
    [{ type: 'event', id: '2', status: 'error', error }],
  ])

  transport.send({ type: 'unsubscribe', id: '2' })
  await wait(0)
  expect(fetch).toHaveBeenCalledTimes(1)

  transport.send(request)
  await wait(0)
  const port = sendPort()
  await wait(0)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(port.postMessage).toHaveBeenCalledTimes(1)
})

it('should use the port of a failed attempt that arrives late', async () => {
  const { fetch, sendPort, transport } = createTransport()
  fetch.mockRejectedValueOnce(new TypeError('Load failed'))
  await expect(transport['requestPort']()).rejects.toThrow('Load failed')

  transport.send(request)
  await wait(0)
  const latePort = sendPort()
  await wait(0)
  const port = sendPort()
  transport.send({ ...request, id: '2' })

  expect(latePort.postMessage).toHaveBeenCalledTimes(2)
  expect(port.postMessage).not.toHaveBeenCalled()
})

it('should disconnect when its window goes away, and connect again for the next call', async () => {
  const { context, fetch, port, sendPort, transport } = await connect()
  context.dispatchEvent(new Event('pagehide'))

  const id = getClientId(fetch.mock.calls[0][0])
  expect(port.postMessage.mock.calls).toEqual([
    [JSON.stringify({ type: 'disconnect', id })],
  ])
  expect(port.close).toHaveBeenCalledTimes(1)
  expect(getEventListeners(context, 'pagehide')).toEqual([])

  transport.send(request)
  await wait(0)
  const newPort = sendPort()
  await wait(0)
  expect(newPort.postMessage).toHaveBeenCalledTimes(1)
})

it('should get its port from the page when it is in an iframe', async () => {
  const page = createTransport()
  const iframe = createTransport()
  Object.assign(iframe.context, { top: page.context })

  iframe.transport.send(request)
  await wait(0)
  const port = page.sendPort(iframe.fetch.mock.lastCall?.[0])
  await wait(0)
  expect(port.postMessage).toHaveBeenCalledTimes(1)
  expect(getEventListeners(page.context, 'message')).toEqual([])

  page.context.dispatchEvent(new Event('pagehide'))
  expect(port.close).not.toHaveBeenCalled()
  iframe.context.dispatchEvent(new Event('pagehide'))
  expect(port.close).toHaveBeenCalledTimes(1)
})

it('should fail a call from an iframe of another origin', async () => {
  const { context, fetch, onReceive, transport } = createTransport()
  const top = {
    addEventListener: () => {
      throw new Error('Blocked')
    },
  }
  Object.assign(context, { top })
  transport.send(request)
  await wait(0)

  expect(fetch).not.toHaveBeenCalled()
  expect(onReceive.mock.calls).toEqual([
    [
      {
        type: 'response',
        id: '1',
        status: 'error',
        error: { message: 'Error: Blocked', code: null },
      },
    ],
  ])
})

const createClient = () => {
  const { context, fetch, sendPort } = createTransport()
  const ports: FakePort[] = []

  fetch.mockImplementation(async (url) => {
    setTimeout(() => {
      const port = sendPort(url)
      port.postMessage.mockImplementation((json) => {
        const { id, data } = JSON.parse(json) as RemoteFunctionRequest
        port.onmessage?.({
          data: JSON.stringify({
            type: 'response',
            id,
            status: 'success',
            data,
          }),
        })
      })
      ports.push(port)
    }, 5)
    return new Response()
  })

  const client = new StringClient<{
    count$: AsyncIterable<number>
    echo: (data: string) => Promise<string>
  }>({ context: context as unknown as Window })

  return { client, context, fetch, ports }
}

it('should connect once, for the first call or loop', async () => {
  const { client, fetch, ports } = createClient()
  client.get('echo')
  client.get('count$')
  await client.url('file')
  await wait(0)
  expect(fetch).not.toHaveBeenCalled()

  const calls = [
    client.invoke('echo', 'first'),
    client.invoke('echo', 'second'),
  ]
  expect(await Promise.all(calls)).toEqual(['first', 'second'])
  await wait(20)
  expect(ports).toHaveLength(1)
})

it('should give each client of a page its own connection', async () => {
  const { client, context, ports } = createClient()
  const other = new StringClient<{
    echo: (data: string) => Promise<string>
  }>({ context: context as unknown as Window })

  expect(
    await Promise.all([
      client.invoke('echo', 'first'),
      other.invoke('echo', 'second'),
    ]),
  ).toEqual(['first', 'second'])
  expect(await client.invoke('echo', 'again')).toBe('again')
  expect(ports.map((port) => port.postMessage.mock.calls.length)).toEqual([
    2, 1,
  ])
})

it('should fail a call and a loop when it cannot connect, and connect for the next call', async () => {
  const onUnhandledRejection = vi.fn()
  process.on('unhandledRejection', onUnhandledRejection)

  try {
    const { client, fetch } = createClient()
    fetch.mockRejectedValueOnce(new TypeError('Load failed'))
    const left = client.get('count$')[Symbol.asyncIterator]()
    await left.return?.()
    const reader = client.get('count$')[Symbol.asyncIterator]()
    const error = {
      name: 'ClientError',
      message: 'TypeError: Load failed',
      code: null,
    }

    await expect(client.invoke('echo', 'hi')).rejects.toMatchObject(error)
    await expect(reader.next()).rejects.toMatchObject(error)
    expect(await client.invoke('echo', 'hi')).toBe('hi')
    await wait(0)
  } finally {
    process.off('unhandledRejection', onUnhandledRejection)
  }

  expect(onUnhandledRejection).not.toHaveBeenCalled()
})

/**
 * Create a client whose port is a real message channel. The native side
 * answers with `respond`.
 */
const createChannelClient = async (
  respond: (message: Record<string, unknown>) => object[],
) => {
  const { context, fetch } = createTransport()
  const received: Record<string, unknown>[] = []

  fetch.mockImplementation(async (url) => {
    const { port1, port2 } = new MessageChannel()
    port2.onmessage = ({ data }: MessageEvent<string>) => {
      const message = JSON.parse(data) as Record<string, unknown>
      received.push(message)

      for (const response of respond(message)) {
        port2.postMessage(JSON.stringify({ id: message.id, ...response }))
      }
    }
    context.dispatchEvent(
      Object.assign(new Event('message'), {
        data: `peregrine:connect:${getClientId(url)}`,
        origin: '',
        ports: [port1],
      }),
    )
    return new Response()
  })

  const client = new StringClient<{
    count$: AsyncIterable<number>
    ping: () => Promise<unknown>
  }>({ context: context as unknown as Window })

  return { client, received }
}

it('should subscribe before a call that follows, as the first uses', async () => {
  const { client, received } = await createChannelClient(({ type }) =>
    type === 'invoke' ? [{ type: 'response', status: 'success', data: 1 }] : [],
  )
  const left = client.get('count$')[Symbol.asyncIterator]()
  await left.return?.()
  const reader = client.get('count$')[Symbol.asyncIterator]()

  expect(await client.invoke('ping')).toBe(1)
  expect(received.map(({ type }) => type)).toEqual(['subscribe', 'invoke'])
  await reader.return?.()
})

it('should get the current value when reading right after connecting', async () => {
  const { client, received } = await createChannelClient(({ type }) =>
    type === 'subscribe'
      ? [
          { type: 'event', status: 'next', data: 5 },
          { type: 'event', status: 'next', data: null },
        ]
      : [],
  )
  const reader = client.get('count$')[Symbol.asyncIterator]()

  expect(await reader.next()).toEqual({ value: 5, done: false })
  expect(await reader.next()).toEqual({ value: null, done: false })
  const [{ id }] = received
  expect(received).toEqual([{ type: 'subscribe', id, observable: 'count$' }])

  await reader.return?.()
  await vi.waitFor(() => {
    expect(received).toEqual([
      { type: 'subscribe', id, observable: 'count$' },
      { type: 'unsubscribe', id },
    ])
  })
})

it('should send events only to their own reader', async () => {
  let count = 0
  const { client } = await createChannelClient(({ type }) =>
    type === 'subscribe'
      ? [{ type: 'event', status: 'next', data: ++count }]
      : [],
  )
  const readers = [1, 2].map(() => client.get('count$')[Symbol.asyncIterator]())

  expect(await Promise.all(readers.map((reader) => reader.next()))).toEqual([
    { value: 1, done: false },
    { value: 2, done: false },
  ])
})

it('should end a loop when the observable is done', async () => {
  const { client } = await createChannelClient(({ type }) =>
    type === 'subscribe'
      ? [
          { type: 'event', status: 'next', data: 1 },
          { type: 'event', status: 'done' },
        ]
      : [],
  )
  const values: number[] = []

  for await (const value of client.get('count$')) {
    values.push(value)
  }

  expect(values).toEqual([1])
})

it('should throw a ClientError when an observable fails', async () => {
  const error = { message: 'No', code: 'PEREGRINE_UNKNOWN_OBSERVABLE' }
  const { client } = await createChannelClient(({ type }) =>
    type === 'subscribe' ? [{ type: 'event', status: 'error', error }] : [],
  )
  const reader = client.get('count$')[Symbol.asyncIterator]()

  await expect(reader.next()).rejects.toMatchObject({
    name: 'ClientError',
    ...error,
  })
})

it('should end a loop with an error when an event is malformed', async () => {
  for (const status of ['other', 'next']) {
    const { client } = await createChannelClient(({ type }) =>
      type === 'subscribe' ? [{ type: 'event', status }] : [],
    )
    const reader = client.get('count$')[Symbol.asyncIterator]()

    await expect(reader.next()).rejects.toThrow(ErrorMessages.BAD_RESPONSE)
  }
})

it('should ignore events that arrive after unsubscribing', async () => {
  const logDebug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  const { client } = await createChannelClient(({ type }) =>
    type === 'unsubscribe'
      ? [
          { type: 'event', status: 'next', data: 1 },
          { type: 'event', status: 'done' },
        ]
      : [{ type: 'response', status: 'success', data: 'pong' }],
  )
  const reader = client.get('count$')[Symbol.asyncIterator]()
  await reader.return?.()

  expect(await client.invoke('ping')).toBe('pong')
  expect(logDebug.mock.calls).not.toContainEqual(
    expect.arrayContaining([expect.stringContaining('evt')]),
  )
})
