# Peregrine for iOS

The Swift library that serves Peregrine Web Frames as SwiftUI views. Requires
iOS 15 or later.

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

console.log(await client.ping('ping'))

for await (const status of client.status$) {
  console.log(status)
}
```

The page lives as long as the `WebFrame`, whether a view shows it or not. When
you show `frame.view` again, the page is as the user left it. While no view shows
it, the page is hidden: `document.visibilityState` is `hidden` and timers slow
down. If several views show one frame, the one that showed it last has the page.
To end the page, let go of the frame.

## Configuration

`WebFrame.Configuration` takes these options. All of them have defaults.

- `baseURL`: a file URL to the web app bundled into your app. Use a remote URL only
  for development, such as a local dev server. Defaults to `www` in the main
  bundle, and crashes if that folder is missing.
- `functions`: functions the web content can call. Each receives a `Call` and
  should finish with `respond` or `fail`.
- `observables`: Combine publishers of `Event?` values. Names must end in `$`. Use a
  `CurrentValueSubject` to start each loop with the latest value.
- `pathHandlers`: handlers that serve files at a path, such as
  `InternalStoragePathHandler(directory:)`. The web content gets their URLs from
  `client.url(path)`.
- `webViewOptions`: web view settings. `scrollView.bounces` is `false` by
  default.

Debug builds of your app let you inspect the web content with Safari's Web
Inspector; release builds do not.

Read request data from `call.request` as `data`, `text`, or `json(_:)`. Respond
with nothing, `Data`, a `String`, or any `Encodable` value.

## Documentation

- [Quick Tour](https://peregrinejs.com/en/docs/ios/tour)
- [Web Frames](https://peregrinejs.com/en/docs/ios/reference/web-frames)
- [Path Handlers](https://peregrinejs.com/en/docs/ios/reference/path-handlers)
- [Contributing](../CONTRIBUTING.md)
