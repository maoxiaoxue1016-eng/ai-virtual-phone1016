package app.floatphone.shell

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.AudioTrack
import android.media.MediaRecorder
import android.media.audiofx.AcousticEchoCanceler
import android.util.Base64
import android.webkit.WebView
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import kotlin.concurrent.thread

/**
 * Doubao (Volcengine) Seeduplex realtime voice: native microphone + playback + WebSocket.
 * The WebView only exchanges JSON events; audio never goes through JS.
 */
class DoubaoVoiceClient(private val context: Context, private val webView: WebView) {

    companion object {
        private const val WS_URL = "wss://openspeech.bytedance.com/api/v3/duplex/realtime/dialogue"
        private const val IN_RATE = 16000
        private const val OUT_RATE = 24000
        private const val FRAME_BYTES = 640
    }

    private val http = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .pingInterval(20, TimeUnit.SECONDS)
        .build()

    private var socket: WebSocket? = null
    private var apiKey = ""
    private var voice = "S_hOek4snn2"
    private var model = "1.2.6.1"
    private var instructions = ""

    private var record: AudioRecord? = null
    private var micThread: Thread? = null
    @Volatile private var running = false
    @Volatile private var micEnabled = true
    private var echoCanceler: AcousticEchoCanceler? = null

    private var track: AudioTrack? = null
    private var playbackThread: Thread? = null
    private val audioQueue = LinkedBlockingQueue<ByteArray>()
    private val flushMarker = ByteArray(0)
    private val endMarker = ByteArray(1)
    @Volatile private var ownSpeech = false
    @Volatile private var alive = false

    private var eventSeq = 0
    private fun nextEventId(): String { eventSeq += 1; return "e$eventSeq" }

    @Synchronized
    fun start(config: JSONObject) {
        stop()
        val key = config.optString("apiKey").trim()
        if (key.isEmpty()) { emit("error") { put("code", "no-key"); put("message", "missing Doubao API key") }; return }
        apiKey = key
        voice = config.optString("voice").ifBlank { "S_hOek4snn2" }
        model = config.optString("model").ifBlank { "1.2.6.1" }
        instructions = config.optString("instructions")
        ownSpeech = false
        micEnabled = true
        alive = true

        val request = Request.Builder().url(WS_URL).addHeader("X-Api-Key", apiKey).build()
        socket = http.newWebSocket(request, listener)
        startPlayback()
    }

    @Synchronized
    fun stop() {
        alive = false
        running = false
        ownSpeech = false
        runCatching { socket?.send(JSONObject().put("type", "session.close").toString()) }
        runCatching { socket?.close(1000, "bye") }
        socket = null
        runCatching { micThread?.join(600) }
        micThread = null
        runCatching { record?.stop() }
        runCatching { record?.release() }
        record = null
        runCatching { echoCanceler?.release() }
        echoCanceler = null
        audioQueue.clear()
        audioQueue.offer(endMarker)
        runCatching { playbackThread?.join(600) }
        playbackThread = null
        runCatching { track?.stop() }
        runCatching { track?.release() }
        track = null
    }

    /** User tapped the mic to mute/unmute. */
    fun setMic(enabled: Boolean) {
        if (micEnabled == enabled) return
        micEnabled = enabled
        val ws = socket ?: return
        val type = if (enabled) "input_audio_unmute.commit" else "input_audio_mute.commit"
        runCatching { ws.send(JSONObject().put("type", type).put("event_id", nextEventId()).toString()) }
    }

    /** Speak exactly this text: cancel any model reply, then synthesize our own line. */
    fun speak(text: String) {
        val ws = socket ?: return
        val clean = text.trim()
        if (clean.isEmpty()) return
        ownSpeech = true
        clearPlayback()
        thread(name = "doubao-speak", isDaemon = true) {
            runCatching {
                ws.send(JSONObject().put("type", "response.cancel").put("event_id", nextEventId()).toString())
                Thread.sleep(150)
            }
            runCatching {
                val speech = JSONObject()
                    .put("type", "speech_text_buffer.commit")
                    .put("event_id", nextEventId())
                    .put("text", clean)
                ws.send(speech.toString())
            }
        }
    }

    fun reportError(code: String, message: String) {
        emit("error") { put("code", code); put("message", message) }
    }

