import type Client from './Client'
import type Connector from './Connector'
import type Data from './Data'
import type RemoteObservableEvent from './RemoteObservableEvent'

import { ErrorMessages } from './Client'
import ClientError from './ClientError'
import assert from './lib/assert'
import AsyncIterableSubject from './lib/AsyncIterableSubject'
import Broadcast from './lib/Broadcast'
import Deferred from './lib/Deferred'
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
  readonly events?: AsyncIterableSubject<RemoteObservableEvent>
}

export default class StringClient<T extends RemoteInterface> implements Client {
  private readonly _options: StringClientConfig

  private readonly _functionCache: Map<
    string,
    RemoteFunction<unknown, unknown>
  > = new Map()

  private readonly _broadcasts: Map<string, Broadcast<any>> = new Map()

  private _connector: Deferred<Connector> | null = null
  private _context: Window | null = null
  private _events: AsyncIterableSubject<RemoteObservableEvent>

  constructor(config: StringClientConfig = {}) {
    this._options = config
    this._events = config.events ?? new AsyncIterableSubject()
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    this._subscribeToEvents()
  }

  async connect(context?: Window): Promise<void> {
    const deferred = new Deferred<Connector>()
    // eslint-disable-next-line unicorn/prefer-await -- avoids an unhandled rejection when no calls wait
    deferred.promise.catch(() => undefined)
    this._connector = deferred
    this._context = context ?? null

    try {
      const connector = await this._loadConnector()
      await connector.connect()
      deferred.resolve(connector)
    } catch (error) {
      // Another call to `connect()` may have replaced it.
      if (this._connector === deferred) {
        this._connector = null
      }

      deferred.reject(error)
      throw error
    }
  }

  async disconnect(): Promise<void> {
    assert(isNonNull(this._connector), ErrorMessages.NOT_CONNECTED)
    const connector = await this._connector.promise
    await connector.disconnect()
    this._connector = null
    this._context = null
  }

  async url(path: string): Promise<URL> {
    assert(isNonNull(this._connector), ErrorMessages.NOT_CONNECTED)
    const connector = await this._connector.promise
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
      let broadcast = this._broadcasts.get(name)

      if (!broadcast) {
        broadcast = new Broadcast()
        this._broadcasts.set(name, broadcast)
      }

      return broadcast.observe() as T[N]
    }

    let fn = this._functionCache.get(name)

    if (!fn) {
      fn = async (data) => {
        assert(isNonNull(this._connector), ErrorMessages.NOT_CONNECTED)
        const connector = await this._connector.promise
        const response = await connector.invoke({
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

  private async _subscribeToEvents(): Promise<void> {
    for await (const event of this._events) {
      this._broadcasts.get(event.observable)?.next(event.data)
    }
  }

  private async _loadConnector(): Promise<Connector> {
    if (this._options.connector) {
      return this._options.connector
    }

    assert(isNonNull(this._context), ErrorMessages.NOT_CONNECTED)

    const platform = detectPlatform(this._context)

    if (platform === 'android') {
      const { default: AndroidConnector } = await import('./AndroidConnector')
      return new AndroidConnector({
        context: this._context,
        events: this._events,
      })
    }

    if (platform === 'ios') {
      const { default: iOSConnector } = await import('./iOSConnector')
      return new iOSConnector({
        context: this._context,
        events: this._events,
      })
    }

    throw new Error(ErrorMessages.UNKNOWN_PLATFORM)
  }
}
