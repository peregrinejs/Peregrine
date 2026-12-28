import v8 from 'node:v8'
import vm from 'node:vm'
import { expect, it } from 'vitest'

import Broadcast from '../Broadcast'
import wait from '../wait'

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
 * Send a value that only the broadcast and its readers can keep in memory.
 */
const sendTracked = (broadcast: Broadcast<any>): WeakRef<any> => {
  const value = {}
  broadcast.next(value)
  return new WeakRef(value)
}

it('should answer simultaneous requests in order', async () => {
  const broadcast = new Broadcast<number>()
  const reader = iterate(broadcast.observe())
  const results = Promise.all([reader.next(), reader.next(), reader.next()])

  broadcast.next(1)
  broadcast.next(2)
  broadcast.done()

  expect(await results).toEqual([
    { value: 1, done: false },
    { value: 2, done: false },
    end,
  ])
})

it('should finish only the reader that returns', async () => {
  const broadcast = new Broadcast<number>()
  const reader1 = iterate(broadcast.observe())
  const reader2 = iterate(broadcast.observe())
  const result1 = reader1.next()
  const result2 = reader2.next()

  expect(await reader1.return('value')).toEqual({ value: 'value', done: true })
  expect(await result1).toEqual(end)

  broadcast.next(1)

  expect(await reader1.next()).toEqual(end)
  expect(await result2).toEqual({ value: 1, done: false })
})

it('should finish the reader when an error is thrown into it', async () => {
  const broadcast = new Broadcast<number>()
  const reader = iterate(broadcast.observe())
  broadcast.next(1)

  await expect(reader.throw(new Error('failure'))).rejects.toThrow('failure')
  expect(await reader.next()).toEqual(end)
})

it('should start later iterations with the next value', async () => {
  const broadcast = new Broadcast<number>()
  const iterable = broadcast.observe()
  broadcast.next(1)
  const reader1 = iterate(iterable)
  const reader2 = iterate(iterable)
  broadcast.next(2)

  expect(await reader1.next()).toEqual({ value: 1, done: false })
  expect(await reader1.next()).toEqual({ value: 2, done: false })
  expect(await reader2.next()).toEqual({ value: 2, done: false })
})

it('should finish readers that start after it is done', async () => {
  const broadcast = new Broadcast<number>()
  broadcast.done()
  expect(await iterate(broadcast.observe()).next()).toEqual(end)
})

it('should let readers consume at their own pace', async () => {
  const broadcast = new Broadcast<number>()
  const fast = iterate(broadcast.observe())
  const slow = iterate(broadcast.observe())

  for (const n of [1, 2, 3]) {
    broadcast.next(n)
    expect(await fast.next()).toEqual({ value: n, done: false })
  }

  for (const n of [1, 2, 3]) {
    expect(await slow.next()).toEqual({ value: n, done: false })
  }
})

it('should only include values sent after access', async () => {
  const broadcast = new Broadcast<number>()
  broadcast.next(1)
  const reader = iterate(broadcast.observe())
  broadcast.next(2)
  expect(await reader.next()).toEqual({ value: 2, done: false })
})

it('should deliver empty values', async () => {
  const broadcast = new Broadcast<unknown>()
  const reader = iterate(broadcast.observe())

  for (const value of [undefined, null, 0, '', false]) {
    broadcast.next(value)
    expect(await reader.next()).toEqual({ value, done: false })
  }
})

it('should deliver queued values before finishing and ignore later ones', async () => {
  const broadcast = new Broadcast<number>()
  const reader = iterate(broadcast.observe())
  broadcast.next(1)
  broadcast.next(2)
  broadcast.done()
  broadcast.next(3)

  expect(await reader.next()).toEqual({ value: 1, done: false })
  expect(await reader.next()).toEqual({ value: 2, done: false })
  expect(await reader.next()).toEqual(end)
  expect(await reader.next()).toEqual(end)
})

