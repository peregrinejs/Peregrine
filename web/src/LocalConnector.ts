import type Connector from './Connector'
import type AsyncIterableSubject from './lib/AsyncIterableSubject'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'
import type { RemoteFunction, RemoteObservable } from './StringClient'

import { ErrorMessages } from './Client'
import assert from './lib/assert'
import generateId from './lib/generateId'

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
  protected readonly subscriptions: Map<string, AsyncIterableSubject<unknown>> =
    new Map()

  protected connected = false

  constructor(config: LocalConnectorConfig<T>) {
    this.interface = config.interface
  }

  async connect(): Promise<void> {
    this.connected = true
  }

  async disconnect(): Promise<void> {
    // TODO: cancel async iterators
    this.subscriptions.clear()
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
        type: 'response',
        id: request.id,
        status: 'success',
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        data,
      }
    } catch (e) {
      return {
        type: 'response',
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

  subscribe(name: string, events: AsyncIterableSubject<unknown>): string {
    const id = generateId()
    this.subscriptions.set(id, events)
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this.subscribeToObservable(
      id,
      this.interface[name] as () => RemoteObservable<unknown>,
      events,
    )
    return id
  }

  unsubscribe(id: string): void {
    this.subscriptions.delete(id)
  }

  private async subscribeToObservable(
    id: string,
    observable: () => RemoteObservable<unknown>,
    events: AsyncIterableSubject<unknown>,
  ): Promise<void> {
    try {
      for await (const data of observable()) {
        if (!this.subscriptions.has(id)) {
          return
        }

        events.next(data)
      }

      if (this.subscriptions.delete(id)) {
        events.done()
      }
    } catch (error) {
      if (this.subscriptions.delete(id)) {
        events.error(error)
      }
    }
  }
}
