import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'
import type RemoteObservableEvent from './RemoteObservableEvent'
import type RemoteObservableRequest from './RemoteObservableRequest'

export type SendableData = RemoteFunctionRequest | RemoteObservableRequest
export type ReceivableData = RemoteFunctionResponse | RemoteObservableEvent

export default interface Connection {
  /**
   * Send data to the remote interface.
   *
   * @param data - The data to send.
   */
  send(data: SendableData): void
}