it('should finish every waiting reader when done', async () => {
  const broadcast = new Broadcast<number>()
  const results = [1, 2, 3].map(() => iterate(broadcast.observe()).next())
  broadcast.done()
  expect(await Promise.all(results)).toEqual([end, end, end])
})

it('should discard queued values and finish all requests on return', async () => {
  const broadcast = new Broadcast<number>()
  const queued = iterate(broadcast.observe())
  broadcast.next(1)
  await queued.return()
  expect(await queued.next()).toEqual(end)

  const waiting = iterate(broadcast.observe())
  const results = [waiting.next(), waiting.next()]
  await waiting.return()
  expect(await Promise.all(results)).toEqual([end, end])
})

it('should stop a loop on break and resume with new values', async () => {
  const broadcast = new Broadcast<number>()
  const iterable = broadcast.observe()
  broadcast.next(1)
  broadcast.next(2)

  for await (const value of iterable) {
    expect(value).toBe(1)
    break
  }

  const reader = iterate(iterable)
  broadcast.next(3)
  expect(await reader.next()).toEqual({ value: 3, done: false })
})

it('should keep order when a reader sends values', async () => {
  const broadcast = new Broadcast<number>()
  const values: number[][] = [[], []]

  const read = async (seen: number[]) => {
    for await (const value of broadcast.observe()) {
      seen.push(value)

      if (seen === values[0] && value < 5) {
        broadcast.next(value + 1)
      } else if (value === 5) {
        broadcast.done()
      }
    }
  }

  const readers = values.map(read)
  broadcast.next(1)
  await Promise.all(readers)

  expect(values).toEqual([
    [1, 2, 3, 4, 5],
    [1, 2, 3, 4, 5],
  ])
})

it('should keep values in memory for an iterable that is not read yet', async () => {
  const broadcast = new Broadcast<any>()
  const iterable = broadcast.observe()
  const ref = sendTracked(broadcast)
  await collectGarbage()

  expect(ref.deref()).toBeDefined()
  // eslint-disable-next-line unicorn/no-await-expression-member
  expect((await iterate(iterable).next()).value).toBe(ref.deref())
})

it('should free values when an iterable is dropped without being read', async () => {
  const broadcast = new Broadcast<any>()
  broadcast.observe()
  const ref = sendTracked(broadcast)
  await collectGarbage()

  expect(ref.deref()).toBeUndefined()
  broadcast.done() // keeps the broadcast itself in memory until here
})

it('should free values that have been read', async () => {
  const broadcast = new Broadcast<any>()
  const iterable = broadcast.observe()
  const reader = iterate(iterable)
  const ref = sendTracked(broadcast)
  await reader.next()
  await collectGarbage()

  expect(ref.deref()).toBeUndefined()
  broadcast.next(1)
  expect(await reader.next()).toEqual({ value: 1, done: false })
  expect(iterable).toBeDefined()
})

it('should free queued values when a reader returns', async () => {
  const broadcast = new Broadcast<any>()
  const iterable = broadcast.observe()
  const reader = iterate(iterable)
  const ref = sendTracked(broadcast)
  await reader.return()
  await collectGarbage()

  expect(ref.deref()).toBeUndefined()
  broadcast.done()
  expect(await reader.next()).toEqual(end)
  expect(iterable).toBeDefined()
})

it('should fail the next request of each reader after an error', async () => {
  const broadcast = new Broadcast<number>()
  const waiting = iterate(broadcast.observe())
  const late = iterate(broadcast.observe())
  const requests = [waiting.next(), waiting.next(), waiting.next()]
  const error = new Error('No')
  broadcast.next(1)
  broadcast.error(error)
  broadcast.next(2)

  expect(await Promise.allSettled(requests)).toEqual([
    { status: 'fulfilled', value: { value: 1, done: false } },
    { status: 'rejected', reason: error },
    { status: 'fulfilled', value: end },
  ])
  expect(await late.next()).toEqual({ value: 1, done: false })
  await expect(late.next()).rejects.toBe(error)
  expect(await late.next()).toEqual(end)
})
