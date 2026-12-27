# Changelog

All three Peregrine packages (iOS, Android, and web) share this changelog. Each
entry should say which platforms changed. A release may contain no changes for
some platforms, because all three are always released together.

## 0.14.1

- **iOS (security):** Web content can no longer read files outside the folder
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
