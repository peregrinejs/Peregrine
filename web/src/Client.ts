export const ErrorMessages = {
  NOT_CONNECTED: 'Client is not connected.',
  MISSING_CONTEXT: 'Cannot connect without a `window`.',
  BAD_ENDPOINT_NAME: 'Endpoint name is invalid.',
  BAD_INVOCATION: 'Bad remote function invocation.',
  BAD_RESPONSE: 'Received a malformed response.',
  UNKNOWN_PLATFORM: 'Unknown platform.',
}

export interface ClientConfig {
  /**
   * The window to connect to. Defaults to the global `window`.
   */
  readonly context?: Window
}

export default interface Client {
  /**
   * Get a URL to a file within the native context by its path.
   *
   * @param path - The path to the file.
   */
  url(path: string): Promise<URL>
}
