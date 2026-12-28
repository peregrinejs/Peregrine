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

await client.connect()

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

- `connect()` detects the platform and connects to the native app. It rejects if the platform is not iOS or Android.
- `disconnect()` closes the connection.
- `get(name)` returns a remote function or observable.
- `invoke(name, arg)` calls a remote function.
- `url(path)` resolves to the `URL` of a file served by the native app.

If a native function fails, its promise rejects with an error that has a `message` and a `code` (a string or `null`).

You can read an observable anywhere, even before `connect()`. Each `for await` loop has its own native subscription, which starts with the loop:

- If the native observable has a current value, the loop gets it first. Events sent before the loop started are missed.
- The subscription ends when you leave the loop, for example with `break`.
- The loop ends when the native observable finishes. It throws an error, like a function call, if the observable fails or does not exist.
- After `disconnect()`, the loop waits. It subscribes again when the client connects.

## Development

Requires pnpm 10 or later, which runs the version pinned in `package.json`.

```sh
pnpm install
pnpm lint
pnpm build
pnpm test
```

## License

MIT
