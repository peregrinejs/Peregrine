export default interface Subscription {
  /**
   * End the subscription. Its observer gets nothing after that.
   */
  unsubscribe(): void
}
