package app.floatphone.shell

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import android.util.Base64
import android.webkit.WebView
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import kotlin.concurrent.thread

/**
 * Native PCM recorder for WebView pages whose getUserMedia is blocked or missing.
 *
 * Records 16 kHz / mono / 16-bit PCM, wraps it in a WAV container, and streams it
 * back to the page as base64 chunks (Binder and evaluateJavascript both dislike
 * multi-megabyte single strings). The page assembles the chunks into a Blob and
 * sends it to the same cloud STT endpoint it already uses.
 */
class NativeRecorder(private val webView: WebView) {

    companion object {
        private const val SAMPLE_RATE = 16000
        private const val CHUNK_BYTES = 72_000 // 96 KB after base64
        private const val MAX_SECONDS = 180
    }

    private var audioRecord: AudioRecord? = null
    private var worker: Thread? = null
    private var callbackId: String? = null
    private var running = false
    private var cancelled = false
    private var pcm = ByteArrayOutputStream()

    @Synchronized
    fun start(id: String) {
        cancelInternal()
        callbackId = id
        cancelled = false
        pcm = ByteArrayOutputStream()

        val minBuffer = AudioRecord.getMinBufferSize(
            SAMPLE_RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
        )
        if (minBuffer <= 0) {
            deliverError(id, "unavailable", "This phone cannot record audio")
            return
        }
        val bufferSize = maxOf(minBuffer * 2, 8192)
        val record = runCatching {
            AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT,
                bufferSize,
            )
        }.getOrNull()
        if (record == null || record.state != AudioRecord.STATE_INITIALIZED) {
            runCatching { record?.release() }
            deliverError(id, "unavailable", "Microphone could not be opened")
            return
        }

        audioRecord = record
        running = true
        runCatching { record.startRecording() }.onFailure {
            running = false
            audioRecord = null
            runCatching { record.release() }
            deliverError(id, "audio", it.message ?: "Microphone could not start")
            return
        }

        worker = thread(name = "float-native-recorder", isDaemon = true) {
            val buffer = ByteArray(bufferSize)
            val startedAt = System.currentTimeMillis()
            while (running) {
                val read = runCatching { record.read(buffer, 0, buffer.size) }.getOrDefault(-1)
                if (read > 0) {
                    pcm.write(buffer, 0, read)
                } else if (read < 0) {
                    break
                }
                if (System.currentTimeMillis() - startedAt > MAX_SECONDS * 1000L) break
            }
            finishInternal()
        }
    }

    @Synchronized
    fun stop() {
        if (!running) return
        running = false
        runCatching { audioRecord?.stop() }
        runCatching { worker?.join(1500) }
        finishInternal()
    }

    @Synchronized
    fun cancel() {
        cancelled = true
        cancelInternal()
    }

    private fun cancelInternal() {
        running = false
        runCatching { audioRecord?.stop() }
        runCatching { worker?.join(800) }
        runCatching { audioRecord?.release() }
        audioRecord = null
        worker = null
        pcm = ByteArrayOutputStream()
        callbackId = null
    }

    @Synchronized
    private fun finishInternal() {
        val id = callbackId ?: return
        callbackId = null
        running = false
        runCatching { audioRecord?.stop() }
        runCatching { audioRecord?.release() }
        audioRecord = null
        worker = null

        val data = pcm.toByteArray()
        pcm = ByteArrayOutputStream()
        if (cancelled) return
        if (data.isEmpty()) {
            deliverError(id, "empty", "No audio was captured")
            return
        }

        val wav = wrapWav(data)
        val encoded = Base64.encodeToString(wav, Base64.NO_WRAP)
        var offset = 0
        var index = 0
        while (offset < encoded.length) {
            val end = minOf(offset + CHUNK_BYTES, encoded.length)
            dispatch(id, JSONObject().apply {
                put("type", "chunk")
                put("index", index)
                put("data", encoded.substring(offset, end))
            })
            offset = end
            index += 1
        }
        dispatch(id, JSONObject().apply {
            put("type", "done")
            put("chunks", index)
            put("mime", "audio/wav")
            put("durationMs", (data.size / 2) * 1000L / SAMPLE_RATE)
        })
    }

    private fun wrapWav(pcm: ByteArray): ByteArray {
        val out = ByteArrayOutputStream(44 + pcm.size)
        val byteRate = SAMPLE_RATE * 2
        fun writeInt(value: Int) {
            out.write(value and 0xFF)
            out.write((value shr 8) and 0xFF)
            out.write((value shr 16) and 0xFF)
            out.write((value shr 24) and 0xFF)
        }
        fun writeShort(value: Int) {
            out.write(value and 0xFF)
            out.write((value shr 8) and 0xFF)
        }
        out.write("RIFF".toByteArray())
        writeInt(36 + pcm.size)
        out.write("WAVE".toByteArray())
        out.write("fmt ".toByteArray())
        writeInt(16)
        writeShort(1)
        writeShort(1)
        writeInt(SAMPLE_RATE)
        writeInt(byteRate)
        writeShort(2)
        writeShort(16)
        out.write("data".toByteArray())
        writeInt(pcm.size)
        out.write(pcm)
        return out.toByteArray()
    }

    fun deliverError(id: String, code: String, message: String) {
        dispatch(id, JSONObject().apply {
            put("type", "error")
            put("code", code)
            put("message", message)
        })
    }

    private fun dispatch(id: String, payload: JSONObject) {
        val script = "window.__AndroidRecorderResult&&window.__AndroidRecorderResult(" +
            JSONObject.quote(id) + "," + JSONObject.quote(payload.toString()) + ")"
        webView.post { runCatching { webView.evaluateJavascript(script, null) } }
    }
}
