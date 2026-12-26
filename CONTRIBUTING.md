# Contributing

## Layout

| Path                | Contents                                      |
| ------------------- | --------------------------------------------- |
| `ios/`              | Swift sources and tests                       |
| `android/`          | Gradle project: `peregrine` library and `app` |
| `web/`              | TypeScript package                            |
| `Package.swift`     | Swift package manifest                        |
| `Peregrine.podspec` | CocoaPods spec                                |
| `scripts/`          | Release scripts                               |

`Package.swift` is at the root because SwiftPM only looks for a manifest at the
root of a git repository. It points to the sources in `ios/`.

## Build and test

### iOS

Requires Xcode and [SwiftLint](https://github.com/realm/SwiftLint). From the
root:

```sh
xcodebuild build -scheme Peregrine -destination 'generic/platform=iOS Simulator'
xcodebuild test -scheme Peregrine -destination 'platform=iOS Simulator,name=<simulator>'
(cd ios && swiftlint --strict .)
```

The test command currently fails: `ios/Tests` holds only a template test, which
does not compile.

`swift build` and `swift test` do not work on a Mac, because the library uses
UIKit.

### Android

Requires JDK 17 and the Android SDK, with `ANDROID_HOME` set. From `android/`:

```sh
./gradlew check
./gradlew build
```

### Web

Requires Node.js and pnpm 7. Newer versions of pnpm reject the lockfile; if you
have one, use `npx pnpm@7` in place of `pnpm`. From `web/`:

```sh
pnpm install --frozen-lockfile
pnpm lint
pnpm build
pnpm test
```

## Changing the protocol

The web client and the native libraries talk to each other over a private
protocol: URLs, message formats, and error responses. Change it on iOS, Android,
and web in the same pull request, so that every release works with itself. The
web side is in `web/src/iOSConnection.ts` and `web/src/AndroidConnection.ts`.

Add an entry to [CHANGELOG.md](CHANGELOG.md) for any change users will notice,
and say which platforms it affects.

## Releasing

All three packages are released together with the same version, even if only one
changed.

1. Set the version in `web/package.json` and `Peregrine.podspec`, then check it:

   ```sh
   scripts/set-version.sh X.Y.Z
   scripts/set-version.sh --check X.Y.Z
   ```

   The check exits nonzero on a mismatch. Android has no version to edit; it
   uses the tag name, from `GITHUB_REF_NAME`.

2. In `CHANGELOG.md`, rename "Unreleased" to the new version.
3. Open a pull request and merge it once CI is green.
4. Tag the merge commit on `main` and push the tag:

   ```sh
   git tag X.Y.Z
   git push origin X.Y.Z
   ```

5. Publish a GitHub Release for the tag. The release workflow verifies all three
   platforms, then publishes web to npm and Android to Maven Central in separate
   jobs.

iOS has no publish job: SwiftPM reads the tag directly, so the iOS release is
available as soon as the tag is pushed. The workflow does not publish the
CocoaPods spec.

### Tags

Use one plain tag per release, such as `0.14.0`, with no `v` and no platform
prefix. SwiftPM finds versions by looking for tags that are semantic versions,
so it would not see a tag like `ios-0.14.0`. Android also uses the tag as its
version, exactly as written.

Never move or reuse a tag that has been pushed. SwiftPM users may already have
resolved it. The `web-v*` and `android-*` tags are from before the monorepo; do
not add more.

### If a publish job fails

The npm and Maven Central jobs are independent, so one can fail after the other
has published.

1. Check whether the version reached the registry despite the failure. Published
   versions cannot be replaced on npm or Maven Central. If it is there, nothing
   more needs publishing. For Maven Central, also check that Sonatype is not
   still holding an unreleased upload of the version.
2. If it is not there and the cause was outside the code, such as an expired
   token or an outage, fix that and rerun only the failed job from the workflow
   run in GitHub Actions. Do not rerun the job that succeeded.
3. If the fix needs a code change, release a new patch version of all three
   packages. Do not move the tag.
