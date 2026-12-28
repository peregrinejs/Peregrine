import { getEventListeners } from 'node:events'
import { afterEach, expect, it, vi } from 'vitest'

import type { ReceivableData } from '../Connection'
import type RemoteFunctionRequest from '../RemoteFunctionRequest'

import AndroidConnection from '../AndroidConnection'
import AndroidConnector from '../AndroidConnector'
import { ErrorMessages } from '../Client'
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

const createConnection = () => {
  const fetch = vi.fn<Window['fetch']>(async () => new Response())
  const context = Object.assign(new EventTarget(), { fetch })
  const onReceive = vi.fn<(data: ReceivableData) => void>()
  const connection = new AndroidConnection({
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

  return { connection, context, fetch, onReceive, postToWindow }
}

const connect = async () => {
  const result = createConnection()
  const connected = result.connection.connect()
  const port = result.postToWindow('peregrine:connect')
  await connected

  return { ...result, port }
}

afterEach(() => {
  vi.restoreAllMocks()
})

it('should connect once the port arrives and ignore other messages', async () => {
  const { connection, fetch, postToWindow } = createConnection()
  const connected = connection.connect()
  expect(fetch.mock.calls).toEqual([['https://peregrine/__rpc__/connect']])

  const otherPort = postToWindow({ type: 'unrelated' })
  await wait(0)
  expect(await Promise.race([connected, Promise.resolve('pending')])).toBe(
    'pending',
  )

  const port = postToWindow('peregrine:connect')
  await connected

  connection.send(request)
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
    const { connection, postToWindow } = createConnection()
    const connected = connection.connect()

    const otherPort = postToWindow('peregrine:connect', sender)
    await wait(0)
    expect(await Promise.race([connected, Promise.resolve('pending')])).toBe(
      'pending',
    )

    const port = postToWindow('peregrine:connect')
    await connected

    connection.send(request)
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
    const { connection, context, postToWindow } = createConnection()
    const connected = connection.connect()
    await wait(0)

    context.dispatchEvent(
      Object.assign(new Event('messageerror'), { data: null, origin }),
    )
    const port = postToWindow('peregrine:connect')
    await connected

    connection.send(request)
    expect(port.postMessage).toHaveBeenCalledTimes(1)
  },
)

it('should fail to connect if the native message is unreadable', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const { connection, context } = createConnection()
  const connected = connection.connect()
  await wait(0)

  context.dispatchEvent(
    Object.assign(new Event('messageerror'), { data: null, origin: '' }),
  )
  await expect(connected).rejects.toThrow('Could not connect to message port.')
})

it('should send requests as JSON', async () => {
  const { connection, port } = await connect()
  connection.send(request)
  expect(port.postMessage).toHaveBeenCalledTimes(1)
  expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual(request)
})

it.each([
  ['an ArrayBuffer', new ArrayBuffer(1)],
  ['a typed array', new Uint8Array([1, 2])],
  ['an empty typed array', new Uint8Array()],
  ['a DataView', new DataView(new ArrayBuffer(1))],
])('should reject %s', async (_, data) => {
  const { connection, port } = await connect()
  expect(() => {
    connection.send({ ...request, data })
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
    const { context, postToWindow } = createConnection()
    const connector = new AndroidConnector({
      context: context as unknown as Window,
    })
    const client = new StringClient({ connector })
    const connected = client.connect()
    await wait(0)
    const port = postToWindow('peregrine:connect')
    await connected

    port.postMessage.mockImplementation((json) => {
      const { id } = JSON.parse(json) as RemoteFunctionRequest
      setTimeout(() => {
        port.onmessage?.({ data: JSON.stringify({ id, ...response }) })
      })
    })

    await expect(client.invoke('echo')).rejects.toMatchObject({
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
    const { context, postToWindow } = createConnection()
    const connector = new AndroidConnector({
      context: context as unknown as Window,
    })
    const client = new StringClient<{
      echo: (data: object) => Promise<unknown>
    }>({ connector })
    const connected = client.connect()
    await wait(0)
    const port = postToWindow('peregrine:connect')
    await connected

    await expect(client.invoke('echo', argument)).rejects.toThrow(message)
    expect(connector['invocations'].size).toBe(0)
    expect(port.postMessage).not.toHaveBeenCalled()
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
    const { context, postToWindow } = createConnection()
    const connector = new AndroidConnector({
      context: context as unknown as Window,
    })
    const connected = connector.connect()
    const port = postToWindow('peregrine:connect')
    await connected

    const logDebug = vi.spyOn(console, 'debug').mockImplementation(() => {})
    const unknownCall: unknown = expect.stringContaining(
      'could not find invocation',
    )
    const message = { data: JSON.stringify({ id: '1', ...response }) }
    const call = connector.invoke(request)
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

it('should reject waiting calls when the client disconnects', async () => {
  const { context, postToWindow } = createConnection()
  const connector = new AndroidConnector({
    context: context as unknown as Window,
  })
  const client = new StringClient<
    Record<'a' | 'b' | 'c', () => Promise<unknown>>
  >({ connector })

  const connectClient = async () => {
    const connected = client.connect()
    await wait(0)
    const port = postToWindow('peregrine:connect')
    await connected
    return port
  }

  const port = await connectClient()
  const calls = Promise.allSettled([client.invoke('a'), client.invoke('b')])
  await wait(0)
  expect(port.postMessage).toHaveBeenCalledTimes(2)

  await client.disconnect()
  expect(connector['invocations'].size).toBe(0)
  const reason = new Error(ErrorMessages.NOT_CONNECTED)
  expect(await calls).toEqual([
    { status: 'rejected', reason },
    { status: 'rejected', reason },
  ])

  const newPort = await connectClient()
  const newCall = client.invoke('c')
  await wait(0)
  const [[json]] = newPort.postMessage.mock.calls
  const { id } = JSON.parse(json) as RemoteFunctionRequest
  newPort.onmessage?.({
    data: JSON.stringify({ type: 'response', id, status: 'success', data: 1 }),
  })
  expect(await newCall).toBe(1)
})

it('should stop sending after it disconnects', async () => {
  const { connection, port } = await connect()
  await connection.disconnect()
  expect(() => {
    connection.send(request)
  }).toThrow(ErrorMessages.NOT_CONNECTED)
  expect(port.postMessage).not.toHaveBeenCalled()
})

it('should stop receiving after it disconnects', async () => {
  const { port1: port, port2: nativePort } = new MessageChannel()
  const { connection, context, onReceive } = createConnection()
  const connected = connection.connect()
  context.dispatchEvent(
    Object.assign(new Event('message'), {
      data: 'peregrine:connect',
      origin: '',
      ports: [port],
    }),
  )
  await connected

  const response = { type: 'response', id: '1', status: 'success', data: 1 }
  nativePort.postMessage(JSON.stringify(response))
  await vi.waitFor(() => {
    expect(onReceive.mock.calls).toEqual([[response]])
  })

  await connection.disconnect()
  nativePort.postMessage(JSON.stringify({ ...response, data: 2 }))
  await wait(50)
  expect(onReceive).toHaveBeenCalledTimes(1)
})

it('should receive each message once after it connects again', async () => {
  const { connection, onReceive, port, postToWindow } = await connect()
  await connection.disconnect()
  expect(port.close).toHaveBeenCalledTimes(1)

  const connected = connection.connect()
  const newPort = postToWindow('peregrine:connect')
  await connected

  const response = { type: 'response', id: '1', status: 'success', data: 1 }
  port.onmessage?.({ data: JSON.stringify(response) })
  expect(onReceive).not.toHaveBeenCalled()

  newPort.onmessage?.({ data: JSON.stringify(response) })
  expect(onReceive.mock.calls).toEqual([[response]])
})

it('should stop waiting for the port after it disconnects', async () => {
  const { connection, context, postToWindow } = createConnection()
  void connection.connect()
  await connection.disconnect()
  expect(getEventListeners(context, 'message')).toEqual([])
  expect(getEventListeners(context, 'messageerror')).toEqual([])

  postToWindow('peregrine:connect')
  expect(() => {
    connection.send(request)
  }).toThrow(ErrorMessages.NOT_CONNECTED)
})

/**
 * Create a client for a native side that keeps only its newest connection.
 */
const createClient = () => {
  const { context, fetch, postToWindow } = createConnection()
  const ports: FakePort[] = []

  fetch.mockImplementation(async () => {
    setTimeout(() => {
      const port = postToWindow('peregrine:connect')
      port.postMessage.mockImplementation((json) => {
        const { id, data } = JSON.parse(json) as RemoteFunctionRequest
        if (port === ports.at(-1)) {
          port.onmessage?.({
            data: JSON.stringify({
              type: 'response',
              id,
              status: 'success',
              data,
            }),
          })
        }
      })
      ports.push(port)
    }, 5)
    return new Response()
  })

  const connector = new AndroidConnector({
    context: context as unknown as Window,
  })
  const client = new StringClient<{
    echo: (data: string) => Promise<string>
  }>({ connector })

  return { client, ports }
}

const openPorts = (ports: FakePort[]) =>
  ports.filter((port) => port.close.mock.calls.length === 0)

it('should have one connection after connecting while connected', async () => {
  const { client, ports } = createClient()
  await client.connect()
  await client.connect()
  expect(openPorts(ports)).toHaveLength(1)
  expect(await client.invoke('echo', 'hi')).toBe('hi')

  await client.disconnect()
  expect(openPorts(ports)).toEqual([])
})

it('should have one connection after connecting while connecting', async () => {
  const { client, ports } = createClient()
  const first = client.connect()
  const call = client.invoke('echo', 'first')
  await Promise.all([first, client.connect()])
  await wait(20)
  expect(openPorts(ports)).toHaveLength(1)
  expect(await call).toBe('first')
  expect(await client.invoke('echo', 'second')).toBe('second')
})

it('should be connected after connecting while disconnecting', async () => {
  const { client, ports } = createClient()
  await client.connect()
  const disconnecting = client.disconnect()
  const connecting = client.connect()
  const call = client.invoke('echo', 'first')
  await Promise.all([disconnecting, connecting])
  expect(await call).toBe('first')
  expect(await client.invoke('echo', 'second')).toBe('second')
  expect(openPorts(ports)).toHaveLength(1)
})

/**
 * Connect a client over a real message channel. The native side answers with
 * `respond`.
 */
const connectClient = async (
  respond: (message: Record<string, unknown>) => object[],
) => {
  const { context, fetch } = createConnection()
  const received: Record<string, unknown>[] = []

  fetch.mockImplementation(async () => {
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
        data: 'peregrine:connect',
        origin: '',
        ports: [port1],
      }),
    )
    return new Response()
  })

  const connector = new AndroidConnector({
    context: context as unknown as Window,
  })
  const client = new StringClient<{
    count$: AsyncIterable<number>
    ping: () => Promise<unknown>
  }>({ connector })
  await client.connect()

  return { client, received }
}

it('should get the current value when reading right after connecting', async () => {
  const { client, received } = await connectClient(({ type }) =>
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
  await client.disconnect()
})

it('should send events only to their own reader', async () => {
  let count = 0
  const { client } = await connectClient(({ type }) =>
    type === 'subscribe'
      ? [{ type: 'event', status: 'next', data: ++count }]
      : [],
  )
  const readers = [1, 2].map(() => client.get('count$')[Symbol.asyncIterator]())

  expect(await Promise.all(readers.map((reader) => reader.next()))).toEqual([
    { value: 1, done: false },
    { value: 2, done: false },
  ])
  await client.disconnect()
})

it('should end a loop when the observable is done', async () => {
  const { client } = await connectClient(({ type }) =>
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
  await client.disconnect()
})

it('should throw a ClientError when an observable fails', async () => {
  const error = { message: 'No', code: 'PEREGRINE_UNKNOWN_OBSERVABLE' }
  const { client } = await connectClient(({ type }) =>
    type === 'subscribe' ? [{ type: 'event', status: 'error', error }] : [],
  )
  const reader = client.get('count$')[Symbol.asyncIterator]()

  await expect(reader.next()).rejects.toMatchObject({
    name: 'ClientError',
    ...error,
  })
  await client.disconnect()
})

it('should end a loop with an error when an event is malformed', async () => {
  for (const status of ['other', 'next']) {
    const { client } = await connectClient(({ type }) =>
      type === 'subscribe' ? [{ type: 'event', status }] : [],
    )
    const reader = client.get('count$')[Symbol.asyncIterator]()

    await expect(reader.next()).rejects.toThrow(ErrorMessages.BAD_RESPONSE)
    await client.disconnect()
  }
})

it('should ignore events that arrive after unsubscribing', async () => {
  const logDebug = vi.spyOn(console, 'debug').mockImplementation(() => {})
  const { client } = await connectClient(({ type }) =>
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
  await client.disconnect()
})
