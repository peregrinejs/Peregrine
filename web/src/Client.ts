export const ErrorMessages = {
  MISSING_CONTEXT: 'Cannot connect without a `window`.',
  BAD_ENDPOINT_NAME: 'Endpoint name is invalid.',
  BAD_INVOCATION: 'Bad remote function invocation.',
  BAD_RESPONSE: 'Received a malformed response.',
  UNKNOWN_PLATFORM: 'Unknown platform.',
}

export type RemoteFunction<I, O> = (arg: I) => Promise<O>
export type RemoteObservable<T> = AsyncIterable<T>
export type RemoteInterface = Record<
  string,
  RemoteFunction<any, any> | RemoteObservable<any>
>

export type RemoteFunctions<T extends RemoteInterface> = {
  [K in keyof T]: T[K] extends RemoteFunction<any, any> ? T[K] : never
}

export interface ClientConfig {
  /**
   * The window to connect to. Defaults to the global `window`.
   */
  readonly context?: Window
}

export default interface Client<T extends RemoteInterface> {
  /**
   * Get a remote interface endpoint by name.
   *
   * This will return a handle to either a remote function or remote
   * observable.
   *
   * @param name - The name of the remote function or observable.
   */
  get<N extends keyof T>(name: N): T[N]

  /**
   * Invoke a remote function by name.
   *
   * @param name - The name of the remote function.
   * @param arg - The argument of the remote function, if any.
   */
  invoke<N extends keyof RemoteFunctions<T>>(
    name: N,
    arg?: Parameters<RemoteFunctions<T>[N]>[0],
  ): ReturnType<RemoteFunctions<T>[N]>

  /**
   * Get a URL to a file within the native context by its path.
   *
   * @param path - The path to the file.
   */
  url(path: string): Promise<URL>
}
