import type Observer from './Observer'
import type Subscription from './Subscription'

/**
 * An observable on the native side.
 */
export default interface Observable {
  subscribe(observer: Observer): Subscription
}
