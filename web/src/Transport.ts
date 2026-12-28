import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'
import type RemoteObservableEvent from './RemoteObservableEvent'
import type RemoteObservableRequest from './RemoteObservableRequest'

export type OutgoingMessage = RemoteFunctionRequest | RemoteObservableRequest
export type IncomingMessage = RemoteFunctionResponse | RemoteObservableEvent

export default interface Transport {
  /**
   * Send a message to the remote interface.
   *
   * @param message - The message to send.
   */
  send(message: OutgoingMessage): void

  /**
   * Receive a message from the remote interface.
   *
   * @param message - The received message.
   */
  receive(message: IncomingMessage): void
}
