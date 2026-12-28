import Broadcast from './Broadcast'

export default class AsyncIterableSubject<T> implements AsyncIterable<T> {
  private readonly _broadcast: Broadcast<T> = new Broadcast()
  private readonly _values: AsyncIterable<T> = this._broadcast.observe()

  get isDone(): boolean {
    return this._broadcast.isDone
  }

  /**
   * Feed a value to the subject.
   *
   * Values are queued in order until the iterator consumes them.
   */
  next(value: T): void {
    this._broadcast.next(value)
  }

  /**
   * Mark the subject as done, after which new values are ignored.
   *
   * Values that are already queued can still be consumed.
   */
  done(): void {
    this._broadcast.done()
  }

  /**
   * Like `done()`, but then the iterator throws the error.
   */
  error(error: unknown): void {
    this._broadcast.error(error)
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return this._values[Symbol.asyncIterator]()
  }
}
