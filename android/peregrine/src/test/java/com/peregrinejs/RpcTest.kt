package com.peregrinejs

import android.net.Uri
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.asFlow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonClassDiscriminator
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.shadows.ShadowLog
import kotlin.coroutines.Continuation
import kotlin.coroutines.cancellation.CancellationException
import kotlin.coroutines.resume
import kotlin.coroutines.suspendCoroutine

/**
 * The protocol shared with the web client.
 *
 * The messages are written out in full because released web clients depend on them. See
 * `web/src/AndroidConnection.ts`.
 */
@RunWith(RobolectricTestRunner::class)
class RpcTest {
    @Serializable
    data class Person(val name: String, val age: Int? = null)

    @Serializable
    data class Trip(val name: String, val stops: List<Stop>)

    @Serializable
    data class Stop(val city: String)

    @Serializable
    data class Settings(val name: String?, val volume: Int = 5, val levels: List<Int?> = listOf(1, null))

    @Serializable
    data class Theme(val dark: Boolean)

    @Serializable
    sealed class Shape {
        @Serializable
        @SerialName("circle")
        data class Circle(val radius: Int) : Shape()
    }

    @OptIn(ExperimentalSerializationApi::class)
    @Serializable
    @JsonClassDiscriminator("kind")
    sealed class Animal {
        @Serializable
        @SerialName("dog")
        data class Dog(val legs: Int) : Animal()
    }

    private fun request(json: String) = Request("1", "read", Json.parseToJsonElement(json))

    private fun assertMessages(expected: List<String>, actual: List<String>) {
        val parse = { message: String -> Json.decodeFromString(JsonElement.serializer(), message) }

        assertEquals(expected.map(parse), actual.map(parse))
    }

    /** Asserts what the web client receives after sending one message. */
    private fun assertReply(expected: String, message: String, functions: RemoteFunctions) {
        val app = TestApp(functions = functions)
        val client = app.connect()

        client.send(message)

        assertMessages(listOf(expected), client.received)
    }

    // Connecting

    @Test
    fun `connecting sends a port to the app`() {
        val app = TestApp()

        val response = app.request("https://peregrine/__rpc__/connect/client", origin = "https://app")!!
        app.idle()

        assertEquals(200, response.statusCode)
        assertEquals("https://app", response.responseHeaders["Access-Control-Allow-Origin"])

        val posted = app.shadowWebView.postedMessages.single()
        assertEquals("peregrine:connect:client", posted.message.data)
        assertEquals(1, posted.message.ports?.size)
        assertEquals("https://app/", posted.targetOrigin.toString())
    }

    @Test
    fun `connecting only allows the origin of a remote app`() {
        val app = TestApp(baseUrl = Uri.parse("https://example.com:8080/app/"))

        val response = app.request(
            "https://peregrine/__rpc__/connect/client",
            origin = "https://example.com:8080"
        )!!
        app.idle()

        assertEquals(
            "https://example.com:8080",
            response.responseHeaders["Access-Control-Allow-Origin"]
        )

        val targetOrigin = app.shadowWebView.postedMessages.single().targetOrigin
        assertEquals("https", targetOrigin.scheme)
        assertEquals("example.com:8080", targetOrigin.authority)
    }

    @Test
    fun `each client gets only its own responses and events`() {
        val events = MutableSharedFlow<Event>(extraBufferCapacity = 1)
        val app = TestApp(
            functions = mapOf("ping" to { call -> call.respond("pong") }),
            observables = mapOf("events$" to events),
        )
        val first = app.connect("first")
        val second = app.connect("second")

        first.send("""{"type":"subscribe","id":"1","observable":"events$"}""")
        second.send("""{"type":"invoke","id":"1","function":"ping"}""")
        second.send("""{"type":"unsubscribe","id":"1"}""")
        events.tryEmit(Event(1))
        app.idle()

        assertMessages(listOf("""{"type":"event","id":"1","status":"next","data":1}"""), first.received)
        assertMessages(listOf("""{"type":"response","id":"1","status":"success","data":"pong"}"""), second.received)
    }

