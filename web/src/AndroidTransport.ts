import type Data from './Data'
import type { ReceivableData, SendableData } from './Transport'
import type Transport from './Transport'

import { ErrorMessages } from './Client'
import assert from './lib/assert'
import Deferred from './lib/Deferred'
import isNonNull from './lib/isNonNull'
import { log } from './lib/log'
import { toRemoteError } from './RemoteError'

export interface AndroidTransportOptions {
  readonly rpcURL: URL
  readonly context: Window
  readonly onReceive: (data: ReceivableData) => void
}

/**
 * Read a message sent by the native side.
 *
 * A malformed message with an `id` becomes an error, so that its call or loop
 * fails.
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
  protected onReceive: (data: ReceivableData) => void

  protected port: MessagePort | null = null
  protected portReceived = new Deferred<void>()
  protected connected: Promise<void> | null = null

  /** The IDs of the loops that wait for the port. */
  protected readonly waitingLoops: Set<string> = new Set()

  constructor({ rpcURL, context, onReceive }: AndroidTransportOptions) {
    this.rpcURL = rpcURL
    this.context = context
    this.onReceive = onReceive
  }

  send(data: SendableData): void {
    if (data.type === 'invoke') {
      assert(
        !(data.data instanceof ArrayBuffer || ArrayBuffer.isView(data.data)),
        'Binary data is not supported on Android.',
      )
    } else if (
      data.type === 'unsubscribe' &&
      (this.waitingLoops.delete(data.id) || !this.port)
    ) {
      // Its loop was left before the port arrived, or could not subscribe.
      return
    }

    const message = JSON.stringify(data)

    if (data.type === 'subscribe') {
      this.waitingLoops.add(data.id)
    }

    void this.post(data, message)
  }

  /**
   * Send a message once the port is there. Messages keep their order.
   */
  private async post(data: SendableData, message: string): Promise<void> {
    try {
      await this.connect()
    } catch (error) {
      if (this.isWanted(data)) {
        this.fail(data, error)
      }

      return
    }

    if (this.isWanted(data)) {
      assert(isNonNull(this.port), ErrorMessages.NOT_CONNECTED)
      this.port.postMessage(message)
    }
  }

  private isWanted(data: SendableData): boolean {
    return data.type !== 'subscribe' || this.waitingLoops.delete(data.id)
  }

  private fail(data: SendableData, reason: unknown): void {
    const error = { message: String(reason), code: null }

    if (data.type === 'invoke') {
      this.onReceive({ type: 'response', id: data.id, status: 'error', error })
    } else if (data.type === 'subscribe') {
      this.onReceive({ type: 'event', id: data.id, status: 'error', error })
    }
  }

  /**
   * Connect for the first message. Messages that overlap share one attempt,
   * and the next message after a failed attempt tries again.
   */
  private connect(): Promise<void> {
    this.connected ??= this.requestPort()
    return this.connected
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
      this.connected = null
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
    this.portReceived.resolve()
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

    this.portReceived.reject(new Error('Could not connect to message port.'))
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

    this.onReceive(message)
  }

  private handlePortMessageError = (event: MessageEvent<unknown>): void => {
    log.error(`Received 'messageerror' from message port (event: %O)`, event)
  }
}
