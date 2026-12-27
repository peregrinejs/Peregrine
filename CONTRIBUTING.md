# Contributing

## Layout

| Path                | Contents                                      |
| ------------------- | --------------------------------------------- |
| `ios/`              | Swift sources and tests                       |
| `android/`          | Gradle project: `peregrine` library and `app` |
| `web/`              | TypeScript package                            |
| `Package.swift`     | Swift package manifest                        |
| `Peregrine.podspec` | CocoaPods spec                                |
| `scripts/`          | CI and release scripts                        |
| `.changeset/`       | Changelog entries for the next release        |
| `package.json`      | Release tooling and the shared version        |

`Package.swift` is at the root because SwiftPM only looks for a manifest at the
root of a git repository. It points to the sources in `ios/`.

## Build and test

### iOS

Requires Xcode and [SwiftLint](https://github.com/realm/SwiftLint). From the
root:

```sh
xcodebuild build -scheme Peregrine -destination 'generic/platform=iOS Simulator'
xcodebuild test -scheme Peregrine -destination "id=$(scripts/ios-simulator.sh)"
(cd ios && swiftlint --strict .)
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

### Web

Requires Node.js and pnpm 10 or later. pnpm downloads and runs the exact version
pinned as `packageManager` in `web/package.json`. From `web/`:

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

## Adding a changeset

Add a changeset to every pull request that changes something users will notice.
Skip it for changes to tests, CI, or internal docs. Do not edit
[CHANGELOG.md](CHANGELOG.md); a release generates its entries from the
changesets.

From the root, run:

```sh
pnpm install --frozen-lockfile
pnpm changeset
```

Choose a bump and describe the change. This creates a file in `.changeset/` to
commit with your change, which you can edit freely:

```md
---
"peregrine": patch
---

**iOS:** A path handler registered as `photos` no longer receives requests for
other names that start the same way, such as `photosextra`.
```

Start the description with the platforms that changed, such as `**iOS:**` or
`**Android, web:**`. Add a separate changeset for each separate change.

Until 1.0.0, choose the bump like this:

- `patch`: bug fixes, and small additions that complete an existing feature.
- `minor`: new features, and any change that may require users to update their
  code.
- `major`: do not use it, because it would release 1.0.0.

A release uses the largest bump among its changesets.

## CI

CI runs on pull requests and on pushes to `main`. It verifies only the platforms
a change affects, and all of them when `ci.yml` or the root `package.json`
changes. Every release changes that file, so release pull requests verify
everything.
In branch protection, require only the check named `CI`. It always reports a
result, while the platform jobs are skipped when they are not needed.

## Releasing

All three packages are released together with the same version, even if only one
changed. The version is in the root `package.json`. The podspec reads it from
there, and the npm and Android packages get it from the tag, so `web/package.json`
always says `0.0.0`.

1. On a new branch from the latest `main`, turn the changesets into a new version
   and a section of `CHANGELOG.md`:

   ```sh
   pnpm install --frozen-lockfile
   pnpm changeset version
   ```

   Review the result, open a pull request named `Release X.Y.Z`, and merge it.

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

Never move or reuse a pushed tag, and do not run `changeset publish` or
`changeset git-tag`. The podspec is only for installing from git, because
CocoaPods trunk is read-only.

### If a publish job fails

Check whether the version was published, on npm or in the
[Central Portal](https://central.sonatype.com/publishing/deployments).

- **Not published:** fix the cause, such as an expired token, and rerun the failed
  jobs. If the fix needs a code change, release a new patch version instead.
- **Published anyway:** do not rerun the job. Once both packages are out, create
  the GitHub release by hand.

### Owner setup

This is needed once, before the first release from this repository.

- **npm:** add a [trusted publisher](https://docs.npmjs.com/trusted-publishers)
  to `@peregrine/web` for GitHub Actions: organization `peregrinejs`, repository
  `Peregrine`, workflow `release.yml`, no environment, and `npm publish` as an
  allowed action. No npm token is needed. The configuration expires unless it is
  used to publish within 2 days, so add it just before the release.
- **Maven Central:** add these GitHub Actions secrets:
  - `SONATYPE_USERNAME` and `SONATYPE_PASSWORD`: a Central Portal
    [user token](https://central.sonatype.org/publish/generate-portal-token/),
    not an account login or an old OSSRH token.
  - `SIGNING_KEY_ID`, `SIGNING_KEY`, and `SIGNING_PASSWORD`: the ASCII-armored
    GPG private key that signs the artifacts, its id, and its passphrase.
