import type { RemoteFunctionError } from './RemoteFunctionResponse'

type RemoteObservableEvent =
  | { readonly id: string; readonly status: 'next'; readonly data: unknown }
  | { readonly id: string; readonly status: 'done' }
  | {
      readonly id: string
      readonly status: 'error'
      readonly error: RemoteFunctionError
    }

export default RemoteObservableEvent
