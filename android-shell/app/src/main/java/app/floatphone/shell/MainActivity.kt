package app.floatphone.shell

import android.Manifest
import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.webkit.CookieManager
import android.webkit.DownloadListener
import android.webkit.JavascriptInterface
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.view.ViewGroup
import android.widget.Toast
import org.json.JSONObject
import java.util.concurrent.CountDownLatch
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat

/**
 * Float 小手机安卓壳：全屏 WebView 直接加载线上站点。
 * 网页每次部署即时生效，本壳只负责原生能力（推送长连接、文件上下行、外链）。
 */
class MainActivity : AppCompatActivity() {

    companion object {
        val SITE_URL: String = BuildConfig.SITE_URL
        const val VERSION = "1.0.0"
        /** 来电接听等场景的站内深链（必须以 SITE_URL 开头，否则忽略） */
        const val EXTRA_OPEN_URL = "open_url"
    }

    private lateinit var webView: WebView
    private lateinit var ble: BleController
    private lateinit var fileBridge: FileBridge
    private lateinit var nativeSpeech: NativeSpeechController
    private lateinit var nativeRecorder: NativeRecorder
    private lateinit var doubaoVoice: DoubaoVoiceClient
    private var pendingNativeSpeechCallbackId: String? = null
    private var pendingRecordCallbackId: String? = null
    private var pendingDoubaoConfig: JSONObject? = null
    private var filePathCallback: ValueCallback<Array<Uri>>? = null
    private val browserExecutor: ExecutorService = Executors.newSingleThreadExecutor()

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val callback = filePathCallback ?: return@registerForActivityResult
        filePathCallback = null
        val data = result.data?.data
        callback.onReceiveValue(if (data != null) arrayOf(data) else emptyArray())
    }

    // 蓝牙授权：网页侧调 bleConnect() 时若还没授权，先弹系统授权框，拿到后自动接着连。
    private val blePermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        if (BleController.hasPermissions(this)) {
            Thread { runCatching { ble.connect() } }.start()
        }
    }
    private val notifPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) PushService.start(this)
    }

    private val nativeSpeechPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val id = pendingNativeSpeechCallbackId
        pendingNativeSpeechCallbackId = null
        if (id == null) return@registerForActivityResult
        if (granted) {
            nativeSpeech.start(id)
        } else {
            nativeSpeech.deliverError(id, "not-allowed", "Microphone permission was denied")
        }
    }

    private val recorderPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val id = pendingRecordCallbackId
        pendingRecordCallbackId = null
        if (id == null) return@registerForActivityResult
        if (granted) {
            runOnUiThread { nativeRecorder.start(id) }
        } else {
            nativeRecorder.deliverError(id, "not-allowed", "Microphone permission was denied")
        }
    }

    private val doubaoPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val cfg = pendingDoubaoConfig
        pendingDoubaoConfig = null
        if (cfg == null) return@registerForActivityResult
        if (granted) {
            runOnUiThread { doubaoVoice.start(cfg) }
        } else {
            doubaoVoice.reportError("not-allowed", "Microphone permission was denied")
        }
    }

    // 网页侧 getUserMedia（通话按住说话、语音条录音、视频通话摄像头）触发的
    // WebView 权限请求：先要系统运行时权限，拿到后再转授给页面。
    // 不实现 onPermissionRequest 时 WebView 会静默拒绝，页面永远拿不到麦克风。
    private var pendingWebPermissionRequest: android.webkit.PermissionRequest? = null

    private val webPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { _ ->
        val request = pendingWebPermissionRequest ?: return@registerForActivityResult
        pendingWebPermissionRequest = null
        val granted = request.resources.filter { resource ->
            webResourcePermissions(resource).all {
                ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED
            }
        }
        if (granted.isEmpty()) request.deny() else request.grant(granted.toTypedArray())
    }

    private fun webResourcePermissions(resource: String): List<String> = when (resource) {
        android.webkit.PermissionRequest.RESOURCE_AUDIO_CAPTURE -> listOf(Manifest.permission.RECORD_AUDIO)
        android.webkit.PermissionRequest.RESOURCE_VIDEO_CAPTURE -> listOf(Manifest.permission.CAMERA)
        else -> emptyList()
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, true)
        // 音量键默认调媒体流：WebView 里的语音条/TTS 都走媒体流播放，
        // 不设的话短音频没在播时按键调的是铃声，用户感觉"音量键无效、声音巨大"
        volumeControlStream = AudioManager.STREAM_MUSIC

        webView = WebView(this)
        ble = BleController(this)
        fileBridge = FileBridge(this)
        nativeSpeech = NativeSpeechController(this, webView)
        nativeRecorder = NativeRecorder(webView)
        doubaoVoice = DoubaoVoiceClient(this, webView)
        setContentView(webView)

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            allowFileAccess = false
            userAgentString = "$userAgentString FloatShell/$VERSION"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, false)

        webView.addJavascriptInterface(ShellBridge(), "AndroidShell")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val url = request.url
                val scheme = url.scheme ?: return false
                // 站内导航留在壳里；http(s) 外链和自定义协议（shortcuts:// 等）交给系统
                if (scheme == "http" || scheme == "https") {
                    if (url.host == Uri.parse(SITE_URL).host) return false
                    return runCatching {
                        startActivity(Intent(Intent.ACTION_VIEW, url)); true
                    }.getOrDefault(true)
                }
                return runCatching {
                    startActivity(Intent(Intent.ACTION_VIEW, url)); true
                }.getOrDefault(true)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onPermissionRequest(request: android.webkit.PermissionRequest) {
                val supported = request.resources.filter { webResourcePermissions(it).isNotEmpty() }
                if (supported.isEmpty()) { request.deny(); return }
                val missing = supported.flatMap { webResourcePermissions(it) }
                    .distinct()
                    .filter { ContextCompat.checkSelfPermission(this@MainActivity, it) != PackageManager.PERMISSION_GRANTED }
                if (missing.isEmpty()) { request.grant(supported.toTypedArray()); return }
                if (pendingWebPermissionRequest != null) { request.deny(); return }
                pendingWebPermissionRequest = request
                webPermissionLauncher.launch(missing.toTypedArray())
            }

            override fun onShowFileChooser(
                view: WebView,
                callback: ValueCallback<Array<Uri>>,
                params: FileChooserParams,
            ): Boolean {
                filePathCallback?.onReceiveValue(emptyArray())
                filePathCallback = callback
                return runCatching {
                    fileChooserLauncher.launch(params.createIntent()); true
                }.getOrElse {
                    filePathCallback = null; false
                }
            }
        }

        // 备份导出等下载：交给系统下载管理器，落到公共下载目录
        webView.setDownloadListener(DownloadListener { url, userAgent, contentDisposition, mimeType, _ ->
            runCatching {
                if (url.startsWith("blob:") || url.startsWith("data:")) {
                    // blob/data 由页面内 JS 触发的 a[download] 处理；提示用户等待
                    Toast.makeText(this, "正在导出…", Toast.LENGTH_SHORT).show()
                    return@DownloadListener
                }
                val request = DownloadManager.Request(Uri.parse(url)).apply {
                    addRequestHeader("User-Agent", userAgent)
                    addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url) ?: "")
                    setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                    setDestinationInExternalPublicDir(
                        Environment.DIRECTORY_DOWNLOADS,
                        android.webkit.URLUtil.guessFileName(url, contentDisposition, mimeType),
                    )
                }
                (getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager).enqueue(request)
                Toast.makeText(this, "已开始下载到「下载」目录", Toast.LENGTH_SHORT).show()
            }
        })

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (webView.canGoBack()) webView.goBack() else moveTaskToBack(true)
            }
        })

        // 冷启动带深链（如来电接听）直接加载目标；否则加载首页
        webView.loadUrl(consumeOpenUrl(intent) ?: SITE_URL)
        ensurePushService()
    }

    /** singleTask：App 已在运行时（如全屏来电页接听）通过 onNewIntent 送达深链 */
    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        val target = consumeOpenUrl(intent) ?: return
        // SPA 已加载：loadUrl 到同页 hash 只触发 hashchange，不会整页重载
        webView.loadUrl(target)
    }

    private fun consumeOpenUrl(intent: Intent?): String? {
        val target = intent?.getStringExtra(EXTRA_OPEN_URL) ?: return null
        intent.removeExtra(EXTRA_OPEN_URL)
        return target.takeIf { it.startsWith(SITE_URL) }
    }

    private fun ensurePushService() {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
        } else {
            PushService.start(this)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        InAppBrowserHost.handleActivityResult(requestCode, resultCode, data)
    }

    /** 内置浏览器：确保覆盖层已挂到当前 Activity 的根布局。 */
    private fun ensureBrowserHost(): InAppBrowserHost? {
        if (InAppBrowserHost.getInstance() == null) InAppBrowserHost.create()
        val host = InAppBrowserHost.getInstance() ?: return null
        if (host.isAttached()) return host
        val root = window.decorView as? ViewGroup ?: return null
        var ok = false
        val latch = CountDownLatch(1)
        runOnUiThread {
            ok = runCatching { host.attach(root) }.getOrDefault(false)
            latch.countDown()
        }
        latch.await(5, TimeUnit.SECONDS)
        return if (ok) host else null
    }

    /** 把浏览器命令的结果异步送回网页（不能同步等 evaluateJavascript，会与 JS 线程互等）。 */
    private fun deliverBrowserResult(callbackId: String, json: String) {
        if (callbackId.isEmpty()) return
        val idLit = org.json.JSONObject.quote(callbackId)
        val jsonLit = org.json.JSONObject.quote(json)
        webView.post {
            webView.evaluateJavascript(
                "window.__AndroidShellBrowserResult&&window.__AndroidShellBrowserResult($idLit,$jsonLit)",
                null,
            )
        }
    }

    private fun runBrowserCommand(method: String, args: org.json.JSONObject): String {
        if (method == "isOpen") {
            val open = InAppBrowserHost.getInstance()?.isAttached() == true
            return "{\"ok\":true,\"open\":$open}"
        }
        if (method == "close") {
            InAppBrowserHost.getInstance()?.detach()
            return "{\"ok\":true}"
        }
        val host = ensureBrowserHost() ?: return "{\"ok\":false,\"error\":\"browser_not_attached\"}"
        return when (method) {
            "open" -> { host.open(args.optString("url")); "{\"ok\":true}" }
            "navigate" -> host.navigate(args.optString("url"))
            "snapshot" -> host.snapshot()
            "screenshot" -> host.screenshot()
            "click" -> host.click(args.optString("ref"))
            "type" -> host.type(args.optString("ref"), args.optString("text"))
            "back" -> host.back()
            "forward" -> host.forward()
            "scroll" -> host.scroll(args.optString("direction"))
            "evaluate" -> host.evaluate(args.optString("js"))
            "uploadFile" -> host.uploadFile()
            "getState" -> host.getState()
            else -> "{\"ok\":false,\"error\":\"unknown_method\"}"
        }
    }

    override fun onDestroy() {
        runCatching { nativeSpeech.destroy() }
        runCatching { nativeRecorder.cancel() }
        runCatching { doubaoVoice.stop() }
        runCatching { browserExecutor.shutdownNow() }
        CookieManager.getInstance().flush()
        webView.destroy()
        super.onDestroy()
    }

    /** 暴露给网页的原生桥（网页侧可用 window.AndroidShell 特性检测壳环境）。 */
    inner class ShellBridge {
        @JavascriptInterface
        fun getVersion(): String = VERSION

        // Native Android speech recognition for voice/video calls.
        // One utterance per call; the web layer starts the next one when idle.
        @JavascriptInterface
        fun speechSupported(): Boolean = NativeSpeechController.isSupported(this@MainActivity)

        @JavascriptInterface
        fun speechStart(callbackId: String?): Boolean {
            val id = callbackId?.trim().orEmpty()
            if (id.isEmpty()) return false
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO,
                    ) != PackageManager.PERMISSION_GRANTED
                ) {
                    val previous = pendingNativeSpeechCallbackId
                    if (previous != null && previous != id) {
                        nativeSpeech.deliverError(previous, "cancelled", "Speech session was replaced")
                    }
                    pendingNativeSpeechCallbackId = id
                    runCatching {
                        nativeSpeechPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }.onFailure {
                        pendingNativeSpeechCallbackId = null
                        nativeSpeech.deliverError(id, "not-allowed", it.message ?: "Unable to request microphone permission")
                    }
                } else {
                    nativeSpeech.start(id)
                }
            }
            return true
        }

        @JavascriptInterface
        fun speechStop() {
            runOnUiThread { nativeSpeech.stop() }
        }

        @JavascriptInterface
        fun speechCancel() {
            runOnUiThread { nativeSpeech.cancel() }
        }

        // Native PCM recorder fallback: some WebViews (notably Huawei ArkWeb)
        // refuse getUserMedia even when the app holds RECORD_AUDIO.
        @JavascriptInterface
        fun recordSupported(): Boolean = true

        @JavascriptInterface
        fun micPermissionGranted(): Boolean = ContextCompat.checkSelfPermission(
            this@MainActivity,
            Manifest.permission.RECORD_AUDIO,
        ) == PackageManager.PERMISSION_GRANTED

        @JavascriptInterface
        fun recordStart(callbackId: String?): Boolean {
            val id = callbackId?.trim().orEmpty()
            if (id.isEmpty()) return false
            runOnUiThread {
                if (!micPermissionGranted()) {
                    val previous = pendingRecordCallbackId
                    if (previous != null && previous != id) {
                        nativeRecorder.deliverError(previous, "cancelled", "Recording session was replaced")
                    }
                    pendingRecordCallbackId = id
                    runCatching {
                        recorderPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }.onFailure {
                        pendingRecordCallbackId = null
                        nativeRecorder.deliverError(id, "not-allowed", it.message ?: "Unable to request microphone permission")
                    }
                } else {
                    nativeRecorder.start(id)
                }
            }
            return true
        }

        @JavascriptInterface
        fun recordStop() {
            Thread { runCatching { nativeRecorder.stop() } }.start()
        }

        @JavascriptInterface
        fun recordCancel() {
            Thread { runCatching { nativeRecorder.cancel() } }.start()
        }

        // Doubao realtime voice: native mic + speaker + WebSocket (no proxy needed).
        @JavascriptInterface
        fun doubaoVoiceSupported(): Boolean = true

        @JavascriptInterface
        fun doubaoVoiceStart(configJson: String?): Boolean {
            val raw = configJson?.trim().orEmpty()
            if (raw.isEmpty()) return false
            val cfg = runCatching { JSONObject(raw) }.getOrNull() ?: return false
            runOnUiThread {
                if (ContextCompat.checkSelfPermission(
                        this@MainActivity,
                        Manifest.permission.RECORD_AUDIO,
                    ) != PackageManager.PERMISSION_GRANTED
                ) {
                    pendingDoubaoConfig = cfg
                    runCatching {
                        doubaoPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
                    }.onFailure {
                        pendingDoubaoConfig = null
                        doubaoVoice.reportError("not-allowed", it.message ?: "Unable to request microphone permission")
                    }
                } else {
                    doubaoVoice.start(cfg)
                }
            }
            return true
        }

        @JavascriptInterface
        fun doubaoVoiceSpeak(text: String?) {
            runOnUiThread { doubaoVoice.speak(text ?: "") }
        }

        @JavascriptInterface
        fun doubaoVoiceCancelSpeech() {
            runOnUiThread { doubaoVoice.cancelSpeech() }
        }

        @JavascriptInterface
        fun doubaoVoiceSetMic(enabled: Boolean) {
            runOnUiThread { doubaoVoice.setMic(enabled) }
        }

        @JavascriptInterface
        fun doubaoVoiceStop() {
            runOnUiThread { doubaoVoice.stop() }
        }

        // ── 本机数据快照（防止系统/清理软件把 WebView 的本地库清空后一无所有）──
        // 存在 App 私有 files 目录，和网页的 IndexedDB 分开放；即使网页数据被系统回收，
        // 下次启动还能把设置、云端配置、角色卡这些恢复回来。

        @JavascriptInterface
        fun snapshotSave(json: String?): Boolean {
            return runCatching {
                val dir = filesDir
                val tmp = java.io.File(dir, "ai-phone-kv-snapshot.json.tmp")
                val dst = java.io.File(dir, "ai-phone-kv-snapshot.json")
                tmp.writeText(json ?: "")
                if (dst.exists()) dst.delete()
                tmp.renameTo(dst)
            }.getOrDefault(false)
        }

        @JavascriptInterface
        fun snapshotLoad(): String = runCatching {
            val f = java.io.File(filesDir, "ai-phone-kv-snapshot.json")
            if (f.exists()) f.readText() else ""
        }.getOrDefault("")

        @JavascriptInterface
        fun snapshotSavedAt(): Long = runCatching {
            val f = java.io.File(filesDir, "ai-phone-kv-snapshot.json")
            if (f.exists()) f.lastModified() else 0L
        }.getOrDefault(0L)

        // ── 同一份快照再存一份到「下载/小手机」──
        // 手机管家「清除数据」会把 App 私有目录一起清掉；下载目录里的这份不受影响，
        // 只要没被手动删除，重装/清数据后也能把设置和云端配置补回来。

        private val externalSnapshotName = "小手机-自动备份.json"

        private fun externalSnapshotRelativePath(): String =
            "${android.os.Environment.DIRECTORY_DOWNLOADS}/小手机"

        @JavascriptInterface
        fun snapshotSaveExternal(json: String?): Boolean {
            val content = json ?: return false
            return runCatching {
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    val resolver = contentResolver
                    val collection = android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI
                    val relPath = externalSnapshotRelativePath()
                    val selection = "${android.provider.MediaStore.Downloads.DISPLAY_NAME}=? AND ${android.provider.MediaStore.Downloads.RELATIVE_PATH}=?"
                    var uri: android.net.Uri? = null
                    resolver.query(
                        collection,
                        arrayOf(android.provider.MediaStore.Downloads._ID),
                        selection,
                        arrayOf(externalSnapshotName, "$relPath/"),
                        null,
                    )?.use { cursor ->
                        if (cursor.moveToFirst()) {
                            uri = android.content.ContentUris.withAppendedId(collection, cursor.getLong(0))
                        }
                    }
                    if (uri == null) {
                        val values = android.content.ContentValues().apply {
                            put(android.provider.MediaStore.Downloads.DISPLAY_NAME, externalSnapshotName)
                            put(android.provider.MediaStore.Downloads.MIME_TYPE, "application/json")
                            put(android.provider.MediaStore.Downloads.RELATIVE_PATH, relPath)
                        }
                        uri = resolver.insert(collection, values)
                    }
                    val target = uri ?: return false
                    resolver.openOutputStream(target, "wt")?.use { it.write(content.toByteArray()) } ?: return false
                    true
                } else {
                    val dir = java.io.File(
                        android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS),
                        "小手机",
                    )
                    if (!dir.exists()) dir.mkdirs()
                    java.io.File(dir, externalSnapshotName).writeText(content)
                    true
                }
            }.getOrDefault(false)
        }

        @JavascriptInterface
        fun snapshotLoadExternal(): String {
            return runCatching {
                if (android.os.Build.VERSION.SDK_INT >= 29) {
                    val resolver = contentResolver
                    val collection = android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI
                    val selection = "${android.provider.MediaStore.Downloads.DISPLAY_NAME}=? AND ${android.provider.MediaStore.Downloads.RELATIVE_PATH}=?"
                    var uri: android.net.Uri? = null
                    resolver.query(
                        collection,
                        arrayOf(android.provider.MediaStore.Downloads._ID),
                        selection,
                        arrayOf(externalSnapshotName, "${externalSnapshotRelativePath()}/"),
                        null,
                    )?.use { cursor ->
                        if (cursor.moveToFirst()) {
                            uri = android.content.ContentUris.withAppendedId(collection, cursor.getLong(0))
                        }
                    }
                    val target = uri ?: return ""
                    resolver.openInputStream(target)?.bufferedReader()?.use { it.readText() } ?: ""
                } else {
                    val dir = java.io.File(
                        android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS),
                        "小手机",
                    )
                    val f = java.io.File(dir, externalSnapshotName)
                    if (f.exists()) f.readText() else ""
                }
            }.getOrDefault("")
        }

        /** 打开本应用的系统设置页（引导用户关电池限制、开自启动）。 */
        @JavascriptInterface
        fun openAppSettings() {
            runCatching {
                startActivity(
                    Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:$packageName"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }

        /** 请求忽略电池优化（保活关键一步）。 */
        @SuppressLint("BatteryLife")
        @JavascriptInterface
        fun requestIgnoreBatteryOptimization() {
            runCatching {
                startActivity(
                    Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:$packageName"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }
        // ── 蓝牙直连（含羞抱春）──────────────────────────────
        // 网页层只负责「发哪串字节、隔多久」，连接与定时播放都在原生侧，
        // 页面切到后台被节流也不影响正在跑的编排。

        @JavascriptInterface
        fun bleStatus(): String = ble.statusJson()

        @JavascriptInterface
        fun bleHasPermission(): Boolean = BleController.hasPermissions(this@MainActivity)

        /** 返回 true 表示已授权并开始连接；false 表示已弹出授权框，授权后会自动接着连。 */
        @JavascriptInterface
        fun bleConnect(address: String?): Boolean {
            if (!BleController.hasPermissions(this@MainActivity)) {
                val missing = BleController.requiredPermissions()
                runOnUiThread { blePermissionLauncher.launch(missing) }
                return false
            }
            val target = (address ?: "").trim().ifEmpty { BleController.DEFAULT_ADDRESS }
            Thread { runCatching { ble.connect(target) } }.start()
            return true
        }

        @JavascriptInterface
        fun bleDisconnect() {
            ble.disconnect()
        }

        @JavascriptInterface
        fun bleSend(hex: String?): Boolean = ble.send((hex ?: "").trim())

        @JavascriptInterface
        fun blePlay(stepsJson: String?, loopCount: Int): Boolean =
            ble.play(stepsJson ?: "[]", loopCount)

        @JavascriptInterface
        fun bleStopPlay() {
            ble.stopPlay()
        }

        // ── 后台醒来（定时醒来的原生部分）──────────────────
        // 网页算好「下一次几点醒」，这里交给系统闹钟；到点由 WakeService 把页面
        // 在后台拉起来跑一轮，App 没开、锁屏、被切后台都算数。

        @JavascriptInterface
        fun wakeAt(atMs: Double) {
            if (atMs <= 0) return
            WakeAlarm.schedule(this@MainActivity, atMs.toLong())
        }

        @JavascriptInterface
        fun wakeCancel() {
            WakeAlarm.cancel(this@MainActivity)
        }
        // ── 文件（角色的硬盘）────────────────────────────────
        // 根目录：/sdcard/Android/data/app.floatphone.shell/files/小手机
        // 这个目录 App 一定能读写，不用额外授权；导出到「下载/小手机」走系统接口，
        // 用户用文件管理器能直接看到。

        @JavascriptInterface
        fun fileInfo(): String = fileBridge.info()
        @JavascriptInterface
        fun fileSharedReady(): String = fileBridge.sharedReady()

        /** 跳到「所有文件访问」授权页，让对方打开后就能读写整台手机的存储。 */
        @JavascriptInterface
        fun fileRequestShared() {
            if (Build.VERSION.SDK_INT < 30) return
            runCatching {
                startActivity(
                    Intent(
                        Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                        Uri.parse("package:$packageName"),
                    ).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }

        @JavascriptInterface
        fun fileList(path: String?): String = fileBridge.list(path ?: "")

        @JavascriptInterface
        fun fileRead(path: String?): String = fileBridge.read(path ?: "")

        @JavascriptInterface
        fun fileWrite(path: String?, content: String?): String =
            fileBridge.write(path ?: "", content ?: "")

        @JavascriptInterface
        fun fileDelete(path: String?): String = fileBridge.delete(path ?: "")

        @JavascriptInterface
        fun fileExport(name: String?, content: String?): String =
            fileBridge.exportToDownloads(name ?: "", content ?: "")

        // ── 命令行（App 自身权限）─────────────────────────────
        // 能跑 sh 脚本和系统自带工具（ls/cat/find 等）；
        // am / pm / input 这类要 shell 用户的命令得等 Shizuku 桥。

        @JavascriptInterface
        fun shellExec(command: String?, timeoutMs: Int): String =
            ShellRunner.exec(command ?: "", timeoutMs.toLong().coerceIn(1000, 120_000))

        // ── Shizuku（shell 用户：am / pm / input / settings）──────────
        // 需要用户在手机上启动 Shizuku，并在弹窗里允许「小手机」。

        @JavascriptInterface
        fun shizukuStatus(): String = ShizukuShell.status()

        @JavascriptInterface
        fun shizukuRequest(): String {
            // JavascriptInterface 的回调不在主线程，Shizuku 授权窗口必须回主线程弹。
            return runCatching {
                var result = ""
                val latch = java.util.concurrent.CountDownLatch(1)
                runOnUiThread {
                    result = ShizukuShell.requestPermission()
                    latch.countDown()
                }
                latch.await(10, java.util.concurrent.TimeUnit.SECONDS)
                result.ifBlank { JsonUtil.error("授权请求超时，请再点一次") }
            }.getOrElse { JsonUtil.error(it.message ?: "发起授权失败") }
        }

        @JavascriptInterface
        fun shizukuExec(command: String?, timeoutMs: Int): String =
            ShizukuShell.exec(command ?: "", timeoutMs.toLong())

        // ── 内置 Ubuntu（proot，和星潮同款）──────────────────
        // 全在本机跑：python3 / apt / node / ffmpeg，不经过任何云端。
        // 第一次调用会在后台解压 rootfs，约 2-3 分钟。

        @JavascriptInterface
        fun linuxExec(command: String?, timeoutMs: Int): String =
            LinuxTerminal.exec(this@MainActivity, command ?: "", timeoutMs.toLong())

        @JavascriptInterface
        fun linuxStatus(): String = LinuxTerminal.status(this@MainActivity)

        @JavascriptInterface
        fun linuxInstall() {
            LinuxTerminal.ensureInstalled(this@MainActivity)
        }

        // ── 手机控制（无障碍：看屏幕 + 动手）──────────────────
        // 必须在系统设置 → 无障碍 → 「小手机·手机控制」里手动打开。

        @JavascriptInterface
        fun deviceReady(): Boolean = DeviceControlService.isReady()

        /** 跳到系统「无障碍」设置页，方便用户自己打开开关。 */
        @JavascriptInterface
        fun deviceOpenSettings() {
            runCatching {
                startActivity(
                    Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
        }

        private fun dc(): DeviceControlService? = DeviceControlService.service()

        private fun dcError(): String =
            JsonUtil.error("手机控制没开：去 系统设置 → 无障碍 → 「小手机·手机控制」打开，再回来试")

        @JavascriptInterface
        fun deviceSnapshot(limit: Int): String = dc()?.snapshotJson(limit) ?: dcError()

        @JavascriptInterface
        fun deviceClickText(text: String?, occurrence: Int): String =
            dc()?.clickTextJson(text ?: "", occurrence) ?: dcError()

        @JavascriptInterface
        fun deviceTap(x: Double, y: Double): String =
            dc()?.tapJson(x.toFloat(), y.toFloat()) ?: dcError()

        @JavascriptInterface
        fun deviceLongPress(x: Double, y: Double, durationMs: Int): String =
            dc()?.longPressJson(x.toFloat(), y.toFloat(), durationMs.toLong().coerceIn(100, 10_000)) ?: dcError()

        @JavascriptInterface
        fun deviceSwipe(x1: Double, y1: Double, x2: Double, y2: Double, durationMs: Int): String =
            dc()?.swipeJson(
                x1.toFloat(), y1.toFloat(), x2.toFloat(), y2.toFloat(),
                durationMs.toLong().coerceIn(50, 10_000),
            ) ?: dcError()

        @JavascriptInterface
        fun deviceSetText(text: String?): String = dc()?.setTextJson(text ?: "") ?: dcError()

        @JavascriptInterface
        fun deviceGlobalAction(action: String?): String = dc()?.globalActionJson(action ?: "") ?: dcError()

        @JavascriptInterface
        fun deviceOpenApp(target: String?): String = dc()?.openAppJson(target ?: "") ?: dcError()

        @JavascriptInterface
        fun deviceScreenshot(): String = dc()?.screenshotJson() ?: dcError()

        @JavascriptInterface
        fun deviceCurrentPackage(): String = dc()?.currentPackageJson() ?: dcError()

        // ── 内置浏览器（角色逛真实网页：小红书等）────────────
        /** 异步入口：立即返回，结果通过 window.__AndroidShellBrowserResult(id, json) 回传。 */
        @JavascriptInterface
        fun browserCall(method: String?, argsJson: String?, callbackId: String?) {
            val name = (method ?: "").trim()
            val cb = (callbackId ?: "").trim()
            val args = runCatching { org.json.JSONObject(argsJson ?: "{}") }.getOrDefault(org.json.JSONObject())
            browserExecutor.execute {
                val result = runCatching { runBrowserCommand(name, args) }
                    .getOrElse { err ->
                        val msg = org.json.JSONObject.quote(err.message ?: "browser_failed")
                        "{\"ok\":false,\"error\":$msg}"
                    }
                deliverBrowserResult(cb, result)
            }
        }
    }
}
