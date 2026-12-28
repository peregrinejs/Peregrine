import type AndroidConnection from './AndroidConnection'
import type { AndroidMessage } from './AndroidConnection'
import type Observer from './Observer'
import type Subscription from './Subscription'

import ClientError from './ClientError'
import generateId from './lib/generateId'

export default class AndroidSubscription implements Subscription {
  private readonly connection: AndroidConnection
  private readonly name: string
  private readonly observer: Observer
  private readonly id = generateId()

  constructor(connection: AndroidConnection, name: string, observer: Observer) {
    this.connection = connection
    this.name = name
    this.observer = observer
  }

  start(): void {
    this.connection.subscriptions.set(this.id, this)
    this.connection.post({ id: this.id, subscribe: this.name })
  }

  unsubscribe(): void {
    this.connection.subscriptions.delete(this.id)
    this.connection.post({ id: this.id, unsubscribe: true })
  }

  receive(message: AndroidMessage): void {
    switch (message.status) {
      case 'next': {
        this.observer.next(message.data)
        break
      }
      case 'done': {
        this.observer.done()
        break
      }
      case 'error': {
        this.observer.error(ClientError.fromRemoteFunctionError(message.error))
        break
      }
      case 'success':
    }
  }
}
