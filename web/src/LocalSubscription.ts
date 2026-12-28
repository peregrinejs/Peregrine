import type Observer from './Observer'
import type { RemoteObservable } from './StringClient'
import type Subscription from './Subscription'

export default class LocalSubscription implements Subscription {
  private readonly createEvents: () => RemoteObservable<unknown>
  private readonly observer: Observer
  private subscribed = true

  constructor(
    createEvents: () => RemoteObservable<unknown>,
    observer: Observer,
  ) {
    this.createEvents = createEvents
    this.observer = observer
  }

  async start(): Promise<void> {
    try {
      for await (const data of this.createEvents()) {
        if (!this.subscribed) {
          return
        }

        this.observer.next(data)
      }

      if (this.subscribed) {
        this.observer.done()
      }
    } catch (error) {
      if (this.subscribed) {
        this.observer.error(error)
      }
    }
  }

  unsubscribe(): void {
    this.subscribed = false
  }
}
