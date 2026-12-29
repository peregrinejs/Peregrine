import { from } from 'rxjs'
import { expect, expectTypeOf, it, vi } from 'vitest'

import Deferred from '../lib/Deferred'
import wait from '../lib/wait'
import LocalConnector from '../LocalConnector'
import ProxyClient from '../ProxyClient'

type ConnectorInterface = {
  'fn1': () => Promise<string>
  'fn2': (data: string) => Promise<string>
  'evt1$': () => AsyncGenerator<number>
  'nested.fn': (data: string) => Promise<string>
  'nested.evt$': () => AsyncGenerator<number>
}

const createClient = (interfaceOverrides: Partial<ConnectorInterface> = {}) => {
  const connector = new LocalConnector<ConnectorInterface>({
    interface: {
      'fn1': async () => '',
      'fn2': async (data) => data,
      'evt1$': async function* () {
        // do nothing
      },
      'nested.fn': async (data) => data,
      'nested.evt$': async function* () {
        // do nothing
      },
      ...interfaceOverrides,
    },
  })

  return new ProxyClient<{
    [
      K in keyof ConnectorInterface
    ]: ConnectorInterface[K] extends () => AsyncGenerator<
      infer T,
      infer TReturn,
      infer TNext
    >
      ? AsyncGenerator<T, TReturn, TNext>
      : ConnectorInterface[K]
  }>({ connector })
}

it('should allow instantiation with new', async () => {
  const client = createClient()
  expect(client).toBeInstanceOf(ProxyClient)
})

it('should have the types of nested names', () => {
  const client = new ProxyClient<{
    'greet': (name: string) => Promise<string>
    'device.battery$': AsyncIterable<number>
    'device.info.model': () => Promise<string>
    'device.info.rename': (name: string) => Promise<boolean>
  }>()

  expectTypeOf(client.greet).toEqualTypeOf<(name: string) => Promise<string>>()
  expectTypeOf(client.device.battery$).toExtend<AsyncIterable<number>>()
  expectTypeOf(client.device.battery$).not.toBeAny()
  expectTypeOf(client.device.info.model).toEqualTypeOf<() => Promise<string>>()
  expectTypeOf(client.device.info.rename).toEqualTypeOf<
    (name: string) => Promise<boolean>
  >()
  expectTypeOf(client.device).not.toHaveProperty('other')
})

it('should not allow instantiation without new', async () => {
  expect(ProxyClient).toThrow(`cannot be invoked without 'new'`)
})

it('should instantiate different instances', async () => {
  const client1 = createClient()
  const client2 = createClient()
  expect(client1).not.toBe(client2)
})

it('should have super methods', async () => {
  const client = createClient()
  expect(client.get).toBeDefined()
  expect(client.invoke).toBeDefined()
  expect(client.url).toBeDefined()
})

it('should proxy unknown properties to functions', async () => {
  const client = createClient()
  expect(client.fn1).toBeDefined()
  expect(typeof client.fn1).toBe('function')
})

it('should proxy unknown properties ending in a $ to observables', async () => {
  const client = createClient()
  expect(client.evt1$).toBeDefined()
  expect(typeof client.evt1$).toBe('object')
})

it('should provide same reference for functions', async () => {
  const client = createClient()
  expect(client.fn1 === client.fn1).toBe(true)
})

it('should provide same reference for nested functions', async () => {
  const client = createClient()
  expect(client.nested.fn === client.nested.fn).toBe(true)
})

it('should provide different reference for observables', async () => {
  const client = createClient()
  expect(client.evt1$ === client.evt1$).toBe(false)
})

it('should provide different reference for nested observables', async () => {
  const client = createClient()
  expect(client.nested.evt$ === client.nested.evt$).toBe(false)
})

it('should proxy functions named connect and disconnect', async () => {
  const interface_ = {
    connect: async (data: string) => `connect ${data}`,
    disconnect: async (data: string) => `disconnect ${data}`,
  }
  const connector = new LocalConnector({ interface: interface_ })
  const client = new ProxyClient<typeof interface_>({ connector })

  expect(await client.connect('a')).toBe('connect a')
  expect(await client.disconnect('b')).toBe('disconnect b')
})

it('should resolve to itself when awaited', async () => {
  const client = createClient()
  const { nested } = client

  expect((await Promise.resolve(client)) === client).toBe(true)
  expect((await Promise.resolve(nested)) === nested).toBe(true)
})

it('should reach functions with names used by JavaScript and frameworks only by name', async () => {
  const names = [
    'then',
    'toJSON',
    '__v_raw',
    'nested.then',
    'nested.toJSON',
    'nested.__v_raw',
  ] as const
  type Interface = Record<
    (typeof names)[number],
    (data: string) => Promise<string>
  >
  const connector = new LocalConnector({
    interface: Object.fromEntries(
      names.map((name) => [name, async (data: string) => `${name} ${data}`]),
    ),
  })
  const client = new ProxyClient<Interface>({ connector })

  expect(client.then).toBeUndefined()
  expect(client.toJSON).toBeUndefined()
  expect(client.__v_raw).toBeUndefined()
  expect(client.nested.then).toBeUndefined()
  expect(client.nested.toJSON).toBeUndefined()
  expect(client.nested.__v_raw).toBeUndefined()

  expect(await client.invoke('then', 'a')).toBe('then a')
  expect(await client.get('toJSON')('b')).toBe('toJSON b')
  expect(await client.invoke('nested.then', 'c')).toBe('nested.then c')
  expect(await client.get('nested.toJSON')('d')).toBe('nested.toJSON d')
  expect(await client.invoke('__v_raw', 'e')).toBe('__v_raw e')
})

