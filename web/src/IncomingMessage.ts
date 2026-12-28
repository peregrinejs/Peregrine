import type RemoteFunctionResponse from './RemoteFunctionResponse'
import type RemoteObservableEvent from './RemoteObservableEvent'

type IncomingMessage = RemoteFunctionResponse | RemoteObservableEvent

export default IncomingMessage
