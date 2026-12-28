import type Connector from './Connector'
import type { Observer } from './ObservableReader'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'
import type { RemoteFunction, RemoteObservable } from './StringClient'

import { ErrorMessages } from './Client'
import assert from './lib/assert'

export type LocalConnectorInterface = Record<
  string,
  RemoteFunction<any, any> | (() => RemoteObservable<any>)
>

export interface LocalConnectorConfig<T extends LocalConnectorInterface> {
  readonly interface: T
}

export default class LocalConnector<
  T extends LocalConnectorInterface,
> implements Connector {
  protected readonly interface: T
  protected connected = false

  constructor(config: LocalConnectorConfig<T>) {
    this.interface = config.interface
  }

  async connect(): Promise<void> {
    this.connected = true
  }

  async disconnect(): Promise<void> {
    this.connected = false
  }

  async invoke(
    request: RemoteFunctionRequest,
  ): Promise<RemoteFunctionResponse> {
    assert(this.connected, ErrorMessages.NOT_CONNECTED)
    const fn = this.interface[request.function]
    assert(typeof fn === 'function', ErrorMessages.BAD_INVOCATION)

    try {
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const data = await fn(request.data)

      return {
        id: request.id,
        status: 'success',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data,
      }
    } catch (e) {
      return {
        id: request.id,
        status: 'error',
        error: {
          message: e instanceof Error ? e.message : String(e),
          code: null,
        },
      }
    }
  }

  async url(path: string): Promise<URL> {
    return new URL(path)
  }

  observe(name: string, observer: Observer): () => void {
    const observable = this.interface[name] as () => RemoteObservable<unknown>
    let subscribed = true

    const read = async () => {
      try {
        for await (const data of observable()) {
          if (!subscribed) {
            return
          }

          observer.next(data)
        }

        if (subscribed) {
          observer.done()
        }
      } catch (error) {
        if (subscribed) {
          observer.error(error)
        }
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    read()

    return () => {
      subscribed = false
    }
  }
}
