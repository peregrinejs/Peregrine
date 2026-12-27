export const ErrorMessages = {
  NOT_CONNECTED: 'Client is not connected.',
  MISSING_CONTEXT: '`connect()` requires a context, such as `window`.',
  BAD_ENDPOINT_NAME: 'Endpoint name is invalid.',
  BAD_INVOCATION: 'Bad remote function invocation.',
  BAD_RESPONSE: 'Received a malformed response.',
  UNKNOWN_PLATFORM: 'Unknown platform.',
}

export default interface Client {
  /**
   * Connect this client to the global JS context and native context.
   *
   * This method "activates" this Peregrine client by subscribing to native
   * plugin events which will propagate through observables.
   *
   * If the client is already connected or connecting, this keeps that connection.
   * To replace it, call `disconnect()` first.
   *
   * @param context - The window to connect to. Defaults to the global `window`.
   *
   * @returns - A promise that resolves when the client has connected.
   */
  connect(context?: Window): Promise<void>

  /**
   * Disconnect this client from the global JS context and native context.
   *
   * @returns - A promise that resolves when the client has disconnected.
   */
  disconnect(): Promise<void>

  /**
   * Get a URL to a file within the native context by its path.
   *
   * @param path - The path to the file.
   */
  url(path: string): Promise<URL>
}
