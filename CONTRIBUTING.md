# Contributing

## Layout

| Path            | Contents                                      |
| --------------- | --------------------------------------------- |
| `ios/`          | Swift sources and tests                       |
| `android/`      | Gradle project: `peregrine` library and `app` |
| `web/`          | TypeScript package                            |
| `Package.swift` | Swift package manifest                        |
| `scripts/`      | CI scripts                                    |

`Package.swift` is at the root because SwiftPM only looks for a manifest at the
root of a git repository. It points to the sources in `ios/`.

## Platform parity

Apps should see the same behavior on iOS and Android, so change and test both in
the same pull request. If the system or the language forces a difference, say why
in the pull request.

## Build and test

### iOS

Requires Xcode and [SwiftLint](https://github.com/realm/SwiftLint). From the
root:

```sh
xcodebuild build -scheme Peregrine -destination 'generic/platform=iOS Simulator'
xcodebuild test -scheme Peregrine -destination "id=$(scripts/ios-simulator.sh)"
(cd ios && swiftlint --strict .)
```

One test expects something else in a release build, so also run it in one:

```sh
xcodebuild test -scheme Peregrine -destination "id=$(scripts/ios-simulator.sh)" \
  -configuration Release ENABLE_TESTABILITY=YES \
  -only-testing:PeregrineTests/WebFrameTests/testCanBeInspectedOnlyInDebugBuild
```

`scripts/ios-simulator.sh` picks an available iPhone simulator.

`swift build` and `swift test` do not work on a Mac, because the library uses
UIKit.

### Android

Requires JDK 17 and the Android SDK, with `ANDROID_HOME` set. From `android/`:

```sh
./gradlew check
./gradlew build
```

With a device or emulator, also run `./gradlew connectedCheck`.

### Web

Requires an LTS release of Node.js, 22.18 or later, and pnpm 10 or later. pnpm
downloads and runs the exact version pinned as `packageManager` in
`web/package.json`. From `web/`:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm build
pnpm test
```

### End-to-end tests

Most tests fake the other side. The suites in `ios/Tests/EndToEndTests/` and
`android/e2e/` do not: they load the built web package in a web view and use it
with the native library. Add a test there, on both platforms, only for something
that needs both sides, such as a change to the protocol.

They run with the other iOS tests and with `./gradlew connectedCheck`, and are
skipped unless you [build the web package](#web) first. In CI they always run with
the iOS and Android jobs, but not for changes only in `web/`.

## Changing the protocol

The web client and the native libraries talk to each other over a private
protocol: URLs, message formats, and error responses. Change it on iOS, Android,
and web in the same pull request, so that every release works with itself. The
web side is in `web/src/iOSTransport.ts` and `web/src/AndroidTransport.ts`.

## Adding a changelog entry

Add an entry to every pull request that changes something users will notice. Skip
it for changes to tests, CI, or internal docs.

[Changie](https://changie.dev) manages the changelog. Install it with
`brew install changie` or in
[another way](https://changie.dev/guide/installation/), then run:

```sh
changie new
```

Describe the change and select the platforms it affects. This creates a file in
`.changes/unreleased/` to commit with your change. Do not edit
[CHANGELOG.md](CHANGELOG.md), which is generated.

## Releasing

All three packages are released together with the same version, even if only one
changed. The version comes from the tag, so `web/package.json` always says
`0.0.0`.

1. On a new branch from the latest `main`, turn the entries into a new version:

   ```sh
   changie batch minor
   changie merge
   ```

   Use `patch` instead of `minor` if there are only bug fixes and small additions.
   Until 1.0.0, breaking changes are `minor` too. To change the wording, edit the
   new file in `.changes/` and run `changie merge` again.

   Open a pull request named `Release X.Y.Z`, and merge it.

2. Wait for CI to pass on `main`. The release workflow does not run the tests.
3. Tag the merge commit, with no `v`. **This publishes for real and cannot be
   undone.**

   ```sh
   git switch main && git pull
   git tag X.Y.Z
   git push origin X.Y.Z
   ```

The tag alone releases iOS, through SwiftPM. It also starts the release workflow,
which publishes to npm and Maven Central, then creates a GitHub release. A new
version can take a while to appear on Maven Central.

Never move or reuse a pushed tag.

### If a publish job fails

Check whether the version was published, on npm or in the
[Central Portal](https://central.sonatype.com/publishing/deployments).

- **Not published:** fix the cause, such as an expired token, and rerun the failed
  jobs. If the fix needs a code change, release a new patch version instead.
- **Published anyway:** do not rerun the job. Once both packages are out, create
  the GitHub release by hand.

### Credentials

- **npm** uses a [trusted publisher](https://docs.npmjs.com/trusted-publishers)
  tied to `release.yml`, so there is no token. Do not rename that file.
- **Maven Central** uses GitHub Actions secrets. `SONATYPE_USERNAME` and
  `SONATYPE_PASSWORD` are a Central Portal
  [user token](https://central.sonatype.org/publish/generate-portal-token/).
  `SIGNING_KEY_ID`, `SIGNING_KEY`, and `SIGNING_PASSWORD` are an ASCII-armored GPG
  private key, its id, and its passphrase.
