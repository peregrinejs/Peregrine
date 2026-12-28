import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteObservableRequest from './RemoteObservableRequest'

type OutgoingMessage = RemoteFunctionRequest | RemoteObservableRequest

export default OutgoingMessage
