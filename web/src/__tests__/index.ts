import { afterEach, expect, expectTypeOf, it, vi } from 'vitest'

import type {
  ClientError,
  RemoteFunction,
  RemoteFunctions,
  RemoteInterface,
  RemoteObservable,
} from '..'

import * as Peregrine from '..'
import { isClientError, ProxyClient, StringClient } from '..'

type TestInterface = {
  echo: RemoteFunction<string, string>
  count$: RemoteObservable<number>
}

// The JSON that `Call.fail()` sends on both platforms, except that iOS leaves
// out a missing code and Android sends null.
type NativeError = { message: string; code?: string | null }

const createAndroidWindow = (error: NativeError): Window => {
  const context = new EventTarget()
  const port = {
    onmessage: null as ((event: { data: string }) => void) | null,
    postMessage: (request: string) => {
      const { id } = JSON.parse(request) as { id: string }
      const data = JSON.stringify({ id, status: 'error', error })
      queueMicrotask(() => port.onmessage?.({ data }))
    },
  }

  return Object.assign(context, {
    navigator: { userAgent: 'Android' },
    fetch: async () => {
      const event = Object.assign(new Event('message'), {
        data: 'peregrine:connect',
        source: null,
        origin: '',
        ports: [port],
      })
      context.dispatchEvent(event)
      return new Response()
    },
  }) as unknown as Window
}

const createIOSWindow = (error: NativeError): Window => {
  class FakeEventSource {
    onopen: (() => void) | null = null

    constructor() {
      queueMicrotask(() => this.onopen?.())
    }
  }

  vi.stubGlobal('EventSource', FakeEventSource)

  const body = JSON.stringify(error)

  return {
    navigator: { userAgent: 'iPhone' },
    fetch: async () => new Response(body, { status: 400 }),
  } as unknown as Window
}

afterEach(() => {
  vi.unstubAllGlobals()
})

it('should only export the public API at runtime', () => {
  expect(new Set(Object.keys(Peregrine))).toEqual(
    new Set(['isClientError', 'ProxyClient', 'StringClient']),
  )
})

it('should export the documented types', () => {
  expectTypeOf<TestInterface>().toExtend<RemoteInterface>()
  expectTypeOf<RemoteFunctions<TestInterface>['echo']>().toEqualTypeOf<
    (arg: string) => Promise<string>
  >()
  expectTypeOf<RemoteFunctions<TestInterface>['count$']>().toBeNever()

  const client = new ProxyClient<TestInterface>()
  expectTypeOf(client.echo).returns.resolves.toBeString()
  expectTypeOf(client.count$).toExtend<AsyncIterable<number>>()
})

it.each([
  ['Android', createAndroidWindow, { message: 'No', code: 'DENIED' }, 'DENIED'],
  ['Android', createAndroidWindow, { message: 'No', code: null }, null],
  ['iOS', createIOSWindow, { message: 'No', code: 'DENIED' }, 'DENIED'],
  ['iOS', createIOSWindow, { message: 'No' }, null],
])(
  'should reject with a ClientError for an error from %s',
  async (_, createWindow, nativeError, code) => {
    for (const Client of [ProxyClient, StringClient]) {
      const client = new Client<TestInterface>()
      await client.connect(createWindow(nativeError))
      let error: unknown

      try {
        await client.invoke('echo', 'hi')
      } catch (e) {
        error = e
      }

      if (!isClientError(error)) {
        throw new Error('Expected a ClientError.')
      }

      expectTypeOf(error).toEqualTypeOf<ClientError>()
      expectTypeOf(error.code).toEqualTypeOf<string | null>()
      expect(error).toBeInstanceOf(Error)
      expect(error.name).toBe('ClientError')
      expect(error.message).toBe('No')
      expect(error.code).toBe(code)
    }
  },
)

it('should recognize a ClientError from another copy of the package', async () => {
  const { default: OriginalClientError } = await import('../ClientError')
  vi.resetModules()
  const { default: OtherClientError } = await import('../ClientError')
  const error: unknown = new OtherClientError('No')
  expect(error).not.toBeInstanceOf(OriginalClientError)
  expect(isClientError(error)).toBe(true)
})

it.each([
  undefined,
  null,
  'ClientError',
  new Error('No'),
  Object.assign(new Error('No'), { code: 'DENIED' }),
])('should not recognize %s as a ClientError', (error) => {
  expect(isClientError(error)).toBe(false)
})
