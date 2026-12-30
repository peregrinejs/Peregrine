import type RemoteFunction from './RemoteFunction'
import type RemoteObservable from './RemoteObservable'

type RemoteInterface<T = Record<string, unknown>> = {
  [K in keyof T]: RemoteFunction<any, any> | RemoteObservable<any>
}

export default RemoteInterface
