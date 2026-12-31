import type Data from './Data'
import type RemoteError from './RemoteError'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type { IncomingMessage, OutgoingMessage } from './Transport'
import type Transport from './Transport'

import ErrorMessages from './ErrorMessages'
import assert from './lib/assert'
import generateId from './lib/generateId'
import wait from './lib/wait'
import { toRemoteError } from './RemoteError'

export interface iOSTransportConfig {
  readonly rpcURL: URL
  readonly context: Window
  readonly onReceive: (message: IncomingMessage) => void
}

export default class iOSTransport implements Transport {
  protected rpcURL: URL
  protected context: Window
  protected onReceive: (message: IncomingMessage) => void

  protected readonly subscriptions: Map<string, AbortController> = new Map()

  constructor({ rpcURL, context, onReceive }: iOSTransportConfig) {
    this.rpcURL = rpcURL
    this.context = context
    this.onReceive = onReceive
  }

  send(message: OutgoingMessage): void {
    switch (message.type) {
      case 'invoke': {
        // Throw here, so that the caller gets this error and not an error response.
        const invokeURL = this.getInvokeURL(message.function)
        void this.sendRemoteFunctionRequest(message, invokeURL)
        break
      }
      case 'subscribe': {
        void this.subscribe(message.id, message.observable)
        break
      }
      case 'unsubscribe': {
        this.subscriptions.get(message.id)?.abort()
        this.subscriptions.delete(message.id)
        break
      }
    }
  }

  receive(message: IncomingMessage): void {
    this.onReceive(message)
  }

  /**
   * Request events until the observable ends. Each response has all events that
   * wait on the native side, and is empty after the last one.
   */
  private async subscribe(id: string, name: string): Promise<void> {
    const controller = new AbortController()
    const { signal } = controller
    let nativeId = id
    let subscribed = false
    const handlePageHide = () => {
      void this.unsubscribe(nativeId)
    }

    this.context.addEventListener('pagehide', handlePageHide)
    this.subscriptions.set(id, controller)

    try {
      while (!signal.aborted) {
        const url = this.getSubscribeURL(name, nativeId)
        let response: Response
        let events = ''

        try {
          response = await this.context.fetch(url.href, { signal })

          if (response.ok) {
            subscribed = true
            events = await response.text()
          }
        } catch (error) {
          if (!subscribed || signal.aborted) {
            throw error
          }

          // iOS breaks requests when the page navigates, even if it then stays or
          // is restored later. The response may have had events, so start again.
          await wait(100)
          await this.unsubscribe(nativeId)
          nativeId = generateId()
          continue
        }

        if (!response.ok) {
          const error = await this.getErrorFromFetchResponse(response)
          this.receive({ type: 'event', id, status: 'error', error })
          return
        }

        if (!events) {
          this.receive({ type: 'event', id, status: 'done' })
          return
        }

        for (const data of JSON.parse(events) as unknown[]) {
          this.receive({ type: 'event', id, status: 'next', data })
        }
      }
    } catch (error) {
      this.receive({
        type: 'event',
        id,
        status: 'error',
        error: { message: String(error), code: null },
      })
    } finally {
      this.context.removeEventListener('pagehide', handlePageHide)
      await this.unsubscribe(nativeId)
    }
  }

  private async unsubscribe(nativeId: string): Promise<void> {
    try {
      await this.context.fetch(this.getUnsubscribeURL(nativeId).href)
    } catch {
      // The native side ends the subscription of a page that is gone.
    }
  }

  private getInvokeURL(name: string): URL {
    return new URL(`invoke/${this.encodeName(name)}`, this.rpcURL)
  }

  private getSubscribeURL(name: string, id: string): URL {
    return new URL(`subscribe/${this.encodeName(name)}/${id}`, this.rpcURL)
  }

  private getUnsubscribeURL(id: string): URL {
    return new URL(`unsubscribe/${id}`, this.rpcURL)
  }

  private encodeName(name: string): string {
    // The native side reads the name from one path component. URL parsing
    // removes `.` and `..` even when they are escaped, and iOS splits the path
    // at an escaped slash too, which would use another name.
    assert(
      !['', '.', '..'].includes(name) && !name.includes('/'),
      `Name is not supported on iOS: '${name}'. It must not be empty, '.' or '..', or contain '/'.`,
    )

    return encodeURIComponent(name)
  }

  private async sendRemoteFunctionRequest(
    request: RemoteFunctionRequest,
    invokeURL: URL,
  ): Promise<void> {
    try {
      const { contentType, body } = this.getFetchBodyFromData(request.data)
      const response = await this.context.fetch(invokeURL.href, {
        method: 'POST',
        headers: {
          'Content-Type': contentType,
        },
        body,
      })

      if (response.ok) {
        const data = await this.getDataFromFetchResponse(response)

        this.receive({
          type: 'response',
          id: request.id,
          status: 'success',
          data,
        })
      } else {
        const error = await this.getErrorFromFetchResponse(response)

        this.receive({
          type: 'response',
          id: request.id,
          status: 'error',
          error,
        })
      }
    } catch (error) {
      this.receive({
        type: 'response',
        id: request.id,
        status: 'error',
        error: { message: String(error), code: null },
      })
    }
  }

  private getFetchBodyFromData(data: Data): {
    contentType: string
    body: ArrayBuffer | string | null
  } {
    if (data instanceof ArrayBuffer) {
      return { contentType: 'application/octet-stream', body: data }
    }

    if (ArrayBuffer.isView(data)) {
      // Copy only the bytes in the view, which may be part of a larger buffer.
      const { buffer } = new Uint8Array(
        data.buffer,
        data.byteOffset,
        data.byteLength,
      ).slice()

      return { contentType: 'application/octet-stream', body: buffer }
    }

    const json = JSON.stringify(data, (_, value: unknown) =>
      typeof value === 'string' ? this.replaceLoneSurrogates(value) : value,
    ) as string | undefined

    return { contentType: 'application/json', body: json ?? null }
  }

  private replaceLoneSurrogates(text: string): string {
    return text.replace(
      /[\uD800-\uDBFF][\uDC00-\uDFFF]|[\uD800-\uDFFF]/g,
      (match) => (match.length === 2 ? match : '�'),
    )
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
  ): Promise<RemoteError> {
    if (this.getMimeType(response) === 'text/plain') {
      const message = await response.text()

      return { message: message || ErrorMessages.BAD_RESPONSE, code: null }
    }

    return toRemoteError(await response.json())
  }

  private getMimeType(response: Response): string {
    const contentType =
      response.headers.get('Content-Type') ?? 'application/octet-stream'

    return contentType.split(';', 1)[0]
  }
}
