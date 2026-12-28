import type Data from './Data'
import type RemoteError from './RemoteError'

type RemoteFunctionResponse = {
  readonly type: 'response'
  readonly id: string
} & (
  | { readonly status: 'success'; readonly data: Data }
  | { readonly status: 'error'; readonly error: RemoteError }
)

export default RemoteFunctionResponse
