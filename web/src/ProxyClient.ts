/* eslint-disable canonical/filename-match-exported */
import type DottedToNested from './lib/DottedToNested'
import type RemoteInterface from './RemoteInterface'

import ErrorMessages from './ErrorMessages'
import assert from './lib/assert'
import getPropertyNames from './lib/getPropertyNames'
import isNonNull from './lib/isNonNull'
import StringClient from './StringClient'

class ProxyClient<T extends RemoteInterface> extends StringClient<T> {
  /** @internal */
  readonly _proxyCache: Map<string, any> = new Map()
}

type Endpoint = ((...args: any[]) => any) | AsyncIterator<any>

const createProxy = (
  client: ProxyClient<RemoteInterface>,
  basePath?: string,
) => {
  const target = basePath ? client.get(basePath) : client
  const targetProperties = getPropertyNames(target)

  const handler: ProxyHandler<typeof target> = {
    apply: (_1, _2, args): unknown => {
      assert(isNonNull(basePath), ErrorMessages.BAD_INVOCATION)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument
      return (client as ProxyClient<any>).invoke(basePath, ...args)
    },
    get: (_, property): unknown => {
      if (typeof property === 'symbol' || targetProperties.has(property)) {
        return target[property as keyof typeof target]
      }

      // `await`, `JSON.stringify()` and Vue (`__v_raw`) look for these.
      if (
        property === 'then' ||
        property === 'toJSON' ||
        property.startsWith('__')
      ) {
        return undefined
      }

      const endpointPath = basePath ? `${basePath}.${property}` : property

      if (property.endsWith('$')) {
        return client.get(endpointPath)
      }

      let proxy: unknown = client._proxyCache.get(endpointPath)

      if (!proxy) {
        proxy = createProxy(client, endpointPath)
        client._proxyCache.set(endpointPath, proxy)
      }

      return proxy
    },
  }

  return new Proxy(target, handler)
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
const _ProxyClient: {
  new <T extends RemoteInterface>(
    ...args: ConstructorParameters<typeof ProxyClient>
  ): DottedToNested<T, Endpoint> & ProxyClient<T>
} = new Proxy(ProxyClient, {
  construct: (target, args: ConstructorParameters<typeof ProxyClient>) =>
    createProxy(new target(...args)),
}) as any

export default _ProxyClient
