import type iOSConnection from './iOSConnection'
import type Observable from './Observable'
import type Observer from './Observer'

import iOSSubscription from './iOSSubscription'

export default class iOSObservable implements Observable {
  private readonly connection: iOSConnection
  private readonly name: string

  constructor(connection: iOSConnection, name: string) {
    this.connection = connection
    this.name = name
  }

  subscribe(observer: Observer): iOSSubscription {
    const subscription = new iOSSubscription(
      this.connection,
      this.name,
      observer,
    )
    // eslint-disable-next-line @typescript-eslint/no-floating-promises
    subscription.start()
    return subscription
  }
}
