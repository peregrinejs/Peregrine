import type Client from './Client'
import type ClientConfig from './ClientConfig'
import type Connector from './Connector'
import type Data from './Data'
import type RemoteFunction from './RemoteFunction'
import type RemoteFunctions from './RemoteFunctions'
import type RemoteInterface from './RemoteInterface'
import type RemoteMembers from './RemoteMembers'
import type RemoteObservable from './RemoteObservable'

import ClientError from './ClientError'
import ErrorMessages from './ErrorMessages'
import assert from './lib/assert'
import AsyncIterableSubject from './lib/AsyncIterableSubject'
import generateId from './lib/generateId'
import isNonNull from './lib/isNonNull'
import { detectPlatform } from './lib/Platform'

export interface StringClientConfig extends ClientConfig {
  /** @internal */
  readonly connector?: Connector
}

export default class StringClient<
  T extends RemoteMembers<T> = RemoteInterface,
> implements Client<T> {
  private readonly _config: StringClientConfig

  private readonly _functionCache: Map<
    string,
    RemoteFunction<unknown, unknown>
  > = new Map()

  private _connector: Connector | Promise<Connector> | null = null

  constructor(config: StringClientConfig = {}) {
    this._config = config
  }

  async url(path: string): Promise<URL> {
    const connector = await this._getConnector()
    return connector.url(path.replace(/^\/+/, ''))
  }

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
        const connector = await this._getConnector()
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
        const connector = await this._getConnector()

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

    void subscribe()

    return {
      next: () => iterator.next(),
      return: async () => {
        unsubscribe()
        await iterator.return?.()
        return { value: undefined, done: true }
      },
    }
  }

  private async _getConnector(): Promise<Connector> {
    this._connector ??= this._config.connector ?? this._loadPlatformConnector()

    return this._connector
  }

  private async _loadPlatformConnector(): Promise<Connector> {
    const context = this._config.context ?? globalThis.window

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
