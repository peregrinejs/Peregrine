import v8 from 'node:v8'
import vm from 'node:vm'
import { expect, it } from 'vitest'

import wait from '../../lib/wait'
import AsyncIterableSubject from '../AsyncIterableSubject'

const iterate = <T>(iterable: AsyncIterable<T>) =>
  iterable[Symbol.asyncIterator]() as Required<AsyncIterator<T>>

const end = { value: undefined, done: true }

const collectGarbage = async () => {
  v8.setFlagsFromString('--expose-gc')
  await wait(0) // a WeakRef keeps its target alive until the current job ends
  const gc = vm.runInNewContext('gc') as () => void
  gc()
}

/**
 * Send a value that only the subject can keep in memory.
 */
const sendTracked = (subject: AsyncIterableSubject<any>): WeakRef<any> => {
  const value = {}
  subject.next(value)
  return new WeakRef(value)
}

it('should emit a single value and continue looping', async () => {
  expect.assertions(1)

  const subject = new AsyncIterableSubject<number>()
  const subscribe = async () => {
    for await (const value of subject) {
      expect(value).toBe(1)
    }
    expect(true).toBe(false) // won't reach because it should continue looping
  }

  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  subscribe()
  subject.next(1)
})

it('should queue values until they are consumed', async () => {
  const subject = new AsyncIterableSubject<number>()
  subject.next(1)
  subject.next(2)
  subject.done()
  subject.next(3)

  const values: number[] = []

  for await (const value of subject) {
    values.push(value)
  }

  expect(values).toEqual([1, 2])
})

it('should iterate and emit correct values', async () => {
  expect.assertions(3)

  const subject = new AsyncIterableSubject<number>()
  const subscribe = async () => {
    let counter = 1
    for await (const value of subject) {
      expect(value).toBe(counter)
      counter++
    }
    expect(true).toBe(false) // won't reach because it should continue looping
  }

  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  subscribe()

  for (const n of [1, 2, 3]) {
    await wait(5)
    subject.next(n)
  }
})

it('should iterate and finish when done() is called', async () => {
  expect.assertions(4)

  const subject = new AsyncIterableSubject<number>()
  const subscribe = async () => {
    let counter = 1
    for await (const value of subject) {
      expect(value).toBe(counter)
      counter++
    }
    expect(true).toBe(true)
  }

  // eslint-disable-next-line @typescript-eslint/no-floating-promises
  subscribe()

  for (const n of [1, 2, 3]) {
    await wait(1)
    subject.next(n)
  }

  await wait(5)
  subject.done()
})

it('should emit values fed synchronously to a waiting iterator', async () => {
  const subject = new AsyncIterableSubject<number>()
  const values: number[] = []
  const subscribe = async () => {
    for await (const value of subject) {
      values.push(value)
    }
  }

  const finished = subscribe()
  subject.next(1)
  subject.next(2)
  subject.next(3)
  subject.done()
  await finished

  expect(values).toEqual([1, 2, 3])
})

it('should accept a new iteration after the previous one stops', async () => {
  const subject = new AsyncIterableSubject<number>()
  subject.next(1)

  for await (const value of subject) {
    expect(value).toBe(1)
    break
  }

  const iterator = subject[Symbol.asyncIterator]()
  subject.next(2)
  expect(await iterator.next()).toEqual({ value: 2, done: false })
})

it('should answer simultaneous requests in order', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  const results = Promise.all([reader.next(), reader.next(), reader.next()])

  subject.next(1)
  subject.next(2)
  subject.done()

  expect(await results).toEqual([
    { value: 1, done: false },
    { value: 2, done: false },
    end,
  ])
  expect(await reader.next()).toEqual(end)
})

it('should discard queued values and finish all requests on return', async () => {
  const subject = new AsyncIterableSubject<number>()
  const queued = iterate(subject)
  subject.next(1)
  expect(await queued.return('value')).toEqual({ value: 'value', done: true })
  expect(await queued.next()).toEqual(end)

  const waiting = iterate(subject)
  const results = [waiting.next(), waiting.next()]
  await waiting.return()
  expect(await Promise.all(results)).toEqual([end, end])
})

it('should finish the reader when an error is thrown into it', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  subject.next(1)

  await expect(reader.throw(new Error('failure'))).rejects.toThrow('failure')
  expect(await reader.next()).toEqual(end)
})

it('should deliver empty values', async () => {
  const subject = new AsyncIterableSubject<unknown>()
  const reader = iterate(subject)

  for (const value of [undefined, null, 0, '', false]) {
    subject.next(value)
    expect(await reader.next()).toEqual({ value, done: false })
  }
})

it('should keep order when the reader sends values', async () => {
  const subject = new AsyncIterableSubject<number>()
  const values: number[] = []
  subject.next(1)

  for await (const value of subject) {
    values.push(value)

    if (value < 5) {
      subject.next(value + 1)
    } else {
      subject.done()
    }
  }

  expect(values).toEqual([1, 2, 3, 4, 5])
})

it('should fail the waiting request after an error, and finish the others', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  const requests = [reader.next(), reader.next(), reader.next()]
  const error = new Error('No')
  subject.next(1)
  subject.error(error)
  subject.next(2)

  expect(await Promise.allSettled(requests)).toEqual([
    { status: 'fulfilled', value: { value: 1, done: false } },
    { status: 'rejected', reason: error },
    { status: 'fulfilled', value: end },
  ])
  expect(await reader.next()).toEqual(end)
})

