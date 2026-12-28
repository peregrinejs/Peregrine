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

  /**
   * The window to connect to. Defaults to the global `window`.
   */
  readonly context?: Window
}

export default class StringClient<T extends RemoteInterface> implements Client {
  private readonly _options: StringClientConfig

  private readonly _functionCache: Map<
    string,
    RemoteFunction<unknown, unknown>
  > = new Map()

  private _connectorPromise: Promise<Connector> | null = null

  constructor(config: StringClientConfig = {}) {
    this._options = config
  }

  async url(path: string): Promise<URL> {
    const connector = await this._connect()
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
        const connector = await this._connect()
        const response = await connector.invoke({
          type: 'invoke',
          id: generateId(),
          function: name,
          data: data as Data, // FIXME: `data` should be validated
        })

        if (response.status === 'error') {
          throw ClientError.fromRemoteError(response.error)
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
    let reading = true
    let unsubscribe = () => {
      reading = false
    }

    const subscribe = async () => {
      try {
        const connector = await this._connect()

        if (reading) {
          const id = connector.subscribe(name, events)
          unsubscribe = () => {
            connector.unsubscribe(id)
          }
        }
      } catch (error) {
        events.error(error)
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    subscribe()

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

  /**
   * Connect on the first use. Uses that overlap share one attempt, and the
   * next use after a failed attempt tries again.
   */
  private _connect(): Promise<Connector> {
    this._connectorPromise ??= this._createConnector()
    return this._connectorPromise
  }

  private async _createConnector(): Promise<Connector> {
    try {
      const connector = await this._loadConnector()
      await connector.connect()
      return connector
    } catch (error) {
      this._connectorPromise = null
      throw error
    }
  }

  private async _loadConnector(): Promise<Connector> {
    if (this._options.connector) {
      return this._options.connector
    }

    const context = this._options.context ?? globalThis.window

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
