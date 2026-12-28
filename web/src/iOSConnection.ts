import type { ReceivableData, SendableData } from './Connection'
import type Connection from './Connection'
import type Data from './Data'
import type { Observer } from './ObservableReader'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type { RemoteFunctionError } from './RemoteFunctionResponse'

import { ErrorMessages } from './Client'
import ClientError from './ClientError'
import assert from './lib/assert'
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
    const controller = new AbortController()
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.subscribe(name, observer, controller.signal)

    return () => {
      controller.abort()
    }
  }

  private async subscribe(
    name: string,
    observer: Observer,
    signal: AbortSignal,
  ): Promise<void> {
    try {
      const { href } = this.getURL('subscribe', name)
      let response = await this.context.fetch(href, { signal })

      while (!(await this.readEvents(response, observer, signal))) {
        // iOS breaks the stream when the user leaves the page, and can restore
        // the page later. A request before that would fail.
        await new Promise((resolve) => {
          this.context.addEventListener('pageshow', resolve, { once: true })
        })
        response = await this.context.fetch(href, { signal })
      }

      if (!signal.aborted) {
        observer.done()
      }
    } catch (error) {
      if (!signal.aborted) {
        observer.error(error)
      }
    }
  }

  /**
   * Read events, which are lines of JSON. An empty line is an event without data.
   *
   * @returns false if the stream breaks before its end.
   */
  private async readEvents(
    response: Response,
    observer: Observer,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (!response.ok) {
      throw ClientError.fromRemoteFunctionError(
        await this.getErrorFromFetchResponse(response),
      )
    }

    assert(response.body, ErrorMessages.BAD_RESPONSE)
    const reader = response.body.getReader()
    const decoder = new TextDecoder()
    let text = ''

    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>

      try {
        chunk = await reader.read()
      } catch {
        return signal.aborted
      }

      if (chunk.done || signal.aborted) {
        return true
      }

      const lines = (
        text + decoder.decode(chunk.value, { stream: true })
      ).split('\n')
      text = lines.pop() ?? ''

      for (const line of lines) {
        observer.next(line ? JSON.parse(line) : null)
      }
    }
  }

  private getURL(operation: 'invoke' | 'subscribe', name: string): URL {
    // The native side reads the name from one path component. URL parsing
    // removes `.` and `..` even when they are escaped, and iOS splits the path
    // at an escaped slash too, which would use another name.
    assert(
      !['', '.', '..'].includes(name) && !name.includes('/'),
      `${operation === 'invoke' ? 'Function' : 'Observable'} name is not supported on iOS: '${name}'. It must not be empty, '.' or '..', or contain '/'.`,
    )

    return new URL(`${operation}/${encodeURIComponent(name)}`, this.rpcURL)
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
