# Changelog

All three Peregrine packages (iOS, Android, and web) share this changelog. Each
entry should say which platforms changed. A release may contain no changes for
some platforms, because all three are always released together.

## 0.15.0

- **iOS, Android, web:** **Breaking:** Each `for await` loop over a native
  observable now has its own subscription, which starts and ends with the loop.
  You can write loops anywhere, and they start with the current value, if there is
  one.
  - Events sent before a loop starts are now missed. Start the loop before you
    call the function that causes the event.
  - Flows and publishers now run once for each loop, and not at all without one.
  - A loop now ends when the observable finishes, and throws an error if the
    observable does not exist or, on Android, fails.
  - On iOS, observable names can no longer contain `/`.
  - Calling a function that does not exist now fails with the code
    `PEREGRINE_UNKNOWN_FUNCTION`, instead of `PEREGRINE_UNKNOWN_METHOD` on iOS and
    `REMOTE_FUNCTION_NOT_FOUND` on Android.
- **iOS:** CocoaPods is no longer supported, including installing from git. Use
  Swift Package Manager instead.
- **iOS, Android:** `call.request.text` is now optional, and so is `Event.text`
  on iOS. When a function is called without data, `call.request.text` is `nil` or
  `null`, instead of `""` on iOS and `"null"` on Android. On Android, it now
  returns JSON for objects and arrays, as on iOS, instead of throwing an
  exception.
- **Android:** A form that posts to another site now opens that address in the
  browser, without the form data, as on iOS. Posting to a payment or login page
  that then returns to your app no longer works.
- **Web:** On Android, passing a typed array or a `DataView` to a native function
  now fails with an error instead of sending it as JSON. Convert it first, for
  example with `Array.from()` to send a typed array as a JSON array.
- **Web:** On iOS, binary data passed to a native function now arrives as the
  same bytes. Before, an `ArrayBuffer` arrived as `{}`, and a typed array as JSON.
- **Web:** The main file is now `dist/index.mjs` instead of `dist/index.js`. This
  matters only if you load it by its path.
- **Web:** Calling `connect()` again now keeps the current connection, instead of
  causing duplicate events and calls that hang. To force a new connection, call
  `disconnect()` first.
- **Web:** You can now call `connect()` before `disconnect()` has finished.
  Calling `disconnect()` again before it has finished now fails with "Client is
  not connected."
- **Web:** Function calls that are still waiting when you call `disconnect()` now
  fail with "Client is not connected." The native function may still run to the
  end.
- **Web:** The new `isClientError(error)` recognizes errors from native
  functions. Their `name` is now `ClientError` instead of `Error`.
- **Web:** The types `ClientError`, `RemoteInterface`, `RemoteFunction`,
  `RemoteObservable` and `RemoteFunctions` can now be imported.
- **Web:** The package now includes type declarations, so TypeScript no longer
  reports errors inside it with settings such as `verbatimModuleSyntax` or
  `"moduleResolution": "nodenext"`.
- **Web:** `connect()` now uses the global `window` by default, so you no longer
  need to pass it.
- **iOS:** `alert()`, `confirm()` and `prompt()` now show system dialogs instead
  of crashing the app. Dialogs from an embedded page of another site say where
  they come from.
- **Android:** A path handler such as `/photos/` is now also called for its own
  URL, `https://peregrine/__user__/photos/`, with an empty path, as on iOS. The
  slash at the end of the URL is optional.
- **Android:** Your web app can now read files from path handlers with `fetch()`,
  as on iOS. Before, only elements such as `<img>` could load them.
- **iOS:** Large audio and video files now start and skip much faster, both in your
  web app and from path handlers. Only the part that the player asks for is sent.
- **iOS:** During development, web apps loaded from an `http://` URL with a path
  or a trailing slash, such as `http://localhost:8080/app/`, can now connect.
- **Android:** Events no longer arrive more than once after your web app reloads
  or reconnects.
- **Android:** Reloads, links to other pages of your web app, and pages in iframes
  no longer open another app. Links that no installed app can open no longer crash
  the app.
- **Android:** Files in your web app with `%` or `#` in their name now load with
  the right type. A `#` could also crash the app on older Android versions.
- **Android:** Skipping forward and back now works in audio and video, both in your
  web app and from path handlers. Before, playback went back to the start.
- **iOS:** The app no longer crashes when it responds to a request that the page
  has cancelled, such as when a function responds after a reload.
- **Web:** If `connect()` fails, function calls, `url()` and `disconnect()` now
  fail with an error instead of waiting forever. You can then call `connect()`
  again.
- **Web:** On Android, events no longer arrive after you call `disconnect()`.
- **Web:** Finished function calls and their responses no longer stay in memory.
- **Web:** On iOS, passing an argument that cannot be sent, such as an object with
  a circular reference, now fails with an error instead of waiting forever.
- **Web:** On iOS, functions with special characters in their name, such as `a?b`,
  and observables with an extra `$`, such as `a$b$`, now work. Function names that
  cannot work on iOS (empty, `.`, `..`, or with a `/`) now fail with a clear error.
- **Android, web:** On Android, iframes from other sites can no longer interrupt
  or fake the connection to native code, or make `connect()` fail.
- **iOS, Android:** Incomplete Peregrine URLs, such as `https://peregrine/`, no
  longer crash the app.
- **Android, web:** Malformed messages no longer crash the app or cause uncaught
  errors. The function call or loop they belong to fails, or they are logged and
  ignored.
- **iOS:** Posting a message to the `peregrine` script message handler no longer
  crashes the app. The promise that `postMessage()` returns is rejected.
- **Web:** On iOS, a plain text error from the native side is now the message of
  the failed call, instead of a `SyntaxError`.

## 0.14.1

- **iOS:** Web content can no longer read files outside the folder
  being served. An encoded path such as `..%2Fsecret.txt` could escape both the
  app's own files and `InternalStoragePathHandler`. A symlink that points outside
  the folder now also gives a 404.
- **iOS:** A path handler registered as `photos` no longer receives requests for
  other names that start the same way, such as `photosextra`.
- **iOS:** Apps can now implement their own `PathHandler`. `PathHandlerResponse`
  has a public initializer and public properties.
- **Web:** An observable that is not read, or is read slowly, no longer stops
  events for the whole client. Events are now queued in order for each observable
  from the moment it is accessed, so do not keep one you never read.

## 0.14.0

- **iOS, Android, web:** The three libraries now live in one repository, with
  their git histories preserved.
- **iOS, Android, web:** All packages now share one version number, starting
  with 0.14.0. Use the same version of the web and native packages in an app.
- **Android, web:** The version jumps from 0.2.x (0.2.0 on Android, 0.2.1 on
  web) to 0.14.0 to line up with iOS, which was at 0.13.2. No versions in
  between were published.
- **iOS:** The repository URL is now `https://github.com/peregrinejs/Peregrine`.
  New versions are not published to CocoaPods trunk, which is read-only.
- **Android:** The published POM now declares the MIT license. It still said GPL
  version 3 in 0.2.0, after the library was relicensed. Releases now include
  sources and javadoc JARs.

## Earlier releases

Releases before the monorepo are not described here. Tags up to `0.13.2` in this
repository are iOS releases. Android and web releases up to 0.2.x are tagged in
their original repositories,
[Peregrine-Android](https://github.com/peregrinejs/Peregrine-Android) and
[Peregrine-Web](https://github.com/peregrinejs/Peregrine-Web).
