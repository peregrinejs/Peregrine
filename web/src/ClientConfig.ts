export default interface ClientConfig {
  /**
   * The window to connect to. Defaults to the global `window`.
   */
  readonly context?: Window
}
