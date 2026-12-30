import type RemoteFunction from './RemoteFunction'
import type RemoteObservable from './RemoteObservable'

type RemoteMembers<T> = {
  [K in keyof T]: RemoteFunction<any, any> | RemoteObservable<any>
}

export default RemoteMembers
