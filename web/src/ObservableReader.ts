import type Connector from './Connector'

import Deferred from './lib/Deferred'

export interface Observer {
  readonly next: (data: unknown) => void
  readonly done: () => void
  readonly error: (error: unknown) => void
}

type Result = Promise<IteratorResult<unknown>>

/**
 * One reader of an observable, with its own native subscription.
 *
 * Events are queued until they are read.
 */
export default class ObservableReader implements AsyncIterator<unknown> {
  private readonly _name: string
  private readonly _onEnd: () => void
  private _results: (() => Result)[] = []
  private _requests: Deferred<IteratorResult<unknown>>[] = []
  private _ended = false
  private _unsubscribe: (() => void) | null = null

  constructor(name: string, onEnd: () => void) {
    this._name = name
    this._onEnd = onEnd
  }

  subscribe(connector: Connector): void {
    this._unsubscribe = connector.observe(this._name, {
      next: (value) => {
        this._add(async () => ({ value, done: false }))
      },
      done: () => {
        this._end()
      },
      error: (error) => {
        this._add(async () => {
          throw error
        })
        this._end()
      },
    })
  }

  unsubscribe(): void {
    this._unsubscribe?.()
    this._unsubscribe = null
  }

  async next(): Result {
    const result = this._results.shift()

    if (result) {
      return result()
    }

    if (this._ended) {
      return { value: undefined, done: true }
    }

    const request = new Deferred<IteratorResult<unknown>>()
    this._requests.push(request)
    return request.promise
  }

  async return(): Result {
    this._results = []
    this._end()
    return { value: undefined, done: true }
  }

  private _add(result: () => Result): void {
    const request = this._requests.shift()

    if (request) {
      request.resolve(result())
    } else {
      this._results.push(result)
    }
  }

  private _end(): void {
    this._ended = true
    this.unsubscribe()
    this._onEnd()

    for (const request of this._requests) {
      request.resolve({ value: undefined, done: true })
    }

    this._requests = []
  }
}