    @Test
    fun `disconnecting ends only the subscriptions of that client`() {
        val events = MutableSharedFlow<Event>(extraBufferCapacity = 1)
        val calls = mutableListOf<Call>()
        val app = TestApp(
            functions = mapOf("wait" to { call -> calls += call }),
            observables = mapOf("events$" to events),
        )
        val first = app.connect("first")
        val second = app.connect("second")
        for (client in listOf(first, second)) {
            client.send("""{"type":"subscribe","id":"1","observable":"events$"}""")
        }
        first.send("""{"type":"invoke","id":"2","function":"wait"}""")

        first.send("""{"type":"disconnect","id":"first"}""")
        calls.single().respond()
        events.tryEmit(Event(1))
        app.idle()

        assertEquals(1, events.subscriptionCount.value)
        assertTrue(first.isDisconnected)
        assertFalse(second.isDisconnected)
        assertMessages(emptyList(), first.received)
        assertMessages(listOf("""{"type":"event","id":"1","status":"next","data":1}"""), second.received)
    }

    @Test
    fun `a new page ends the connections of the old page but not its own`() {
        val app = TestApp()
        val old = app.connect("old")
        app.requestPage()
        val new = app.connect("new")
        assertFalse(old.isDisconnected)

        app.showPage()

        assertTrue(old.isDisconnected)
        assertFalse(new.isDisconnected)
    }

    @Test
    fun `a page that is requested but not shown ends no connections`() {
        val app = TestApp()
        val first = app.connect("first")
        app.requestPage()
        val second = app.connect("second")
        app.idle()
        assertFalse(first.isDisconnected)

        app.requestPage()
        app.showPage()

        assertTrue(first.isDisconnected)
        assertTrue(second.isDisconnected)
    }

    @Test
    fun `connecting from another origin keeps the port`() {
        val app = TestApp(functions = mapOf("ping" to { call -> call.respond("pong") }))
        val client = app.connect()

        for (origin in listOf(null, "null", "https://example.com", "http://app", "https://app:8080")) {
            val response = app.request("https://peregrine/__rpc__/connect/client", origin)!!
            app.idle()

            assertEquals("$origin", 400, response.statusCode)
        }

        assertEquals(1, app.shadowWebView.postedMessages.size)
        assertFalse(client.isDisconnected)
        client.send("""{"type":"invoke","id":"1","function":"ping"}""")
        assertMessages(listOf("""{"type":"response","id":"1","status":"success","data":"pong"}"""), client.received)
    }

    @Test
    fun `connecting to a remote app from another origin sends no port`() {
        val app = TestApp(baseUrl = Uri.parse("https://example.com:8080/app/"))

        for (origin in listOf(null, "null", "https://app", "https://example.com")) {
            val response = app.request("https://peregrine/__rpc__/connect/client", origin)!!
            app.idle()

            assertEquals("$origin", 400, response.statusCode)
        }

        assertEquals(0, app.shadowWebView.postedMessages.size)
    }

    @Test
    fun `connecting without an id fails and sends no port`() {
        val app = TestApp()

        for (url in listOf("https://peregrine/__rpc__/connect", "https://peregrine/__rpc__/connect/")) {
            val response = app.request(url, origin = "https://app")!!
            app.idle()

            assertEquals(url, 400, response.statusCode)
            assertEquals(url, "https://app", response.responseHeaders["Access-Control-Allow-Origin"])
        }

        assertEquals(0, app.shadowWebView.postedMessages.size)
    }

    @Test
    fun `an unknown operation is not found`() {
        val response = TestApp()
            .request("https://peregrine/__rpc__/unknown", origin = "https://app")!!

        assertEquals(404, response.statusCode)
        assertEquals("Unknown RPC operation: unknown", response.text)
        assertEquals("https://app", response.responseHeaders["Access-Control-Allow-Origin"])
    }

    @Test
    fun `a missing operation is not found`() {
        val app = TestApp()

        for (url in listOf("https://peregrine/__rpc__", "https://peregrine/__rpc__/")) {
            val response = app.request(url, origin = "https://app")!!

            assertEquals(url, 404, response.statusCode)
            assertEquals(url, "Unknown RPC operation: ", response.text)
            assertEquals(
                url,
                "https://app",
                response.responseHeaders["Access-Control-Allow-Origin"]
            )
        }
    }

    // Functions

    @Test
    fun `a function exchanges text`() = assertReply(
        """{"type":"response","id":"1","status":"success","data":"Hello, \"wörld\" 🤌!"}""",
        """{"type":"invoke","id":"1","function":"greet","data":"\"wörld\" 🤌"}""",
        mapOf("greet" to { call -> call.respond("Hello, ${call.request.text}!") })
    )

