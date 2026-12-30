import type RemoteFunction from './RemoteFunction'
import type RemoteMembers from './RemoteMembers'

type RemoteFunctions<T extends RemoteMembers<T>> = {
  [K in keyof T]: T[K] extends RemoteFunction<any, any> ? T[K] : never
}

export default RemoteFunctions