it('should proxy function calls to the connector', async () => {
  const spy = vi.fn().mockReturnValue('pong')
  const client = createClient({ fn2: spy })
  const result = await client.fn2('ping')
  expect(spy).toHaveBeenCalledWith('ping')
  expect(result).toBe('pong')
})

it('should proxy nested function calls to the connector', async () => {
  const spy = vi.fn().mockReturnValue('pong')
  const client = createClient({ 'nested.fn': spy })
  const result = await client.nested.fn('ping')
  expect(spy).toHaveBeenCalledWith('ping')
  expect(result).toBe('pong')
})

it('should proxy observables to the connector', async () => {
  const finished = new Deferred<void>()
  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
    },
  })

  const subscribe = async () => {
    for await (const event of client.evt1$) {
      expect(event).toEqual(1)
      finished.resolve()
    }
  }

  void subscribe()

  await finished.promise
})

it('should proxy nested observables to the connector', async () => {
  const finished = new Deferred<void>()
  const client = createClient({
    'nested.evt$': async function* () {
      await wait(1)
      yield 1
    },
  })

  const subscribe = async () => {
    for await (const event of client.nested.evt$) {
      expect(event).toEqual(1)
      finished.resolve()
    }
  }

  void subscribe()

  await finished.promise
})

it('should handle multiple iterations of an observable', async () => {
  const finished = new Deferred<void>()
  let assertions = 0

  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
    },
  })

  const subscribe = async () => {
    for await (const value of client.evt1$) {
      expect(value).toEqual(1)

      if (++assertions === 3) {
        finished.resolve()
      }
    }
  }

  void subscribe()
  void subscribe()
  void subscribe()

  await finished.promise
})

it('should handle multiple values from an observable', async () => {
  const finished = new Deferred<void>()
  expect.assertions(3)

  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
      yield 2
      yield 3
    },
  })

  const subscribe = async () => {
    let iterations = 0

    for await (const value of client.evt1$) {
      expect(value).toEqual(++iterations)

      if (iterations === 3) {
        finished.resolve()
      }
    }
  }

  void subscribe()

  await finished.promise
})

it('should handle multiple iterations of and multiple values from an observable', async () => {
  const finished = new Deferred<void>()
  let assertions = 0

  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
      await wait(1)
      yield 2
      await wait(1)
      yield 3
    },
  })

  const subscribe = async () => {
    let iterations = 0

    for await (const value of client.evt1$) {
      expect(value).toEqual(++iterations)

      if (++assertions === 9) {
        finished.resolve()
      }
    }
  }

  void subscribe()
  void subscribe()
  void subscribe()

  await finished.promise
})

it('should handle multiple values from an rxjs observable', async () => {
  const finished = new Deferred<void>()
  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
      await wait(1)
      yield 2
      await wait(1)
      yield 3
    },
  })

  const observable$ = from(client.evt1$)

  let iterations = 0

  observable$.subscribe((value) => {
    expect(value).toEqual(++iterations)

    if (iterations === 3) {
      finished.resolve()
    }
  })

  await finished.promise
})

it('should handle multiple iterations of and multiple values from an rxjs observable', async () => {
  const finished = new Deferred<void>()
  let assertions = 0

  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
      await wait(1)
      yield 2
      await wait(1)
      yield 3
    },
  })

  const iterate = () => {
    const observable$ = from(client.evt1$)

    let iterations = 0

    observable$.subscribe((value) => {
      expect(value).toEqual(++iterations)

      if (++assertions === 9) {
        finished.resolve()
      }
    })
  }

  iterate()
  iterate()
  iterate()

  await finished.promise
})

it('should allow unsubscribing from an rxjs observable', async () => {
  const finished = new Deferred<void>()
  expect.assertions(2)

  const client = createClient({
    evt1$: async function* () {
      await wait(1)
      yield 1
      await wait(1)
      yield 2
      await wait(1)
      yield 3
    },
  })

  const observable$ = from(client.evt1$)

  let iterations = 0

  const subscription = observable$.subscribe((value) => {
    expect(value).toEqual(++iterations)

    if (iterations === 2) {
      subscription.unsubscribe()
      finished.resolve()
    }
  })

  await finished.promise
})

it('should end a loop when an observable ends or fails', async () => {
  const error = new Error('No')
  const client = createClient({
    'evt1$': async function* () {
      yield 1
    },
    'nested.evt$': async function* () {
      yield 1
      throw error
    },
  })
  const values: number[] = []

  for await (const value of client.evt1$) {
    values.push(value)
  }

  const reader = client.nested.evt$[Symbol.asyncIterator]()
  expect(values).toEqual([1])
  expect(await reader.next()).toEqual({ value: 1, done: false })
  await expect(reader.next()).rejects.toBe(error)
})

it('should stop reading an observable after its loop stops', async () => {
  let sent = 0
  const client = createClient({
    evt1$: async function* () {
      for (;;) {
        yield ++sent
        await wait(0)
      }
    },
  })

  for await (const value of client.evt1$) {
    expect(value).toBe(1)
    break
  }

  await wait(5)
  const sentBefore = sent
  await wait(20)
  expect(sent).toBe(sentBefore)
})

it('should throw the message of an error from a function', async () => {
  const client = createClient({
    fn2: async () => {
      throw new Error('No')
    },
  })
  await expect(client.fn2('hi')).rejects.toThrow('No')
})
