import Deferred from './Deferred'

/**
 * A position in a chain of values.
 *
 * The last link is always empty: its value and the next link are filled in when
 * the next value arrives.
 */
interface Link<T> {
  value?: T
  next: Link<T> | null
}

/**
 * Sends values to any number of independent readers.
 *
 * Values are kept in a chain that only links forward. The broadcast holds the
 * end of the chain and each reader holds its own position, so a value is freed
 * once every reader has moved past it or has itself been garbage collected.
 */
export default class Broadcast<T> {
  private readonly _waiting: Set<() => void> = new Set()
  private _tail: Link<T> = { next: null }
  private _done = false

  next(value: T): void {
    if (this._done) {
      return
    }

    const link: Link<T> = { next: null }
    this._tail.value = value
    this._tail.next = link
    this._tail = link
    this._wake()
  }

  /**
   * Finish readers once they have read the values sent so far.
   */
  done(): void {
    this._done = true
    this._wake()
  }

  /**
   * Get an iterable of the values sent from now on.
   *
   * The first iteration includes the values sent before it started. Any other
   * iteration begins with the next value sent after it started.
   */
  observe(): AsyncIterable<T> {
    let start: Link<T> | null = this._tail

    return {
      [Symbol.asyncIterator]: () => {
        const link = start ?? this._tail
        start = null
        return this._read(link)
      },
    }
  }

  private _read(position: Link<T> | null): AsyncIterator<T> {
    let requests: Deferred<IteratorResult<T>>[] = []

    const finish = () => {
      const unanswered = requests
      position = null
      requests = []
      this._waiting.delete(answer)

      for (const request of unanswered) {
        request.resolve({ value: undefined, done: true })
      }
    }

    const answer = () => {
      while (requests.length > 0 && position?.next) {
        const value = position.value as T
        position = position.next
        requests.shift()?.resolve({ value, done: false })
      }

      if (!position || (this._done && !position.next)) {
        finish()
      } else if (requests.length > 0) {
        this._waiting.add(answer)
      }
    }

    return {
      next: () => {
        const request = new Deferred<IteratorResult<T>>()
        requests.push(request)
        answer()
        return request.promise
      },
      return: async (value) => {
        finish()
        // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
        return { value: await value, done: true }
      },
      throw: async (e) => {
        finish()
        throw e
      },
    }
  }

  private _wake(): void {
    const waiting = [...this._waiting]
    this._waiting.clear()

    for (const answer of waiting) {
      answer()
    }
  }
}
