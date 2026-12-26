# Peregrine

Peregrine is a set of iOS, Android, and web libraries for building hybrid mobile
apps using web technologies. The native libraries provide feature-rich web
views, called Web Frames, for new and existing apps. The web library lets the
content of a Web Frame call native functions and listen to native events.

Documentation: https://peregrinejs.com

## Packages

| Platform | Package                     | Registry      | Directory                       |
| -------- | --------------------------- | ------------- | ------------------------------- |
| iOS      | `Peregrine`                 | SwiftPM (git) | [`ios/`](ios/README.md)         |
| Android  | `com.peregrinejs:peregrine` | Maven Central | [`android/`](android/README.md) |
| Web      | `@peregrine/web`            | npm           | [`web/`](web/README.md)         |

## Versions

Starting with 0.14.0, all three packages are released together under one version
number. **Use the same version of the web package and the native packages in your
app.** Other combinations are not supported.

Earlier releases were versioned separately, so their numbers do not line up. See
the [changelog](CHANGELOG.md).

## Install

Replace `X.Y.Z` with the
[release](https://github.com/peregrinejs/peregrine/releases) you want. These
examples pin an exact version to keep the packages in step.

### iOS

Requires iOS 14 or later. In Xcode, add a package dependency with the URL
`https://github.com/peregrinejs/peregrine`, or add it to `Package.swift`:

```swift
.package(url: "https://github.com/peregrinejs/peregrine", exact: "X.Y.Z")
```

### Android

Requires API 24 or later. Add the dependency to your app's `build.gradle`:

```groovy
dependencies {
    implementation 'com.peregrinejs:peregrine:X.Y.Z'
}
```

### Web

```sh
npm install --save-exact @peregrine/web@X.Y.Z
```

Then follow the Quick Tour for
[iOS](https://peregrinejs.com/en/docs/ios/tour) or
[Android](https://peregrinejs.com/en/docs/android/tour).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE)
