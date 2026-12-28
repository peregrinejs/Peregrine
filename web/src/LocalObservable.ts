import type Observable from './Observable'
import type Observer from './Observer'
import type { RemoteObservable } from './StringClient'

import LocalSubscription from './LocalSubscription'

export default class LocalObservable implements Observable {
  private readonly createEvents: () => RemoteObservable<unknown>

  constructor(createEvents: () => RemoteObservable<unknown>) {
    this.createEvents = createEvents
  }

  subscribe(observer: Observer): LocalSubscription {
    const subscription = new LocalSubscription(this.createEvents, observer)
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    subscription.start()
    return subscription
  }
}
