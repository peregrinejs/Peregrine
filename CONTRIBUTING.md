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
a change affects, and all of them when `ci.yml` or `Peregrine.podspec` changes.
Every release changes the podspec, so release pull requests verify everything.
In branch protection, require only the check named `CI`. It always reports a
result, while the platform jobs are skipped when they are not needed.

## Releasing

All three packages are released together with the same version, even if only one
changed.

While there are changesets on `main`, the Prepare release workflow keeps a pull
request named `Release X.Y.Z` open. It contains the new version and its section
of `CHANGELOG.md`, and is updated each time CI passes on `main`.

**To release, merge that pull request** once its `CI` check passes. This
publishes for real and cannot be undone. When CI then passes on `main`, the
workflow tags the merge commit and starts the release workflow, which:

1. checks that the tag matches the versions in the files, and verifies all three
   platforms again.
2. publishes web to npm and Android to Maven Central in separate jobs.
3. creates a GitHub release with the version's section of `CHANGELOG.md` as its
   notes.

To change the notes, edit the changesets on `main`. Edits to the release pull
request are lost the next time it is updated.

iOS has no publish job: SwiftPM reads the tag directly, so the iOS release is
available as soon as the tag is created. Android has no version to edit; it uses
the tag name, from `GITHUB_REF_NAME`.

CocoaPods [made trunk read-only](https://blog.cocoapods.org/) in December 2026,
so new versions cannot be published there; the podspec is kept for installing
straight from git with `pod 'Peregrine', :git => '<repository URL>', :tag => 'X.Y.Z'`.

Do not run `changeset publish` or `changeset git-tag`. Publishing is done only by
the release workflow, and Changesets would name the tag `vX.Y.Z`.

### Tags

Use one plain tag per release, such as `0.14.0`, with no `v` and no platform
prefix. SwiftPM finds versions by looking for tags that are semantic versions,
so it would not see a tag like `ios-0.14.0`. Android also uses the tag as its
version, exactly as written.

Never move or reuse a tag that has been pushed. SwiftPM users may already have
resolved it. Plain tags up to `0.13.2` are iOS-only releases from before the
monorepo.

### If CI fails on the release commit

Nothing is tagged or published. If the cause was outside the code, rerun the
failed CI jobs on `main`, and the release continues when they pass. Otherwise fix
it in a pull request with a changeset, and release the next version instead.

### Releasing by hand

If the automation is broken, run `pnpm install --frozen-lockfile` and
`pnpm prepare-release` on a branch, and merge the result. If the merge commit is
not tagged after CI passes, tag it with the plain version and push the tag. This
starts the release workflow too. If there is a tag but no release run, run the
Release workflow from the Actions tab and choose the tag.

### If a publish job fails

The npm and Maven Central jobs are independent, so one can fail after the other
has published. Published versions cannot be replaced on either registry. Each
job first checks whether the version is live, and skips publishing if it is.

1. For Maven Central, look at the deployments in the
   [Central Portal](https://central.sonatype.com/publishing/deployments) first. A
   new version takes a while to appear on Maven Central after it is published. A
   rerun during that delay does not see it and tries to upload it again. If the
   version is published or still publishing there, wait; nothing needs a rerun.
2. If the cause was outside the code, such as an expired token or an outage, fix
   that and rerun only the failed job from the same workflow run. This keeps it
   on the tag, which both jobs need.
3. If the fix needs a code change, release a new patch version of all three
   packages. Do not move the tag.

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
