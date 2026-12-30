import type DottedToNested from './lib/DottedToNested'
import type RemoteInterface from './RemoteInterface'
import type RemoteMembers from './RemoteMembers'

import ErrorMessages from './ErrorMessages'
import assert from './lib/assert'
import getPropertyNames from './lib/getPropertyNames'
import isNonNull from './lib/isNonNull'
import StringClient from './StringClient'

class ProxyClient<T extends RemoteMembers<T>> extends StringClient<T> {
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
    apply: (_1, _2, [arg]: unknown[]): unknown => {
      assert(isNonNull(basePath), ErrorMessages.BAD_INVOCATION)
      return (client as ProxyClient<any>).invoke(basePath, arg)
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

export default new Proxy(ProxyClient, {
  construct: (target, args: ConstructorParameters<typeof ProxyClient>) =>
    createProxy(new target(...args)),
}) as {
  new <T extends RemoteMembers<T> = RemoteInterface>(
    ...args: ConstructorParameters<typeof ProxyClient>
  ): DottedToNested<T, Endpoint> & ProxyClient<T>
}
