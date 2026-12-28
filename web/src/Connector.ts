import type { Observer } from './ObservableReader'
import type RemoteFunctionRequest from './RemoteFunctionRequest'
import type RemoteFunctionResponse from './RemoteFunctionResponse'

export default interface Connector {
  connect(): Promise<void>
  disconnect(): Promise<void>
  invoke(request: RemoteFunctionRequest): Promise<RemoteFunctionResponse>

  /**
   * Subscribe to a remote observable.
   *
   * @returns A function that unsubscribes. The observer gets nothing after that.
   */
  observe(name: string, observer: Observer): () => void

  url(path: string): Promise<URL>
}
