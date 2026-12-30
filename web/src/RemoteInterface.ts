import type RemoteFunction from './RemoteFunction'
import type RemoteObservable from './RemoteObservable'

type RemoteInterface = Record<
  string,
  RemoteFunction<any, any> | RemoteObservable<any>
>

export default RemoteInterface
