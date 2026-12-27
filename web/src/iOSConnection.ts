import type { ReceivableData, SendableData } from './Connection'
import type Connection from './Connection'
import type Data from './Data'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type { RemoteFunctionError } from './RemoteFunctionResponse'
import type RemoteObservableEvent from './RemoteObservableEvent'

import { ErrorMessages } from './Client'
import assert from './lib/assert'
import Deferred from './lib/Deferred'
import isNonNull from './lib/isNonNull'
import { log } from './lib/log'
import { toRemoteFunctionError } from './RemoteFunctionResponse'

export interface iOSConnectionOptions {
  readonly rpcURL: URL
  readonly context: Window
  readonly onReceive: (data: ReceivableData) => void
}

export default class iOSConnection implements Connection {
  protected rpcURL: URL
  protected context: Window
  protected onReceive: (data: ReceivableData) => void

  protected source: EventSource | null = null
  protected connected: Deferred<void> | null = null

  constructor({ rpcURL, context, onReceive }: iOSConnectionOptions) {
    this.rpcURL = rpcURL
    this.context = context
    this.onReceive = onReceive
  }

  async connect(): Promise<void> {
    log.debug('Attempting to connect...')

    const connection = new Deferred<void>()
    const subscribeURL = new URL('subscribe', this.rpcURL)
    const source = new EventSource(subscribeURL)

    this.source = source
    this.connected = connection

    source.onopen = () => {
      connection.resolve()
    }

    source.onmessage = (event: MessageEvent<string>) => {
      let received: RemoteObservableEvent

      try {
        received = this.parseEvent(event.data)
      } catch (error) {
        log.error(
          `Ignored malformed event (event.data = %O, error: %O)`,
          event.data,
          error,
        )

        return
      }

      this.receive(received)
    }

    source.onerror = (event) => {
      log.error(`Received 'error' from event source (event: %O)`, event)
    }

    await connection.promise

    log.debug('Connection established!')
  }

  async disconnect(): Promise<void> {
    this.source?.close()
    this.source = null
    this.connected = null

    log.debug('Disconnected.')
  }

  send(data: SendableData): void {
    assert(isNonNull(this.source), ErrorMessages.NOT_CONNECTED)
    // Throw here, so that the caller gets this error and not an error response.
    const invokeURL = this.getInvokeURL(data.function)
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.sendRemoteFunctionRequest(data, invokeURL)
  }

  receive(data: ReceivableData): void {
    this.onReceive(data)
  }

  /**
   * Split an event into the observable name, which ends in `$`, and its data,
   * which is JSON or empty.
   *
   * The name can contain other `$`s, so it ends at the first one that is
   * followed by valid data. An earlier `$` cannot match: JSON allows `$` only
   * in strings, and the data cannot close a string that the name opened.
   */
  private parseEvent(event: string): RemoteObservableEvent {
    let error: unknown = new Error('Observable name is missing.')

    for (let i = event.indexOf('$'); i !== -1; i = event.indexOf('$', i + 1)) {
      const message = event.slice(i + 1)

      try {
        const data: unknown = message ? JSON.parse(message) : null

        return { observable: event.slice(0, i + 1), data }
      } catch (parseError) {
        error = parseError
      }
    }

    throw error
  }

  private getInvokeURL(name: string): URL {
    // The native side reads the name from one path component. URL parsing
    // removes `.` and `..` even when they are escaped, and iOS splits the path
    // at an escaped slash too, which would call another function.
    assert(
      !['', '.', '..'].includes(name) && !name.includes('/'),
      `Function name is not supported on iOS: '${name}'. It must not be empty, '.' or '..', or contain '/'.`,
    )

    return new URL(`invoke/${encodeURIComponent(name)}`, this.rpcURL)
  }

  private async sendRemoteFunctionRequest(
    request: RemoteFunctionRequest,
    invokeURL: URL,
  ): Promise<void> {
    try {
      const response = await this.context.fetch(invokeURL.href, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/octet-stream',
        },
        body: this.convertDataToArrayBuffer(request.data),
      })

      if (response.ok) {
        const data = await this.getDataFromFetchResponse(response)

        this.receive({
          id: request.id,
          status: 'success',
          data,
        })
      } else {
        const error = await this.getErrorFromFetchResponse(response)

        this.receive({
          id: request.id,
          status: 'error',
          error,
        })
      }
    } catch (error) {
      this.receive({
        id: request.id,
        status: 'error',
        error: { message: String(error), code: null },
      })
    }
  }

  private convertDataToArrayBuffer(data: Data): ArrayBuffer {
    if (data instanceof ArrayBuffer) {
      return data
    }

    if (ArrayBuffer.isView(data)) {
      // Copy only the bytes in the view, which may be part of a larger buffer.
      return new Uint8Array(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      ).slice().buffer
    }

    const encoder = new TextEncoder()
    const buffer =
      typeof data === 'string'
        ? encoder.encode(data).buffer
        : typeof data === 'object'
          ? encoder.encode(JSON.stringify(data)).buffer
          : data

    return buffer
  }

  private getDataFromFetchResponse(response: Response): Promise<Data> {
    switch (this.getMimeType(response)) {
      case 'application/json': {
        return response.json()
      }
      case 'text/plain': {
        return response.text()
      }
      default: {
        return response.arrayBuffer()
      }
    }
  }

  /**
   * Native functions fail with JSON, but the native server itself answers in
   * plain text, for example if it does not know the operation.
   */
  private async getErrorFromFetchResponse(
    response: Response,
  ): Promise<RemoteFunctionError> {
    if (this.getMimeType(response) === 'text/plain') {
      const message = await response.text()

      return { message: message || ErrorMessages.BAD_RESPONSE, code: null }
    }

    return toRemoteFunctionError(await response.json())
  }

  private getMimeType(response: Response): string {
    const contentType =
      response.headers.get('Content-Type') ?? 'application/octet-stream'

    return contentType.split(';', 1)[0]
  }
}