it('should fail once after the queued values', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  const error = new Error('No')
  subject.next(1)
  subject.error(error)

  expect(await reader.next()).toEqual({ value: 1, done: false })
  await expect(reader.next()).rejects.toBe(error)
  expect(await reader.next()).toEqual(end)
})

it('should free values that have been read or discarded', async () => {
  const subject = new AsyncIterableSubject<any>()
  const reader = iterate(subject)
  const read = sendTracked(subject)
  await reader.next()
  const discarded = sendTracked(subject)
  await reader.return()
  await collectGarbage()

  expect(read.deref()).toBeUndefined()
  expect(discarded.deref()).toBeUndefined()
  subject.done() // keeps the subject itself in memory until here
})

it('should finish a reader that starts after it is done', async () => {
  const subject = new AsyncIterableSubject<number>()
  subject.done()
  subject.done()
  subject.next(1)
  const reader = iterate(subject)

  expect(await reader.next()).toEqual(end)
  expect(await reader.next()).toEqual(end)
})

it('should answer from the queue first when there are more requests than values', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  subject.next(1)
  subject.next(2)
  const results = Promise.all([reader.next(), reader.next(), reader.next()])
  subject.next(3)
  subject.next(4)

  expect(await results).toEqual([
    { value: 1, done: false },
    { value: 2, done: false },
    { value: 3, done: false },
  ])
  expect(await reader.next()).toEqual({ value: 4, done: false })
})

it('should queue values that arrive while a loop is busy', async () => {
  const subject = new AsyncIterableSubject<number>()
  const values: number[] = []
  subject.next(1)

  for await (const value of subject) {
    if (value === 1) {
      subject.next(2)
      await wait(1)
      subject.next(3)
      subject.done()
      await wait(1)
    }

    values.push(value)
  }

  expect(values).toEqual([1, 2, 3])
})

it('should not wait for a value that is a promise', async () => {
  const subject = new AsyncIterableSubject<Promise<number>>()
  const reader = iterate(subject)
  const never = new Promise<number>(() => {})
  const waiting = reader.next()
  subject.next(never)
  subject.next(never)

  expect((await waiting).value).toBe(never) // eslint-disable-line unicorn/no-await-expression-member
  expect((await reader.next()).value).toBe(never) // eslint-disable-line unicorn/no-await-expression-member
})

it.each([
  ['undefined', undefined],
  ['null', null],
  ['an empty string', ''],
])('should throw an error that is %s', async (_, error) => {
  const queued = new AsyncIterableSubject<number>()
  queued.error(error)
  const waiting = new AsyncIterableSubject<number>()
  const request = iterate(waiting).next()
  waiting.error(error)

  await expect(iterate(queued).next()).rejects.toBe(error)
  await expect(request).rejects.toBe(error)
})

it('should keep only the first end', async () => {
  const failed = new AsyncIterableSubject<number>()
  const error = new Error('first')
  failed.error(error)
  failed.error(new Error('second'))
  failed.done()
  failed.next(1)
  const reader = iterate(failed)
  await expect(reader.next()).rejects.toBe(error)
  expect(await reader.next()).toEqual(end)

  const finished = new AsyncIterableSubject<number>()
  finished.done()
  finished.error(error)
  expect(await iterate(finished).next()).toEqual(end)
})

it('should end a loop with the error', async () => {
  const subject = new AsyncIterableSubject<number>()
  const values: number[] = []
  const error = new Error('No')

  const read = async () => {
    for await (const value of subject) {
      values.push(value)
    }
  }

  const reading = read()
  subject.next(1)
  subject.next(2)
  subject.error(error)

  await expect(reading).rejects.toBe(error)
  expect(values).toEqual([1, 2])
})

it('should not throw an error into a reader that has returned', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  const request = reader.next()
  await reader.return()
  subject.error(new Error('No'))

  expect(await request).toEqual(end)
  expect(await reader.next()).toEqual(end)
})

it('should finish all requests when an error is thrown into the reader', async () => {
  const subject = new AsyncIterableSubject<number>()
  const reader = iterate(subject)
  const results = [reader.next(), reader.next()]

  await expect(reader.throw(new Error('failure'))).rejects.toThrow('failure')
  expect(await Promise.all(results)).toEqual([end, end])

  const newReader = iterate(subject)
  subject.next(1)
  expect(await newReader.next()).toEqual({ value: 1, done: false })
})

it('should wait for the value passed to return', async () => {
  const reader = iterate(new AsyncIterableSubject<number>())

  expect(await reader.return(Promise.resolve('value'))).toEqual({
    value: 'value',
    done: true,
  })
  expect(await reader.return()).toEqual(end)
})

it('should not disturb a new reader when an old one returns again', async () => {
  const subject = new AsyncIterableSubject<number>()
  const oldReader = iterate(subject)
  await oldReader.return()

  const reader = iterate(subject)
  const request = reader.next()
  subject.next(1)
  subject.next(2)
  await oldReader.return()
  await expect(oldReader.throw(new Error('failure'))).rejects.toThrow('failure')

  expect(await request).toEqual({ value: 1, done: false })
  expect(await reader.next()).toEqual({ value: 2, done: false })
})
