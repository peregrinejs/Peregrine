# Peregrine for Web

The web client for Peregrine, a native container for hybrid apps. It lets a web app running in a Peregrine web view on iOS or Android call native functions and observe native events.

## Install

```sh
npm install @peregrine/web
```

The package ships ES modules for use with a bundler. `dist/peregrine.bundle.min.js` is a single-file build for `<script>` tags that defines a `Peregrine` global.

## Usage

Describe the functions and observables your native app provides, then create a client. Names ending in `$` are observables; all others are functions, which take at most one argument and return a promise.

```ts
import { ProxyClient } from '@peregrine/web'

type Interface = {
  'greet': (name: string) => Promise<string>
  'device.battery$': AsyncIterable<number>
}

const client = new ProxyClient<Interface>()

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

- `get(name)` returns a remote function or observable.
- `invoke(name, arg)` calls a remote function.
- `url(path)` resolves to the `URL` of a file served by the native app.

`ProxyClient` cannot use every name as a property. Call a native function with `client.invoke(name)` if it is named `then`, `toJSON`, `get`, `invoke`, `url` or like a member of every JavaScript object, such as `toString`, or if its name ends in `.then`, `.toJSON`, `.name`, `.length`, `.call`, `.apply`, `.bind` or, for example, `.toString`.

If a native function fails, its promise rejects with an error that has a `message` and a `code` (a string or `null`).

Read an observable with `for await`, anywhere in your app. Each loop starts with the current value, if there is one, and then gets every new event until you leave the loop. It misses events sent before it started.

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
