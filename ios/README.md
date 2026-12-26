# Peregrine for iOS

The Swift library that serves Peregrine Web Frames as SwiftUI views. Requires
iOS 14 or later.

See the [root README](../README.md#install) to install it, and use the same
version of [`@peregrine/web`](../web/README.md) in your web content.

## Usage

Add a folder named `www` containing an `index.html` to your app bundle, then
create a `WebFrame` and use its `view`:

```swift
import Combine
import Peregrine
import SwiftUI

let status = CurrentValueSubject<Event?, Never>(nil)

func ping(call: Call) {
    if call.request.text == "ping" {
        status.value = Event("pinged")
        call.respond(with: "pong")
    } else {
        call.fail("Expected 'ping' in request.", code: "EXPECTED_PING")
    }
}

@main
struct MyApp: App {
    let frame = WebFrame(
        configuration: WebFrame.Configuration(
            baseURL: Bundle.main.url(forResource: "www", withExtension: nil)!,
            functions: ["ping": ping],
            observables: ["status$": status.eraseToAnyPublisher()]
        )
    )

    var body: some Scene {
        WindowGroup {
            frame.view
        }
    }
}
```

The web content can now call `ping` and listen to `status$`:

```typescript
import { ProxyClient } from '@peregrine/web'

type MyRemoteInterface = {
  ping: (input: string) => Promise<string>
  status$: AsyncIterable<string>
}

const client = new ProxyClient<MyRemoteInterface>()
await client.connect(window)

console.log(await client.ping('ping'))

for await (const status of client.status$) {
  console.log(status)
}
```

## Configuration

`WebFrame.Configuration` takes these options. All of them have defaults.

- `baseURL`: where to load the web content from. A file URL is served from the
  device; any other URL is loaded remotely. Defaults to `www` in the main bundle,
  and crashes if that folder is missing.
- `functions`: functions the web content can call. Each receives a `Call` and
  should finish with `respond` or `fail`.
- `observables`: Combine publishers of `Event?` values. Names must end in `$`.
- `pathHandlers`: handlers that serve data at a path. Use
  `InternalStoragePathHandler(directory:)` for files, or
  [write your own](#custom-path-handlers).
- `webViewOptions`: web view settings. `scrollView.bounces` is `false` by
  default.

Read request data from `call.request` as `data`, `text`, or `json(_:)`. Respond
with nothing, `Data`, a `String`, or any `Encodable` value.

### Custom path handlers

Implement `PathHandler` to serve anything else:

```swift
struct GreetingPathHandler: PathHandler {
    func handle(path: String) -> PathHandlerResponse {
        let data = Data("Hello, \(path)!".utf8)

        return PathHandlerResponse(
            statusCode: 200,
            responseHeaders: [
                "Content-Type": "text/plain; charset=utf-8",
                "Content-Length": "\(data.count)"
            ],
            data: data
        )
    }
}
```

With `pathHandlers: ["greetings": GreetingPathHandler()]`, the web content can
fetch `await client.url('greetings/world')`, and `path` is `world`. Peregrine
does not add `Content-Type` or `Content-Length`, so include both. Handlers are
called on a background queue.

## Documentation

- [Quick Tour](https://peregrinejs.com/en/docs/ios/tour)
- [Web Frames](https://peregrinejs.com/en/docs/ios/reference/web-frames)
- [Contributing](../CONTRIBUTING.md)
