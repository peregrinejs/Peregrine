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
   * @param id - The ID for `unsubscribe()`.
   * @param name - The name of the remote observable.
   * @param events - Receives the data of the events.
   */
  subscribe(
    id: string,
    name: string,
    events: AsyncIterableSubject<unknown>,
  ): void
  unsubscribe(id: string): void

  url(path: string): Promise<URL>
}