    @Test
    fun `a function exchanges serializable objects`() = assertReply(
        """{"type":"response","id":"1","status":"success","data":[{"name":"Ada","age":36},{"name":"Bob"}]}""",
        """{"type":"invoke","id":"1","function":"addBob","data":{"name":"Ada","age":36}}""",
        mapOf("addBob" to { call -> call.respond(listOf(call.request.json(), Person("Bob"))) })
    )

    @Test
    fun `a function receives and responds with a nested object`() {
        val json = """{"name":"Alps","stops":[{"city":"Bern"}]}"""
        var received: Trip? = null

        assertReply(
            """{"type":"response","id":"1","status":"success","data":$json}""",
            """{"type":"invoke","id":"1","function":"echo","data":$json}""",
            mapOf("echo" to { call ->
                val trip = call.request.json<Trip>()
                received = trip
                call.respond(trip)
            })
        )

        assertEquals(Trip("Alps", listOf(Stop("Bern"))), received)
    }

    @Test
    fun `reading JSON does not read text as a number or boolean`() {
        val number = "Expected a number but found text."
        val boolean = "Expected a boolean but found text."
        val reads = listOf<Pair<String, () -> Any?>>(
            number to { request(""""5"""").json<Int>() },
            number to { request(""""5"""").json<Long>() },
            number to { request(""""5.5"""").json<Float>() },
            number to { request(""""5.5"""").json<Double>() },
            number to { request(""""5"""").json<Int?>() },
            number to { request(""""5"""").json<UInt>() },
            number to { request("""["5"]""").json<List<Int>>() },
            number to { request("""{"a":"5"}""").json<Map<String, Int>>() },
            number to { request("""{"name":"Ada","age":"36"}""").json<Person>() },
            number to { request("""{"name":null,"levels":["5"]}""").json<Settings>() },
            number to { request("""[{"name":null,"volume":"5"}]""").json<List<Settings>>() },
            number to { request("""{"type":"circle","radius":"5"}""").json<Shape>() },
            boolean to { request(""""true"""").json<Boolean>() },
            boolean to { request("""{"dark":"true"}""").json<Theme>() },
        )

        for ((message, read) in reads) {
            assertEquals(message, assertThrows(SerializationException::class.java) { read() }.message)
        }
    }

    @Test
    fun `reading JSON of a sealed class fails without its type`() {
        val reads = mapOf(
            """{"radius":5}""" to "Expected an object with the field 'type'.",
            """"circle"""" to "Expected an object with the field 'type'.",
            """{"type":{}}""" to "Expected an object with the field 'type'.",
            """{"type":"star"}""" to "Unknown type 'star'.",
        )

        for ((json, message) in reads) {
            val error = assertThrows(SerializationException::class.java) { request(json).json<Shape>() }

            assertEquals(message, error.message)
        }
    }

    @Test
    fun `reading JSON reads numbers, text and keys that are numbers`() {
        assertEquals(5, request("5").json<Int>())
        assertEquals(5.5, request("5.5").json<Double>(), 0.0)
        assertEquals(5u, request("5").json<UInt>())
        assertEquals("5", request(""""5"""").json<String>())
        assertEquals(true, request("true").json<Boolean>())
        assertEquals(Theme(true), request("""{"dark":true}""").json<Theme>())
        assertEquals(mapOf(5 to "a"), request("""{"5":"a"}""").json<Map<Int, String>>())
        assertEquals(Person("Ada", 36), request("""{"name":"Ada","age":36}""").json<Person>())
        assertEquals(Shape.Circle(5), request("""{"type":"circle","radius":5}""").json<Shape>())
        assertEquals(Animal.Dog(4), request("""{"kind":"dog","legs":4}""").json<Animal>())
    }

    @Test
    fun `reading JSON ignores unknown fields and reads missing optional fields as null`() {
        var settings: Settings? = null

        assertReply(
            """{"type":"response","id":"1","status":"success","data":null}""",
            """{"type":"invoke","id":"1","function":"save","data":{"theme":{"dark":true},"volume":3,"levels":[]}}""",
            mapOf("save" to { call ->
                settings = call.request.json()
                call.respond()
            })
        )

        assertEquals(Settings(name = null, volume = 3, levels = emptyList()), settings)
    }

    @Test
    fun `reading JSON accepts null`() {
        var settings: Settings? = null

        assertReply(
            """{"type":"response","id":"1","status":"success","data":null}""",
            """{"type":"invoke","id":"1","function":"save","data":{"name":null,"volume":3,"levels":[null]}}""",
            mapOf("save" to { call ->
                settings = call.request.json()
                call.respond()
            })
        )

        assertEquals(Settings(name = null, volume = 3, levels = listOf(null)), settings)
    }

    @Test
    fun `writing JSON keeps null in maps and in JSON of the app`() {
        val values = listOf<(Call) -> Unit>(
            { call -> call.respond(mapOf("left" to 1, "right" to null)) },
            { call -> call.respond(Json.parseToJsonElement("""{"left":1,"right":null}""")) },
        )

        for (respond in values) {
            assertReply(
                """{"type":"response","id":"1","status":"success","data":{"left":1,"right":null}}""",
                """{"type":"invoke","id":"1","function":"load"}""",
                mapOf("load" to respond)
            )
        }
    }

    @Test
    fun `writing JSON includes default values and leaves out null fields`() {
        val app = TestApp(
            functions = mapOf("load" to { call -> call.respond(Settings(name = null)) }),
            observables = mapOf("settings$" to flowOf(Event(Settings(name = null)))),
        )
        val client = app.connect()

        client.send("""{"type":"invoke","id":"1","function":"load"}""")
        client.send("""{"type":"subscribe","id":"2","observable":"settings$"}""")

        assertMessages(
            listOf(
                """{"type":"response","id":"1","status":"success","data":{"volume":5,"levels":[1,null]}}""",
                """{"type":"event","id":"2","status":"next","data":{"volume":5,"levels":[1,null]}}""",
                """{"type":"event","id":"2","status":"done","data":null}""",
            ),
            client.received
        )
    }

    @Test
    fun `a function can be called without data and respond without data`() {
        var data: JsonElement? = null

        assertReply(
            """{"type":"response","id":"1","status":"success","data":null}""",
            """{"type":"invoke","id":"1","function":"save"}""",
            mapOf("save" to { call ->
                data = call.request.data
                call.respond()
            })
        )

        assertEquals(JsonNull, data)
    }

    @Test
    fun `text is null only when a function is called without data`() {
        val texts = mapOf(
            """{"type":"invoke","id":"1","function":"save"}""" to null,
            """{"type":"invoke","id":"1","function":"save","data":""}""" to "",
            """{"type":"invoke","id":"1","function":"save","data":null}""" to "null",
            """{"type":"invoke","id":"1","function":"save","data":"null"}""" to "null",
            """{"type":"invoke","id":"1","function":"save","data":5}""" to "5",
            """{"type":"invoke","id":"1","function":"save","data":true}""" to "true",
        )

        for ((message, expected) in texts) {
            var text: String? = "not called"
            val app = TestApp(functions = mapOf("save" to { call -> text = call.request.text }))

            app.connect().send(message)

            assertEquals(message, expected, text)
        }
    }

    @Test
    fun `text is compact JSON when a function is called with an object or array`() {
        val texts = mapOf(
            "{}" to "{}",
            "[]" to "[]",
            """{ "b": [1, 1.50, 1e+21, true, null], "a": { "name": "Ada" } }""" to
                """{"b":[1,1.50,1e+21,true,null],"a":{"name":"Ada"}}""",
            """["\"wörld\" 🤌","\\ / \b\f\n\r\t\u001f",{"\"":"5"}]""" to
                """["\"wörld\" 🤌","\\ / \b\f\n\r\t\u001f",{"\"":"5"}]""",
        )

        for ((data, expected) in texts) {
            var text: String? = "not called"
            val app = TestApp(functions = mapOf("save" to { call -> text = call.request.text }))

            app.connect().send("""{"type":"invoke","id":"1","function":"save","data":$data}""")

            assertEquals(data, expected, text)
        }
    }

    @Test
    fun `a function can fail with a message and code`() = assertReply(
        """{"type":"response","id":"1","status":"error","error":{"message":"No camera","code":"NO_CAMERA"}}""",
        """{"type":"invoke","id":"1","function":"takePhoto"}""",
        mapOf("takePhoto" to { call -> call.fail("No camera", "NO_CAMERA") })
    )

    @Test
    fun `a function can fail without a message and code`() = assertReply(
        """{"type":"response","id":"1","status":"error","error":{"message":"Error"}}""",
        """{"type":"invoke","id":"1","function":"takePhoto"}""",
        mapOf("takePhoto" to { call -> call.fail() })
    )

    @Test
    fun `calling an unknown function fails`() = assertReply(
        """
        {
            "type": "response",
            "id": "1",
            "status": "error",
            "error": {
                "message": "Remote function not found: 'missing'",
                "code": "PEREGRINE_UNKNOWN_FUNCTION"
            }
        }
        """,
        """{"type":"invoke","id":"1","function":"missing"}""",
        mapOf("other" to { call -> call.respond() })
    )

    @Test
    fun `a malformed message with an id fails its call`() {
        val app = TestApp(functions = mapOf("ping" to { call -> call.respond("pong") }))
        val messages = listOf(
            """{"id":"1"}""",
            """{"type":"invoke","id":"1","function":null}""",
            """{"type":"invoke","id":"1","function":2}""",
            """{"type":"invoke","id":"1","function":["ping"]}""",
            """{"type":"invoke","id":"1","function":{"name":"ping"},"data":"text"}""",
        )

        for (message in messages) {
            val client = app.connect()

            client.send(message)
            client.send("""{"type":"invoke","id":"2","function":"ping"}""")

            assertMessages(
                listOf(
                    """
                    {
                        "type": "response",
                        "id": "1",
                        "status": "error",
                        "error": { "message": "Received a malformed request." }
                    }
                    """,
                    """{"type":"response","id":"2","status":"success","data":"pong"}""",
                ),
                client.received
            )
        }
    }

    @Test
    fun `a malformed message without an id is logged and ignored`() {
        val app = TestApp(functions = mapOf("ping" to { call -> call.respond("pong") }))
        val messages = listOf(
            "",
            "nope",
            "{",
            """{"type":"invoke","id":"1","function":"ping"""",
            """{"type":"invoke","id":"1","function":"ping"} nope""",
            """{"id":"\u12""",
            "[".repeat(100_000),
            "null",
            "1",
            "\"text\"",
            """[{"type":"invoke","id":"1","function":"ping"}]""",
            "{}",
            """{"type":"invoke","function":"ping"}""",
            """{"type":"invoke","id":null,"function":"ping"}""",
            """{"type":"invoke","id":1,"function":"ping"}""",
            """{"type":"invoke","id":"","function":"ping"}""",
            """{"type":"invoke","id":["1"],"function":"ping"}""",
            """{"type":"invoke","id":{"value":"1"},"function":"ping"}""",
        )

        for (message in messages) {
            val client = app.connect()
            ShadowLog.clear()

            client.send(message)
            assertEquals(message.take(100), 1, ShadowLog.getLogsForTag("Peregrine").size)

            client.send("""{"type":"invoke","id":"2","function":"ping"}""")
            assertMessages(listOf("""{"type":"response","id":"2","status":"success","data":"pong"}"""), client.received)
        }
    }

    @Test
    fun `a message without text is logged and ignored`() {
        val app = TestApp(functions = mapOf("ping" to { call -> call.respond("pong") }))
        val client = app.connect()
        ShadowLog.clear()

        client.sendWithoutText()
        assertEquals(1, ShadowLog.getLogsForTag("Peregrine").size)

        client.send("""{"type":"invoke","id":"1","function":"ping"}""")
        assertMessages(listOf("""{"type":"response","id":"1","status":"success","data":"pong"}"""), client.received)
    }

    @Test
    fun `a function that throws fails its call and logs the error`() {
        val errors = mapOf(
            IllegalStateException("No camera") to "No camera",
            IllegalStateException() to "Error",
            CancellationException("Stopped") to "Stopped",
            NotImplementedError("Later") to "Later",
        )

        for ((error, message) in errors) {
            ShadowLog.clear()

            assertReply(
                """{"type":"response","id":"1","status":"error","error":{"message":"$message"}}""",
                """{"type":"invoke","id":"1","function":"takePhoto"}""",
                mapOf("takePhoto" to { _ -> throw error })
            )

            assertEquals(error, ShadowLog.getLogsForTag("Peregrine").single().throwable)
        }
    }

    @Test
    fun `a function that throws because of its data fails with a message about it`() {
        val client = TestApp(functions = mapOf("greet" to { call -> call.request.json<Person>() })).connect()

        client.send("""{"type":"invoke","id":"1","function":"greet","data":{}}""")

        val error = Json.parseToJsonElement(client.received.single()).jsonObject.getValue("error").jsonObject
        assertTrue("$error", "'name'" in error.getValue("message").jsonPrimitive.content)
    }

    @Test
    fun `functions can respond later and in any order`() {
        val calls = mutableListOf<Call>()
        val app = TestApp(functions = mapOf("wait" to { call -> calls += call }))
        val client = app.connect()

        client.send("""{"type":"invoke","id":"1","function":"wait"}""")
        client.send("""{"type":"invoke","id":"2","function":"wait"}""")
        assertMessages(emptyList(), client.received)

        calls[1].respond("second")
        calls[0].respond("first")
        app.idle()

        assertMessages(
            listOf(
                """{"type":"response","id":"2","status":"success","data":"second"}""",
                """{"type":"response","id":"1","status":"success","data":"first"}""",
            ),
            client.received
        )
    }

    // Observables

    @Test
    fun `an observable sends its events in order`() {
        val people = MutableSharedFlow<Person?>(extraBufferCapacity = 3)
        val app = TestApp(observables = mapOf("people$" to people.map { Event(it) }))
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"people$"}""")

        people.tryEmit(Person("Ada", 36))
        people.tryEmit(null)
        people.tryEmit(Person("Bob"))
        app.idle()

        assertMessages(
            listOf(
                """{"type":"event","id":"1","status":"next","data":{"name":"Ada","age":36}}""",
                """{"type":"event","id":"1","status":"next","data":null}""",
                """{"type":"event","id":"1","status":"next","data":{"name":"Bob"}}""",
            ),
            client.received
        )
    }

    @Test
    fun `an observable is collected only while the web app is subscribed`() {
        val count = MutableStateFlow(5)
        val app = TestApp(observables = mapOf("count$" to count.map { Event(it) }))
        val client = app.connect()
        assertEquals(0, count.subscriptionCount.value)

        client.send("""{"type":"subscribe","id":"1","observable":"count$"}""")
        client.send("""{"type":"subscribe","id":"2","observable":"count$"}""")
        assertEquals(2, count.subscriptionCount.value)

        client.send("""{"type":"unsubscribe","id":"1"}""")
        client.send("""{"type":"unsubscribe","id":"unknown"}""")
        assertEquals(1, count.subscriptionCount.value)

        count.value = 6
        app.idle()
        assertMessages(
            listOf(
                """{"type":"event","id":"1","status":"next","data":5}""",
                """{"type":"event","id":"2","status":"next","data":5}""",
                """{"type":"event","id":"2","status":"next","data":6}""",
            ),
            client.received
        )
    }

    @Test
    fun `each subscription gets current and replayed events and restarts cold flows`() {
        val state = MutableStateFlow(1)
        val replayed = MutableSharedFlow<Int>(replay = 1).apply { tryEmit(1) }
        val app = TestApp(
            observables = mapOf("state$" to state, "replayed$" to replayed, "cold$" to flowOf(1, 2))
                .mapValues { (_, flow) -> flow.map { Event(it) } }
        )
        val client = app.connect()

        client.send("""{"type":"subscribe","id":"1","observable":"state$"}""")
        client.send("""{"type":"subscribe","id":"2","observable":"replayed$"}""")
        client.send("""{"type":"subscribe","id":"3","observable":"cold$"}""")
        client.send("""{"type":"subscribe","id":"4","observable":"cold$"}""")

        assertMessages(
            listOf(
                """{"type":"event","id":"1","status":"next","data":1}""",
                """{"type":"event","id":"2","status":"next","data":1}""",
                """{"type":"event","id":"3","status":"next","data":1}""",
                """{"type":"event","id":"3","status":"next","data":2}""",
                """{"type":"event","id":"3","status":"done","data":null}""",
                """{"type":"event","id":"4","status":"next","data":1}""",
                """{"type":"event","id":"4","status":"next","data":2}""",
                """{"type":"event","id":"4","status":"done","data":null}""",
            ),
            client.received
        )
    }

    @Test
    fun `a subscription gets events from a function called after it`() {
        val events = MutableSharedFlow<Event>(extraBufferCapacity = 1)
        val app = TestApp(
            functions = mapOf("scan" to { call -> events.tryEmit(Event("code")); call.respond() }),
            observables = mapOf("scans$" to events),
        )
        val client = app.connect()

        client.send("""{"type":"subscribe","id":"1","observable":"scans$"}""", """{"type":"invoke","id":"2","function":"scan"}""")

        assertMessages(
            listOf(
                """{"type":"response","id":"2","status":"success","data":null}""",
                """{"type":"event","id":"1","status":"next","data":"code"}""",
            ),
            client.received
        )
    }

    @Test
    fun `an observable that fails sends and logs the error`() {
        val failing = flow {
            emit(Event(1))
            error("Broken")
        }
        val client = TestApp(observables = mapOf("events$" to failing)).connect()
        ShadowLog.clear()

        client.send("""{"type":"subscribe","id":"1","observable":"events$"}""")

        assertMessages(
            listOf(
                """{"type":"event","id":"1","status":"next","data":1}""",
                """{"type":"event","id":"1","status":"error","error":{"message":"Broken"}}""",
            ),
            client.received
        )
        assertEquals("Broken", ShadowLog.getLogsForTag("Peregrine").single().throwable.message)
    }

    @Test
    fun `an observable that times out or fails without a message sends an error`() {
        val client = TestApp(
            observables = mapOf(
                "slow$" to flow { withTimeout(0) { emit(Event(1)) } },
                "failing$" to flow { throw IllegalStateException() },
            )
        ).connect()

        client.send("""{"type":"subscribe","id":"1","observable":"slow$"}""")
        client.send("""{"type":"subscribe","id":"2","observable":"failing$"}""")

        assertMessages(
            listOf(
                """{"type":"event","id":"1","status":"error","error":{"message":"Timed out immediately"}}""",
                """{"type":"event","id":"2","status":"error","error":{"message":"Error"}}""",
            ),
            client.received
        )
    }

    @Test
    fun `subscribing to an unknown observable fails`() {
        val client = TestApp().connect()

        client.send("""{"type":"subscribe","id":"1","observable":"nope$"}""")

        assertMessages(
            listOf(
                """
                {"type":"event","id":"1","status":"error",
                 "error":{"message":"Observable not found: 'nope$'","code":"PEREGRINE_UNKNOWN_OBSERVABLE"}}
                """
            ),
            client.received
        )
    }

    @Test
    fun `subscribing without a valid name fails`() {
        for (message in listOf(
            """{"type":"subscribe","id":"1"}""",
            """{"type":"subscribe","id":"1","observable":null}""",
            """{"type":"subscribe","id":"1","observable":2}""",
        )) {
            val client = TestApp().connect()

            client.send(message)

            assertMessages(
                listOf(
                    """
                    {"type":"event","id":"1","status":"error",
                     "error":{"message":"Observable not found: ''","code":"PEREGRINE_UNKNOWN_OBSERVABLE"}}
                    """
                ),
                client.received
            )
        }
    }

    @Test
    fun `an observable that ignores cancellation sends nothing after unsubscribing`() {
        val waiting = mutableListOf<Continuation<Unit>>()
        val events = listOf(Event(1)).asFlow().onEach { suspendCoroutine { waiting += it } }
        val app = TestApp(observables = mapOf("events$" to events))
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"events$"}""")
        client.send("""{"type":"unsubscribe","id":"1"}""")

        waiting.single().resume(Unit)
        app.idle()

        assertMessages(emptyList(), client.received)
    }

    @Test
    fun `observables are no longer collected once the activity is destroyed`() {
        val events = MutableSharedFlow<Event>()
        val app = TestApp(observables = mapOf("events$" to events))
        val client = app.connect()
        client.send("""{"type":"subscribe","id":"1","observable":"events$"}""")
        assertEquals(1, events.subscriptionCount.value)

        app.controller.pause().stop().destroy()
        app.idle()

        assertEquals(0, events.subscriptionCount.value)
        assertTrue(client.isDisconnected)
    }

    @Test
    fun `an observable name must end with a dollar sign`() {
        val app = TestApp(observables = mapOf("count" to MutableSharedFlow()))

        assertThrows(IllegalArgumentException::class.java) {
            app.request("https://peregrine/__rpc__/connect/client", origin = "https://app")
        }
    }
}
