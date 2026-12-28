import type { ReceivableData, SendableData } from './Connection'
import type Connection from './Connection'
import type Data from './Data'

import { ErrorMessages } from './Client'
import assert from './lib/assert'
import Deferred from './lib/Deferred'
import isNonNull from './lib/isNonNull'
import { log } from './lib/log'
import { toRemoteFunctionError } from './RemoteFunctionResponse'

export interface AndroidConnectionOptions {
  readonly rpcURL: URL
  readonly context: Window
  readonly onReceive: (data: ReceivableData) => void
}

/**
 * Read a message sent by the native side.
 *
 * A malformed message with an `id` becomes an error response, so that its call
 * is rejected.
 *
 * @returns null if the message is malformed and has no `id`.
 */
const parseMessage = (json: unknown): ReceivableData | null => {
  let message: unknown

  try {
    message = JSON.parse(String(json))
  } catch {
    return null
  }

  const { type, id, status, data, error } = (message ?? {}) as Record<
    string,
    unknown
  >

  if (typeof id !== 'string' || !id) {
    return null
  }

  if (type === 'event') {
    return status === 'next'
      ? { type, id, status, data }
      : status === 'done'
        ? { type, id, status }
        : { type, id, status: 'error', error: toRemoteFunctionError(error) }
  }

  return type === 'response' && status === 'success' && data !== undefined
    ? { type, id, status, data: data as Data } // may be any JSON value
    : {
        type: 'response',
        id,
        status: 'error',
        error: toRemoteFunctionError(error),
      }
}

export default class AndroidConnection implements Connection {
  protected rpcURL: URL
  protected context: Window
  protected onReceive: (data: ReceivableData) => void

  protected port: MessagePort | null = null
  protected connected: Deferred<void> | null = null

  constructor({ rpcURL, context, onReceive }: AndroidConnectionOptions) {
    this.rpcURL = rpcURL
    this.context = context
    this.onReceive = onReceive
  }

  async connect(): Promise<void> {
    log.debug('Attempting to connect...')

    const connected = new Deferred<void>()

    this.context.addEventListener('message', this.handleContextMessage)
    this.context.addEventListener(
      'messageerror',
      this.handleContextMessageError,
    )

    this.connected = connected

    const subscribeURL = new URL('subscribe', this.rpcURL)
    const response = await this.context.fetch(subscribeURL.href)

    log.debug('Initiating subscription...')
    assert(response.ok, 'Error occurred while subscribing.')
    await connected.promise
    log.debug('Connection established!')
  }

  async disconnect(): Promise<void> {
    this.context.removeEventListener('message', this.handleContextMessage)
    this.context.removeEventListener(
      'messageerror',
      this.handleContextMessageError,
    )

    if (this.port) {
      this.port.onmessage = null
      this.port.onmessageerror = null
      this.port.close()
      this.port = null
    }

    this.connected = null

    log.debug('Disconnected.')
  }

  send(data: SendableData): void {
    assert(isNonNull(this.port), ErrorMessages.NOT_CONNECTED)
    assert(
      data.type !== 'invoke' ||
        !(data.data instanceof ArrayBuffer || ArrayBuffer.isView(data.data)),
      'Binary data is not supported on Android.',
    )

    this.port.postMessage(JSON.stringify(data))
  }

  receive(data: ReceivableData): void {
    this.onReceive(data)
  }

  private handleContextMessage = (event: MessageEvent<unknown>): void => {
    if (event.data !== 'peregrine:connect') {
      log.debug(
        `Received 'message' from context with unexpected data (event.data = %O)`,
        event.data,
      )

      return
    }

    // Messages from the native library have an empty origin. Messages from pages
    // never do: the origin of a sandboxed frame, for example, is 'null'.
    if (event.origin !== '') {
      log.debug(
        `Received 'message' from context with unexpected origin (event.origin = %O)`,
        event.origin,
      )

      return
    }

    if (!this.connected) {
      log.error(
        `Received 'message' from context before a connection was attempted (event.data = %O)`,
        event.data,
      )

      return
    }

    const [port] = event.ports

    // Can't use `addEventListener()` for some reason.
    port.onmessage = this.handlePortMessage
    port.onmessageerror = this.handlePortMessageError

    this.context.removeEventListener('message', this.handleContextMessage)
    this.context.removeEventListener(
      'messageerror',
      this.handleContextMessageError,
    )

    this.port = port
    this.connected.resolve()
    this.connected = null
  }

  private handleContextMessageError = (event: MessageEvent<unknown>): void => {
    // See `handleContextMessage`.
    if (event.origin !== '') {
      log.debug(
        `Received 'messageerror' from context with unexpected origin (event.origin = %O)`,
        event.origin,
      )

      return
    }

    log.error(`Received 'messageerror' from context (event: %O)`, event)

    this.connected?.reject(new Error('Could not connect to message port.'))
  }

  private handlePortMessage = (event: MessageEvent<unknown>): void => {
    const message = parseMessage(event.data)

    if (!message) {
      log.error(
        `Ignored malformed message from message port (event.data = %O)`,
        event.data,
      )

      return
    }

    this.receive(message)
  }

  private handlePortMessageError = (event: MessageEvent<unknown>): void => {
    log.error(`Received 'messageerror' from message port (event: %O)`, event)
  }
}
