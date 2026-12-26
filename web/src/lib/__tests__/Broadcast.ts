import Broadcast from '../Broadcast'

const iterate = <T>(iterable: AsyncIterable<T>) =>
  iterable[Symbol.asyncIterator]() as Required<AsyncIterator<T>>

const end = { value: undefined, done: true }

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
