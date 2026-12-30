import type RemoteFunction from './RemoteFunction'
import type RemoteInterface from './RemoteInterface'

type RemoteFunctions<T extends RemoteInterface<T>> = {
  [K in keyof T]: T[K] extends RemoteFunction<any, any> ? T[K] : never
}

export default RemoteFunctions
