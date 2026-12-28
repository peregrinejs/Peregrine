import type iOSConnection from './iOSConnection'
import type Observer from './Observer'
import type Subscription from './Subscription'

import ClientError from './ClientError'
import generateId from './lib/generateId'

/**
 * One native subscription. It requests events until the observable ends.
 */
export default class iOSSubscription implements Subscription {
  private readonly connection: iOSConnection
  private readonly name: string
  private readonly observer: Observer
  private readonly controller = new AbortController()
  private id = generateId()
  private subscribed = false

  constructor(connection: iOSConnection, name: string, observer: Observer) {
    this.connection = connection
    this.name = name
    this.observer = observer
  }

  async start(): Promise<void> {
    const { signal } = this.controller

    try {
      for (;;) {
        const events = await this.request()

        if (signal.aborted) {
          return
        }

        if (!events) {
          this.observer.done()
          return
        }

        for (const data of events) {
          this.observer.next(data)
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        this.observer.error(error)
      }
    } finally {
      await this.endNativeSubscription()
    }
  }

  unsubscribe(): void {
    this.controller.abort()
  }

  /**
   * Wait for events. The response has all events that wait on the native side.
   *
   * @returns null after the last event.
   */
  private async request(): Promise<unknown[] | null> {
    const { signal } = this.controller
    const { href } = this.connection.getURL('subscribe', this.name, this.id)
    let response: Response
    let text = ''

    try {
      response = await this.connection.context.fetch(href, { signal })

      if (response.ok) {
        this.subscribed = true
        text = await response.text()
      }
    } catch (error) {
      if (!this.subscribed || signal.aborted) {
        throw error
      }

      await this.restart()
      return []
    }

    if (!response.ok) {
      throw ClientError.fromRemoteFunctionError(
        await this.connection.getErrorFromFetchResponse(response),
      )
    }

    return text ? (JSON.parse(text) as unknown[]) : null
  }

  /**
   * iOS breaks requests when the user leaves the page, and can restore the page
   * later. A request before that would fail.
   */
  private async restart(): Promise<void> {
    await new Promise((resolve) => {
      this.connection.context.addEventListener('pageshow', resolve, {
        once: true,
      })
    })
    // The broken response may have had events, so do not continue with this id.
    await this.endNativeSubscription()
    this.id = generateId()
  }

  private async endNativeSubscription(): Promise<void> {
    try {
      const { href } = this.connection.getURL('unsubscribe', this.id)
      await this.connection.context.fetch(href)
    } catch {
      // The native side ends the subscription of a page that is gone.
    }
  }
}
