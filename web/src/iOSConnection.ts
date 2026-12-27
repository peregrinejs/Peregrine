import type { ReceivableData, SendableData } from './Connection'
import type Connection from './Connection'
import type Data from './Data'
import type RemoteFunctionRequest from './RemoteFunctionRequest'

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
      const index = event.data.indexOf('$')
      const observable = event.data.slice(0, index + 1)
      const message = event.data.slice(index + 1)
      let data: unknown

      try {
        assert(observable, 'Observable name is missing.')
        data = message ? JSON.parse(message) : null
      } catch (error) {
        log.error(
          `Ignored malformed event (event.data = %O, error: %O)`,
          event.data,
          error,
        )

        return
      }

      this.receive({ observable, data })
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
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.sendRemoteFunctionRequest(data)
  }

  receive(data: ReceivableData): void {
    this.onReceive(data)
  }

  private async sendRemoteFunctionRequest(
    request: RemoteFunctionRequest,
  ): Promise<void> {
    const invokeURL = new URL(`invoke/${request.function}`, this.rpcURL)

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
        const error = toRemoteFunctionError(await response.json())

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
    const contentType =
      response.headers.get('Content-Type') ?? 'application/octet-stream'
    const mimeType = contentType.split(';', 1)[0]

    switch (mimeType) {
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
}
