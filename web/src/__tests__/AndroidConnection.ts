import { getEventListeners } from 'node:events'
import { expect, it, vi } from 'vitest'

import type { ReceivableData } from '../Connection'

import AndroidConnection from '../AndroidConnection'
import { ErrorMessages } from '../Client'
import wait from '../lib/wait'

class FakePort extends EventTarget {
  onmessage: ((event: { data: string }) => void) | null = null
  postMessage = vi.fn<(message: string) => void>()
}

const request = { id: '1', function: 'echo', data: { name: 'hi' } }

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
   */
  const postToWindow = (data: unknown): FakePort => {
    const port = new FakePort()
    const event = Object.assign(new Event('message'), { data, ports: [port] })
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

it('should connect once the port arrives and ignore other messages', async () => {
  const { connection, fetch, postToWindow } = createConnection()
  const connected = connection.connect()
  expect(fetch.mock.calls).toEqual([['https://peregrine/__rpc__/subscribe']])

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

it('should send requests as JSON', async () => {
  const { connection, port } = await connect()
  connection.send(request)
  expect(port.postMessage).toHaveBeenCalledTimes(1)
  expect(JSON.parse(port.postMessage.mock.calls[0][0])).toEqual(request)
})

it('should reject binary data', async () => {
  const { connection, port } = await connect()
  expect(() => {
    connection.send({ ...request, data: new ArrayBuffer(1) })
  }).toThrow('Binary data is not supported on Android.')
  expect(port.postMessage).not.toHaveBeenCalled()
})

it.each([
  ['a response', { id: '1', status: 'success', data: { name: 'hi' } }],
  [
    'an error response',
    { id: '1', status: 'error', error: { message: 'No', code: null } },
  ],
  ['an event', { observable: 'count$', data: 1 }],
])('should receive %s', async (_, data) => {
  const { onReceive, port } = await connect()
  port.onmessage?.({ data: JSON.stringify(data) })
  expect(onReceive.mock.calls).toEqual([[data]])
})

it('should stop sending after it disconnects', async () => {
  const { connection, port } = await connect()
  await connection.disconnect()
  expect(() => {
    connection.send(request)
  }).toThrow(ErrorMessages.NOT_CONNECTED)
  expect(port.postMessage).not.toHaveBeenCalled()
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
