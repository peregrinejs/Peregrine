import type IncomingMessage from './IncomingMessage'
import type OutgoingMessage from './OutgoingMessage'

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
