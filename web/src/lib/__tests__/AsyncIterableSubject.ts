import { expect, it } from 'vitest'

import wait from '../../lib/wait'
import AsyncIterableSubject from '../AsyncIterableSubject'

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
