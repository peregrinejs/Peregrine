import type AsyncIterableSubject from './lib/AsyncIterableSubject'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'

export default interface Connector {
  connect(): Promise<void>
  disconnect(): Promise<void>
  invoke(request: RemoteFunctionRequest): Promise<RemoteFunctionResponse>

  /**
   * Subscribe to a remote observable.
   *
   * @param name - The name of the remote observable.
   * @param events - Receives the data of the events.
   * @returns The ID for `unsubscribe()`.
   */
  subscribe(name: string, events: AsyncIterableSubject<unknown>): string
  unsubscribe(id: string): void

  url(path: string): Promise<URL>
}
