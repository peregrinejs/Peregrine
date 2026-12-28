import type AndroidConnection from './AndroidConnection'
import type Observable from './Observable'
import type Observer from './Observer'

import AndroidSubscription from './AndroidSubscription'

export default class AndroidObservable implements Observable {
  private readonly connection: AndroidConnection
  private readonly name: string

  constructor(connection: AndroidConnection, name: string) {
    this.connection = connection
    this.name = name
  }

  subscribe(observer: Observer): AndroidSubscription {
    const subscription = new AndroidSubscription(
      this.connection,
      this.name,
      observer,
    )
    subscription.start()
    return subscription
  }
}
