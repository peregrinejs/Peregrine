import Deferred from './Deferred'

export default class AsyncIterableSubject<T> implements AsyncIterable<T> {
  private _values: T[] = []
  private _requests: Deferred<IteratorResult<T>>[] = []
  private _done = false
  private _error: { readonly value: unknown } | null = null

  get isDone(): boolean {
    return this._done
  }

  /**
   * Feed a value to the subject.
   *
   * Values are queued in order until the iterator consumes them.
   */
  next(value: T): void {
    if (this._done) {
      return
    }

    const request = this._requests.shift()

    if (request) {
      request.resolve({ value, done: false })
    } else {
      this._values.push(value)
    }
  }

  /**
   * Mark the subject as done, after which new values are ignored.
   *
   * Values that are already queued can still be consumed.
   */
  done(): void {
    this._done = true
    this._finishRequests()
  }

  /**
   * Like `done()`, but then the iterator throws the error.
   */
  error(error: unknown): void {
    if (this._done) {
      return
    }

    const request = this._requests.shift()

    if (request) {
      request.reject(error)
    } else {
      this._error = { value: error }
    }

    this.done()
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    let returned = false

    const finish = () => {
      if (!returned) {
        returned = true
        this._values = []
        this._finishRequests()
      }
    }

    return {
      next: async () => {
        if (returned) {
          return { value: undefined, done: true }
        }

        if (this._values.length > 0) {
          return { value: this._values.shift() as T, done: false }
        }

        if (this._error) {
          const { value } = this._error
          this._error = null
          throw value
        }

        if (this._done) {
          return { value: undefined, done: true }
        }

        const request = new Deferred<IteratorResult<T>>()
        this._requests.push(request)
        return request.promise
      },
      return: async (value?: unknown) => {
        finish()
        return { value: await value, done: true }
      },
      throw: async (e) => {
        finish()
        throw e
      },
    }
  }

  private _finishRequests(): void {
    const requests = this._requests
    this._requests = []

    for (const request of requests) {
      request.resolve({ value: undefined, done: true })
    }
  }
}
