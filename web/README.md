# Peregrine for Web

The web client for Peregrine, a native container for hybrid apps. It lets a web app running in a Peregrine web view on iOS or Android call native functions and observe native events.

## Install

```sh
npm install @peregrine/web
```

The package ships ES modules for use with a bundler. `dist/peregrine.bundle.min.js` is a single-file build for `<script>` tags that defines a `Peregrine` global.

## Usage

Describe the functions and observables your native app provides, then create a client and connect it. Names ending in `$` are observables; all others are functions, which take at most one argument and return a promise.

```ts
import { ProxyClient } from '@peregrine/web'

type Interface = {
  'greet': (name: string) => Promise<string>
  'device.battery$': AsyncIterable<number>
}

const client = new ProxyClient<Interface>()

await client.connect(window)

const greeting = await client.greet('world')

for await (const level of client.device.battery$) {
  console.log(level)
}
```

The names above are examples. They must match what your native app registers.

## Clients

The package exports two clients:

- `ProxyClient` exposes each endpoint as a property. Dots in a name become nested properties.
- `StringClient` looks endpoints up by name: `client.invoke('greet', 'world')` or `client.get('device.battery$')`.

`ProxyClient` extends `StringClient`, so both have these methods:

- `connect(context)` detects the platform and connects to the native app. Pass `window`. It rejects if the platform is not iOS or Android.
- `disconnect()` closes the connection.
- `get(name)` returns a remote function or observable.
- `invoke(name, arg)` calls a remote function.
- `url(path)` resolves to the `URL` of a file served by the native app.

If a native function fails, its promise rejects with an error that has a `message` and a `code` (a string or `null`).

Each access to an observable returns a new, independent async iterable that only receives events sent after that access. Start iterating right away and keep up with events: if a new event arrives before the previous one is consumed, event delivery stops for the whole client.

## Development

Requires pnpm 7.

```sh
pnpm install
pnpm lint
pnpm build
pnpm test
```

## License

MIT
