# Peregrine for Android

Peregrine for Android is a native container for hybrid apps. It runs a web app in a `WebView` and lets it call native functions and observe native events.

## Installation

Peregrine is available on [Maven Central](https://central.sonatype.com/artifact/com.peregrinejs/peregrine) and requires `minSdk` 24 or higher.

```groovy
dependencies {
    implementation 'com.peregrinejs:peregrine:<version>'

    // Peregrine's API uses types from these libraries
    implementation 'androidx.appcompat:appcompat:1.6.1'
    implementation 'androidx.webkit:webkit:1.7.0'
    implementation 'org.jetbrains.kotlinx:kotlinx-coroutines-core:1.7.1'
    implementation 'org.jetbrains.kotlinx:kotlinx-serialization-json:1.5.1'
}
```

## Usage

Configure a `WebFrame` and display it with a `WebFrameFragment`. The page lives as long as the frame, so keep the frame in a `ViewModel`. This example loads the web app in `src/main/assets/www/`:

```kotlin
import android.app.Application
import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.ViewModelProvider
import com.peregrinejs.Event
import com.peregrinejs.WebFrame
import com.peregrinejs.WebFrameFragment
import com.peregrinejs.ext.uri
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.map

class MainViewModel(application: Application) : AndroidViewModel(application) {
    private val count = MutableStateFlow(0)

    val frame = WebFrame(
        application,
        WebFrame.Configuration(
            baseUrl = application.assets.uri("www"),
            functions = mapOf(
                "greet" to { call -> call.respond("Hello, ${call.request.text}!") },
                "increment" to { call ->
                    count.value += 1
                    call.respond()
                },
            ),
            observables = mapOf(
                "count$" to count.map { Event(it) },
            ),
        ),
    )

    init {
        // Ends the page when the activity is finished
        addCloseable(frame)
    }
}

class MainActivity : AppCompatActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // The fragment may have been restored, in which case it needs its frame again
        val fragment = supportFragmentManager.findFragmentById(android.R.id.content) as? WebFrameFragment
            ?: WebFrameFragment().also {
                supportFragmentManager.beginTransaction().add(android.R.id.content, it).commit()
            }

        fragment.frame = ViewModelProvider(this)[MainViewModel::class.java].frame
    }
}
```

The page keeps running until you call `frame.close()`, whether a fragment shows it or not. When the fragment's view is made again, such as on rotation or a switch to dark mode, the page is as the user left it. While no fragment shows it, the page is hidden: `document.visibilityState` is `hidden` and timers slow down. If several fragments show one frame, the one that showed it last has the page.

Functions and observables must not hold the activity, because the frame outlives it.

- **`baseUrl`**: use `assets.uri(...)` to load the web app bundled into your app. Use a remote URL only for development, such as a local dev server. It requires the `INTERNET` permission.
- **`functions`**: each function receives a `Call`. Read the input with `call.request.text`, `call.request.json<T>()` or `call.request.data`, then finish with `call.respond(...)` or `call.fail(message, code)`.
- **`observables`**: each observable is a `Flow<Event>`. Names must end with a dollar sign (`$`). Use a `StateFlow` to start each loop with the latest value.
- **`pathHandlers`**: optional `WebViewAssetLoader.PathHandler`s, served to the web view under `https://peregrine/__user__/`.

Debug builds of your app let you inspect the web content with Chrome DevTools; release builds do not.

Links that navigate away from the current page are opened with an `ACTION_VIEW` intent instead of in the web view.

The system back button goes back in the history of your web app, and leaves the app from the first page.

## Development

Run these from the `android/` directory with `ANDROID_HOME` set:

```sh
./gradlew check
./gradlew build
```

The version comes from the `GITHUB_REF_NAME` environment variable, which is the release tag (such as `1.2.3`) in CI. Otherwise it is `0.0.0-local`, which cannot be published to a remote repository.

## License

[MIT](LICENSE)
