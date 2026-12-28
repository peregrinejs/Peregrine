import type RemoteError from './RemoteError'

type RemoteObservableEvent = {
  readonly type: 'event'
  readonly id: string
} & (
  | { readonly status: 'next'; readonly data: unknown }
  | { readonly status: 'done' }
  | { readonly status: 'error'; readonly error: RemoteError }
)

export default RemoteObservableEvent
