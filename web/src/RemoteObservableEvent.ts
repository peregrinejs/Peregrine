import type { RemoteFunctionError } from './RemoteFunctionResponse'

type RemoteObservableEvent =
  | {
      readonly type: 'event'
      readonly id: string
      readonly status: 'next'
      readonly data: unknown
    }
  | {
      readonly type: 'event'
      readonly id: string
      readonly status: 'done'
    }
  | {
      readonly type: 'event'
      readonly id: string
      readonly status: 'error'
      readonly error: RemoteFunctionError
    }

export default RemoteObservableEvent