    fun cancelSpeech() {
        ownSpeech = false
        clearPlayback()
        runCatching { socket?.send(JSONObject().put("type", "response.cancel").put("event_id", nextEventId()).toString()) }
        emit("speak-end")
    }

    // ---------------------------------------------------------------- websocket

    private val listener = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            socket = webSocket
            runCatching { webSocket.send(buildSessionCreate().toString()) }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            runCatching { handleEvent(JSONObject(text)) }
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            if (!alive) return
            alive = false
            emit("error") {
                put("code", "ws-" + (response?.code ?: 0))
                put("message", t.message ?: "connection failed")
            }
            emit("closed")
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            if (!alive) return
            alive = false
            emit("closed")
        }
    }

    private fun buildSessionCreate(): JSONObject {
        val input = JSONObject()
            .put("format", JSONObject().put("type", "pcm").put("rate", IN_RATE))
        val output = JSONObject()
            .put("format", JSONObject().put("type", "pcm_s16le").put("rate", OUT_RATE))
            .put("voice", voice)
        val audio = JSONObject().put("input", input).put("output", output)
        val session = JSONObject()
            .put("model", model)
            .put("audio", audio)
            .put("tools", JSONArray())
        if (instructions.isNotBlank()) session.put("instructions", instructions)
        return JSONObject()
            .put("type", "session.create")
            .put("event_id", nextEventId())
            .put("session", session)
    }

    private fun handleEvent(event: JSONObject) {
        when (val type = event.optString("type")) {
            "session.created" -> {
                emit("ready") {
                    val id = event.optJSONObject("session")?.optString("id").orEmpty()
                    put("sessionId", id)
                }
                startMic()
            }
            "conversation.item.input_audio_transcription.started" -> {
                interruptPlayback()
                emit("speech-start")
            }
            "conversation.item.input_audio_transcription.delta" -> {
                val text = textOf(event)
                if (text.isNotEmpty()) emit("speech-partial") { put("text", text) }
            }
            "conversation.item.input_audio_transcription.completed" -> {
                val text = textOf(event)
                emit("speech-final") { put("text", text) }
                if (!ownSpeech) {
                    runCatching { socket?.send(JSONObject().put("type", "response.cancel").put("event_id", nextEventId()).toString()) }
                }
            }
            "conversation.item.input_audio_transcription.failed" -> {
                emit("error") {
                    put("code", "asr");
                    put("message", textOf(event).ifBlank { "speech recognition failed" })
                }
            }
            "response.output_text.delta" -> {
                if (!ownSpeech) {
                    runCatching { socket?.send(JSONObject().put("type", "response.cancel").put("event_id", nextEventId()).toString()) }
                }
            }
            "response.output_audio.started" -> {
                if (ownSpeech) {
                    emit("speak-start")
                } else {
                    runCatching { socket?.send(JSONObject().put("type", "response.cancel").put("event_id", nextEventId()).toString()) }
                    clearPlayback()
                }
            }
            "response.output_audio.delta" -> {
                if (ownSpeech) {
                    val b64 = event.optString("delta").ifBlank { event.optString("audio") }
                    if (b64.isNotEmpty()) {
                        runCatching { audioQueue.offer(Base64.decode(b64, Base64.DEFAULT)) }
                    }
                }
            }
            "response.output_audio.done" -> {
                if (ownSpeech) {
                    ownSpeech = false
                    audioQueue.offer(endMarker)
                }
            }
            "error" -> {
                val err = event.optJSONObject("error")
                emit("error") {
                    put("code", err?.optInt("code") ?: event.optInt("code"))
                    put("message", err?.optString("message") ?: event.optString("message"))
                }
            }
            else -> {
                if (type.startsWith("response.output_audio") || type == "session.closed") Unit
            }
        }
    }

    private fun textOf(event: JSONObject): String {
        val direct = event.optString("text").ifBlank { event.optString("delta") }.ifBlank { event.optString("transcript") }
        if (direct.isNotBlank()) return direct.trim()
        val item = event.optJSONObject("item") ?: return ""
        val content = item.optJSONArray("content") ?: return ""
        val out = StringBuilder()
        for (i in 0 until content.length()) {
            val part = content.optJSONObject(i) ?: continue
            out.append(part.optString("text"))
        }
        return out.toString().trim()
    }

    // ---------------------------------------------------------------- audio in

    private fun startMic() {
        if (running) return
        val minBuffer = AudioRecord.getMinBufferSize(IN_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT)
        if (minBuffer <= 0) {
            emit("error") { put("code", "mic"); put("message", "cannot open microphone") }
            return
        }
        val recordSize = maxOf(minBuffer * 2, FRAME_BYTES * 20)
        val rec = runCatching {
            AudioRecord(
                MediaRecorder.AudioSource.VOICE_COMMUNICATION,
                IN_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                recordSize,
            )
        }.getOrNull()
        if (rec == null || rec.state != AudioRecord.STATE_INITIALIZED) {
            runCatching { rec?.release() }
            emit("error") { put("code", "mic"); put("message", "microphone could not start") }
            return
        }
        record = rec
        runCatching {
            if (AcousticEchoCanceler.isAvailable()) {
                echoCanceler = AcousticEchoCanceler.create(rec.audioSessionId)
                echoCanceler?.enabled = true
            }
        }
        running = true
        runCatching { rec.startRecording() }.onFailure {
            running = false
            emit("error") { put("code", "mic"); put("message", it.message ?: "microphone could not start") }
            return
        }
        micThread = thread(name = "doubao-mic", isDaemon = true) {
            val frame = ByteArray(FRAME_BYTES)
            var filled = 0
            while (running) {
                val read = runCatching { rec.read(frame, filled, FRAME_BYTES - filled) }.getOrDefault(-1)
                if (read < 0) break
                if (read == 0) continue
                filled += read
                if (filled == FRAME_BYTES) {
                    if (micEnabled) sendAudioFrame(frame)
                    filled = 0
                }
            }
        }
    }

    private fun sendAudioFrame(frame: ByteArray) {
        val ws = socket ?: return
        runCatching {
            val payload = JSONObject()
                .put("type", "input_audio_buffer.append")
                .put("event_id", nextEventId())
                .put("audio", Base64.encodeToString(frame, Base64.NO_WRAP))
            ws.send(payload.toString())
        }
    }

    // ---------------------------------------------------------------- audio out

    private fun startPlayback() {
        if (track != null) return
        val minBuffer = AudioTrack.getMinBufferSize(OUT_RATE, AudioFormat.CHANNEL_OUT_MONO, AudioFormat.ENCODING_PCM_16BIT)
        val out = runCatching {
            AudioTrack.Builder()
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                        .build(),
                )
                .setAudioFormat(
                    AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(OUT_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build(),
                )
                .setBufferSizeInBytes(maxOf(minBuffer * 2, OUT_RATE))
                .setTransferMode(AudioTrack.MODE_STREAM)
                .build()
        }.getOrNull()
        if (out == null) {
            emit("error") { put("code", "speaker"); put("message", "cannot open speaker") }
            return
        }
        track = out
        runCatching { out.play() }
        playbackThread = thread(name = "doubao-speaker", isDaemon = true) {
            while (true) {
                val chunk = runCatching { audioQueue.take() }.getOrNull() ?: break
                if (chunk === endMarker) {
                    emit("speak-end")
                    continue
                }
                if (chunk === flushMarker) {
                    runCatching { out.pause(); out.flush(); out.play() }
                    continue
                }
                if (chunk.isEmpty()) continue
                var offset = 0
                while (offset < chunk.size) {
                    val written = runCatching { out.write(chunk, offset, chunk.size - offset) }.getOrDefault(-1)
                    if (written <= 0) break
                    offset += written
                }
            }
        }
    }

    private fun clearPlayback() {
        audioQueue.clear()
        audioQueue.offer(flushMarker)
    }

    private fun interruptPlayback() {
        val wasSpeaking = ownSpeech
        if (ownSpeech) {
            ownSpeech = false
            runCatching { socket?.send(JSONObject().put("type", "response.cancel").put("event_id", nextEventId()).toString()) }
        }
        clearPlayback()
        if (wasSpeaking) emit("speak-end")
    }

    // ---------------------------------------------------------------- js bridge

    private fun emit(type: String, extra: JSONObject.() -> Unit = {}) {
        val payload = JSONObject().put("type", type)
        payload.extra()
        val script = "window.__DoubaoVoiceEvent&&window.__DoubaoVoiceEvent(" + JSONObject.quote(payload.toString()) + ")"
        webView.post { runCatching { webView.evaluateJavascript(script, null) } }
    }
}
