import type Data from './Data'
import type IncomingMessage from './IncomingMessage'
import type OutgoingMessage from './OutgoingMessage'
import type Transport from './Transport'

import assert from './lib/assert'
import Deferred from './lib/Deferred'
import { log } from './lib/log'
import { toRemoteError } from './RemoteError'

export interface AndroidTransportConfig {
  readonly rpcURL: URL
  readonly context: Window
  readonly onReceive: (message: IncomingMessage) => void
}

/**
 * Read a message sent by the native side.
 *
 * A malformed message with an `id` becomes an error, so that its call or loop
 * fails.
 *
 * @returns null if the message is malformed and has no `id`.
 */
const parseMessage = (json: unknown): IncomingMessage | null => {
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

  if (type === 'event' && status === 'next' && data !== undefined) {
    return { type, id, status, data }
  }

  if (type === 'event' && status === 'done') {
    return { type, id, status }
  }

  if (type === 'response' && status === 'success' && data !== undefined) {
    return { type, id, status, data: data as Data } // may be any JSON value
  }

  return {
    type: type === 'event' ? 'event' : 'response',
    id,
    status: 'error',
    error: toRemoteError(error),
  }
}

export default class AndroidTransport implements Transport {
  protected rpcURL: URL
  protected context: Window
  protected onReceive: (message: IncomingMessage) => void

  protected port: MessagePort | null = null
  protected portReceived: Deferred<void> | null = null
  protected connecting = false

  protected readonly waiting: { message: OutgoingMessage; json: string }[] = []

  constructor({ rpcURL, context, onReceive }: AndroidTransportConfig) {
    this.rpcURL = rpcURL
    this.context = context
    this.onReceive = onReceive
  }

  send(message: OutgoingMessage): void {
    if (message.type === 'invoke') {
      assert(
        !(
          message.data instanceof ArrayBuffer ||
          ArrayBuffer.isView(message.data)
        ),
        'Binary data is not supported on Android.',
      )
    }

    const json = JSON.stringify(message)

    // A port can arrive before its attempt is over. Messages then still wait,
    // so that they keep their order.
    if (this.port && !this.connecting) {
      this.port.postMessage(json)
      return
    }

    if (message.type === 'unsubscribe') {
      // Its loop was left before the port arrived, or could not subscribe.
      const index = this.waiting.findIndex(
        (waiting) =>
          waiting.message.type === 'subscribe' &&
          waiting.message.id === message.id,
      )

      if (index !== -1) {
        this.waiting.splice(index, 1)
      }

      return
    }

    this.waiting.push({ message, json })

    if (!this.connecting) {
      void this.connect()
    }
  }

  private async connect(): Promise<void> {
    this.connecting = true

    try {
      await this.requestPort()
    } catch (error) {
      this.connecting = false

      for (const { message } of this.waiting.splice(0)) {
        this.fail(message, error)
      }

      return
    }

    this.connecting = false

    for (const { json } of this.waiting.splice(0)) {
      this.port?.postMessage(json)
    }
  }

  private fail(message: OutgoingMessage, reason: unknown): void {
    const error = { message: String(reason), code: null }

    if (message.type === 'invoke') {
      this.receive({ type: 'response', id: message.id, status: 'error', error })
    } else if (message.type === 'subscribe') {
      this.receive({ type: 'event', id: message.id, status: 'error', error })
    }
  }

  private async requestPort(): Promise<void> {
    log.debug('Attempting to connect...')

    const portReceived = new Deferred<void>()
    this.portReceived = portReceived

    this.context.addEventListener('message', this.handleContextMessage)
    this.context.addEventListener(
      'messageerror',
      this.handleContextMessageError,
    )

    try {
      const response = await this.context.fetch(this.getConnectURL().href)

      log.debug('Waiting for message port...')
      assert(response.ok, 'Error occurred while connecting.')
      await portReceived.promise
      log.debug('Connection established!')
    } catch (error) {
      this.close()
      throw error
    }
  }

  private close(): void {
    this.context.removeEventListener('message', this.handleContextMessage)
    this.context.removeEventListener(
      'messageerror',
      this.handleContextMessageError,
    )

    this.closePort()
  }

  private closePort(): void {
    if (this.port) {
      this.port.onmessage = null
      this.port.onmessageerror = null
      this.port.close()
      this.port = null
    }
  }

  receive(message: IncomingMessage): void {
    this.onReceive(message)
  }

  private getConnectURL(): URL {
    return new URL('connect', this.rpcURL)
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

    const [port] = event.ports

    // The native side uses only its newest port, and the port of a failed
    // attempt can still arrive during the next one. So keep listening.
    this.closePort()

    // Can't use `addEventListener()` for some reason.
    port.onmessage = this.handlePortMessage
    port.onmessageerror = this.handlePortMessageError

    this.port = port
    this.portReceived?.resolve()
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

    this.portReceived?.reject(new Error('Could not connect to message port.'))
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
