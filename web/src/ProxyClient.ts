/* eslint-disable canonical/filename-match-exported */
import type DottedToNested from './lib/DottedToNested'
import type { RemoteInterface } from './StringClient'

import { ErrorMessages } from './Client'
import assert from './lib/assert'
import getPropertyNames from './lib/getPropertyNames'
import isNonNull from './lib/isNonNull'
import StringClient from './StringClient'

class ProxyClient<T extends RemoteInterface> extends StringClient<T> {
  /** @internal */
  readonly _proxyCache: Map<string, any> = new Map()
}

type Endpoint = ((...args: any[]) => any) | AsyncIterator<any>

const createProxy = (client: ProxyClient<any>, basePath?: string) => {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const target = basePath ? client.get(basePath) : client
  const targetProperties = getPropertyNames(target)

  const handler: ProxyHandler<ProxyClient<any>> = {
    apply: (_1, _2, args) => {
      assert(isNonNull(basePath), ErrorMessages.BAD_INVOCATION)
      // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return
      return client.invoke(basePath, ...args)
    },
    get: (_, property) => {
      if (typeof property === 'symbol' || targetProperties.has(property)) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return
        return target[property as keyof typeof target]
      }

      const endpointPath = basePath ? `${basePath}.${property}` : property

      if (property.endsWith('$')) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-return
        return client.get(endpointPath)
      }

      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      let proxy = client._proxyCache.get(endpointPath)

      if (!proxy) {
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        proxy = createProxy(client, endpointPath)
        client._proxyCache.set(endpointPath, proxy)
      }

      // eslint-disable-next-line @typescript-eslint/no-unsafe-return
      return proxy
    },
  }

  // eslint-disable-next-line @typescript-eslint/no-unsafe-return
  return new Proxy(target, handler)
}

// eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
const _ProxyClient: {
  new <T extends RemoteInterface>(
    ...args: ConstructorParameters<typeof ProxyClient>
  ): DottedToNested<T, Endpoint> & ProxyClient<T>
} = new Proxy(ProxyClient, {
  // eslint-disable-next-line @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return
  construct: (target, args) => createProxy(new target(...args)),
}) as any

export default _ProxyClient
