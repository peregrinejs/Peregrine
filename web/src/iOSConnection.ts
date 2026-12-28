import type { ReceivableData, SendableData } from './Connection'
import type Connection from './Connection'
import type Data from './Data'
import type { Observer } from './ObservableReader'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type { RemoteFunctionError } from './RemoteFunctionResponse'

import { ErrorMessages } from './Client'
import iOSSubscription from './iOSSubscription'
import assert from './lib/assert'
import { toRemoteFunctionError } from './RemoteFunctionResponse'

export interface iOSConnectionOptions {
  readonly rpcURL: URL
  readonly context: Window
  readonly onReceive: (data: ReceivableData) => void
}

export default class iOSConnection implements Connection {
  protected rpcURL: URL
  readonly context: Window
  protected onReceive: (data: ReceivableData) => void

  protected connected = false

  constructor({ rpcURL, context, onReceive }: iOSConnectionOptions) {
    this.rpcURL = rpcURL
    this.context = context
    this.onReceive = onReceive
  }

  async connect(): Promise<void> {
    this.connected = true
  }

  async disconnect(): Promise<void> {
    this.connected = false
  }

  send(data: SendableData): void {
    assert(this.connected, ErrorMessages.NOT_CONNECTED)
    // Throw here, so that the caller gets this error and not an error response.
    const invokeURL = this.getURL('invoke', data.function)
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.sendRemoteFunctionRequest(data, invokeURL)
  }

  receive(data: ReceivableData): void {
    this.onReceive(data)
  }

  observe(name: string, observer: Observer): () => void {
    const subscription = new iOSSubscription(this, name, observer)
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    subscription.start()

    return () => {
      subscription.stop()
    }
  }

  getURL(
    operation: 'invoke' | 'subscribe' | 'unsubscribe',
    name: string,
    id?: string,
  ): URL {
    // The native side reads the name from one path component. URL parsing
    // removes `.` and `..` even when they are escaped, and iOS splits the path
    // at an escaped slash too, which would use another name.
    assert(
      !['', '.', '..'].includes(name) && !name.includes('/'),
      `${operation === 'invoke' ? 'Function' : 'Observable'} name is not supported on iOS: '${name}'. It must not be empty, '.' or '..', or contain '/'.`,
    )

    const path = `${operation}/${encodeURIComponent(name)}`
    return new URL(id ? `${path}/${id}` : path, this.rpcURL)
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
  async getErrorFromFetchResponse(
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
