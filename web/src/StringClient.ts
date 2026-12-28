import type Client from './Client'
import type Connector from './Connector'
import type Data from './Data'

import { ErrorMessages } from './Client'
import ClientError from './ClientError'
import assert from './lib/assert'
import AsyncIterableSubject from './lib/AsyncIterableSubject'
import generateId from './lib/generateId'
import isNonNull from './lib/isNonNull'
import { detectPlatform } from './lib/Platform'

export type RemoteFunction<I, O> = (arg: I) => Promise<O>
export type RemoteObservable<T> = AsyncIterable<T>
export type RemoteInterface = Record<
  string,
  RemoteFunction<any, any> | RemoteObservable<any>
>

export type RemoteFunctions<T extends RemoteInterface> = {
  [K in keyof T]: T[K] extends RemoteFunction<any, any> ? T[K] : never
}

export interface StringClientConfig {
  readonly connector?: Connector
}

export default class StringClient<T extends RemoteInterface> implements Client {
  private readonly _options: StringClientConfig

  private readonly _functionCache: Map<
    string,
    RemoteFunction<unknown, unknown>
  > = new Map()

  private readonly _subscriptions: Set<{
    id: string
    readonly name: string
    readonly events: AsyncIterableSubject<unknown>
  }> = new Set()

  private _connectorPromise: Promise<Connector> | null = null
  private _connector: Connector | null = null
  private _disconnecting: Promise<void> | null = null

  constructor(config: StringClientConfig = {}) {
    this._options = config
  }

  async connect(context: Window = globalThis.window): Promise<void> {
    const connecting = (this._connectorPromise ??= this._connect(context))

    try {
      await connecting
    } catch (error) {
      // Calls to `disconnect()` and `connect()` may have replaced it.
      if (this._connectorPromise === connecting) {
        this._connectorPromise = null
      }

      throw error
    }
  }

  async disconnect(): Promise<void> {
    assert(isNonNull(this._connectorPromise), ErrorMessages.NOT_CONNECTED)
    this._disconnecting = this._disconnect(this._connectorPromise)
    this._connectorPromise = null
    await this._disconnecting
  }

  async url(path: string): Promise<URL> {
    assert(isNonNull(this._connectorPromise), ErrorMessages.NOT_CONNECTED)
    const connector = await this._connectorPromise
    return await connector.url(path.replace(/^\/+/, ''))
  }

  /**
   * Get a remote interface endpoint by name.
   *
   * This will return a handle to either a remote function or remote
   * observable.
   *
   * @param name - The name of the remote function or observable.
   */
  get<N extends keyof T>(name: N): T[N] {
    assert(typeof name === 'string', ErrorMessages.BAD_ENDPOINT_NAME)

    if (name.endsWith('$')) {
      const observable: RemoteObservable<unknown> = {
        [Symbol.asyncIterator]: () => this._subscribe(name),
      }

      return observable as T[N]
    }

    let fn = this._functionCache.get(name)

    if (!fn) {
      fn = async (data) => {
        assert(isNonNull(this._connectorPromise), ErrorMessages.NOT_CONNECTED)
        const connector = await this._connectorPromise
        const response = await connector.invoke({
          type: 'invoke',
          id: generateId(),
          function: name,
          data: data as Data, // FIXME: `data` should be validated
        })

        if (response.status === 'error') {
          throw ClientError.fromRemoteFunctionError(response.error)
        }

        return response.data
      }

      this._functionCache.set(name, fn)
    }

    return fn as T[N]
  }

  /**
   * Invoke a remote function by name.
   *
   * @param name - The name of the remote function.
   * @param arg - The argument of the remote function, if any.
   */
  invoke<N extends keyof RemoteFunctions<T>>(
    name: N,
    arg?: Parameters<RemoteFunctions<T>[N]>[0],
  ): ReturnType<RemoteFunctions<T>[N]> {
    const fn = this.get(name)
    assert(typeof fn === 'function', ErrorMessages.BAD_INVOCATION)
    return fn(arg) as ReturnType<RemoteFunctions<T>[N]>
  }

  private _subscribe(name: string): AsyncIterator<unknown> {
    const events = new AsyncIterableSubject<unknown>()
    const iterator = events[Symbol.asyncIterator]()
    const subscription = { id: generateId(), name, events }

    const unsubscribe = () => {
      this._subscriptions.delete(subscription)
      this._connector?.unsubscribe(subscription.id)
    }

    // Without a connection, it subscribes in `connect()`.
    this._subscriptions.add(subscription)
    this._connector?.subscribe(subscription.id, name, events)

    return {
      next: async () => {
        try {
          const result = await iterator.next()

          if (result.done) {
            unsubscribe()
          }

          return result
        } catch (error) {
          unsubscribe()
          throw error
        }
      },
      return: async () => {
        unsubscribe()
        await iterator.return?.()
        return { value: undefined, done: true }
      },
    }
  }

  private async _connect(context: Window): Promise<Connector> {
    if (this._disconnecting) {
      await Promise.allSettled([this._disconnecting])
    }

    const connector = await this._loadConnector(context)
    await connector.connect()
    this._connector = connector

    for (const subscription of this._subscriptions) {
      // The previous connection may still be ending the subscription with the old id.
      subscription.id = generateId()
      connector.subscribe(
        subscription.id,
        subscription.name,
        subscription.events,
      )
    }

    return connector
  }

  private async _disconnect(connecting: Promise<Connector>): Promise<void> {
    const connector = await connecting
    this._connector = null
    await connector.disconnect()
  }

  private async _loadConnector(context: Window): Promise<Connector> {
    if (this._options.connector) {
      return this._options.connector
    }

    assert(isNonNull(context), ErrorMessages.MISSING_CONTEXT)

    const platform = detectPlatform(context)

    if (platform === 'android') {
      const { default: AndroidConnector } = await import('./AndroidConnector')
      return new AndroidConnector({
        context,
      })
    }

    if (platform === 'ios') {
      const { default: iOSConnector } = await import('./iOSConnector')
      return new iOSConnector({
        context,
      })
    }

    throw new Error(ErrorMessages.UNKNOWN_PLATFORM)
  }
}
