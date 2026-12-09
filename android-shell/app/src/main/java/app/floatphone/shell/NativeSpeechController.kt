package app.floatphone.shell

import android.content.Context
import android.content.Intent
import android.os.Bundle
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.webkit.WebView
import org.json.JSONObject

/**
 * One-shot Android system speech recognition for WebView calls.
 * The web layer starts one utterance, receives partial/final text through JS,
 * and starts a new session when the call returns to idle.
 */
class NativeSpeechController(
    private val context: Context,
    private val webView: WebView,
) {
    companion object {
        fun isSupported(context: Context): Boolean =
            runCatching { SpeechRecognizer.isRecognitionAvailable(context) }.getOrDefault(false)
    }

    private var recognizer: SpeechRecognizer? = null
    private var callbackId: String? = null
    private var finalSent = false
    private var endSent = false
    private var cancelled = false
    private var stopRequested = false

    fun start(callbackId: String) {
        cancelInternal()
        this.callbackId = callbackId
        finalSent = false
        endSent = false
        cancelled = false
        stopRequested = false

        if (!isSupported(context)) {
            deliverError(callbackId, "unavailable", "This phone does not provide speech recognition")
            release()
            return
        }

        val created = runCatching { SpeechRecognizer.createSpeechRecognizer(context) }.getOrNull()
        if (created == null) {
            deliverError(callbackId, "unavailable", "Speech recognition could not start")
            release()
            return
        }

        recognizer = created
        created.setRecognitionListener(listener)
        val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, "zh-CN")
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, context.packageName)
        }
        runCatching { created.startListening(intent) }.onFailure {
            deliverError(callbackId, "start-failed", it.message ?: "Speech recognition failed to start")
            release()
        }
    }

    fun stop() {
        if (stopRequested) return
        stopRequested = true
        runCatching { recognizer?.stopListening() }
    }

    fun cancel() {
        cancelled = true
        cancelInternal()
    }

    fun destroy() {
        cancelled = true
        cancelInternal()
    }

    fun deliverError(callbackId: String, code: String, message: String) {
        dispatch(callbackId, JSONObject().apply {
            put("type", "error")
            put("code", code)
            put("message", message)
        })
    }

    private fun cancelInternal() {
        cancelled = true
        val previous = callbackId
        callbackId = null
        if (previous != null && !endSent) deliverEnd(previous)
        recognizer?.setRecognitionListener(null)
        runCatching { recognizer?.cancel() }
        runCatching { recognizer?.destroy() }
        recognizer = null
    }

    private fun release() {
        callbackId = null
        recognizer?.setRecognitionListener(null)
        runCatching { recognizer?.destroy() }
        recognizer = null
    }

    private fun firstText(bundle: Bundle?): String =
        bundle?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)?.firstOrNull()?.trim().orEmpty()

    private fun finish(id: String) {
        if (endSent) return
        endSent = true
        callbackId = null
        deliverEnd(id)
        recognizer?.setRecognitionListener(null)
        runCatching { recognizer?.destroy() }
        recognizer = null
    }

    private fun deliverEnd(id: String) {
        dispatch(id, JSONObject().put("type", "end"))
    }

    private fun dispatch(id: String, payload: JSONObject) {
        val script = "window.__AndroidSpeechResult&&window.__AndroidSpeechResult(" +
            JSONObject.quote(id) + "," + JSONObject.quote(payload.toString()) + ")"
        webView.post { runCatching { webView.evaluateJavascript(script, null) } }
    }

    private val listener = object : RecognitionListener {
        override fun onReadyForSpeech(params: Bundle?) {
            val id = callbackId ?: return
            if (cancelled) return
            dispatch(id, JSONObject().put("type", "ready"))
        }

        override fun onBeginningOfSpeech() {
            val id = callbackId ?: return
            if (cancelled) return
            dispatch(id, JSONObject().put("type", "begin"))
        }

        override fun onRmsChanged(rmsdB: Float) = Unit
        override fun onBufferReceived(buffer: ByteArray?) = Unit

        override fun onEndOfSpeech() {
            val id = callbackId ?: return
            if (cancelled) return
            dispatch(id, JSONObject().put("type", "endOfSpeech"))
        }

        override fun onError(error: Int) {
            val id = callbackId ?: return
            if (cancelled) return
            if (stopRequested && (error == SpeechRecognizer.ERROR_CLIENT || error == SpeechRecognizer.ERROR_SPEECH_TIMEOUT)) {
                finish(id)
                return
            }
            when (error) {
                SpeechRecognizer.ERROR_NO_MATCH,
                SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                    dispatch(id, JSONObject().put("type", "no-speech"))
                }
                SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                    deliverError(id, "not-allowed", "Microphone permission was denied")
                }
                SpeechRecognizer.ERROR_NETWORK,
                SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> {
                    deliverError(id, "network", "Speech recognition needs a network connection")
                }
                SpeechRecognizer.ERROR_AUDIO -> {
                    deliverError(id, "audio", "Unable to capture the microphone")
                }
                SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                    deliverError(id, "busy", "Speech recognition is busy")
                }
                else -> {
                    deliverError(id, "recognizer", "Speech recognition error $error")
                }
            }
            finish(id)
        }

        override fun onResults(results: Bundle?) {
            val id = callbackId ?: return
            if (cancelled) return
            val text = firstText(results)
            finalSent = true
            dispatch(id, JSONObject().apply {
                put("type", "final")
                put("text", text)
            })
            finish(id)
        }

        override fun onPartialResults(partialResults: Bundle?) {
            val id = callbackId ?: return
            if (cancelled || finalSent) return
            val text = firstText(partialResults)
            if (text.isNotEmpty()) {
                dispatch(id, JSONObject().apply {
                    put("type", "partial")
                    put("text", text)
                })
            }
        }

        override fun onEvent(eventType: Int, params: Bundle?) = Unit
    }
}
