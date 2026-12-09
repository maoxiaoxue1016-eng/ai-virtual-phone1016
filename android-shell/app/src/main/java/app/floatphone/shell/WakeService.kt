package app.floatphone.shell

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.webkit.CookieManager
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat

/**
 * 后台醒来服务：闹钟响 → 起前台服务 → 服务里挂一个看不见的 WebView 把站点加载起来。
 * 页面自己会把到点的计划补跑掉；跑完这里按最长时限退场，不常驻。
 */
class WakeService : Service() {

    companion object {
        private const val CHANNEL_ID = "shell_wake"
        private const val NOTIF_ID = 72
        /** 最长活多久：够跑完一轮醒来的活，超过就收（页面没响应也不会一直挂着） */
        private const val MAX_ALIVE_MS = 150_000L

        fun start(context: Context) {
            runCatching {
                ContextCompat.startForegroundService(context, Intent(context, WakeService::class.java))
            }
        }
    }

    private val handler = Handler(Looper.getMainLooper())
    private var webView: WebView? = null
    private var wakeLock: PowerManager.WakeLock? = null
    private val shutdown = Runnable { stopSelf() }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        startForeground(NOTIF_ID, buildNotification())
        holdWakeLock()
        handler.postDelayed(shutdown, MAX_ALIVE_MS)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (webView == null) createWebView()
        return START_NOT_STICKY
    }

    @Suppress("SetJavaScriptEnabled")
    private fun createWebView() {
        val view = WebView(this)
        view.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            mediaPlaybackRequiresUserGesture = false
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = "$userAgentString FloatShell/Wake"
        }
        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(view, true)
        view.webViewClient = WebViewClient()
        view.loadUrl(BuildConfig.SITE_URL)
        webView = view
    }

    private fun buildNotification(): Notification {
        if (Build.VERSION.SDK_INT >= 26) {
            val manager = getSystemService(NotificationManager::class.java)
            if (manager?.getNotificationChannel(CHANNEL_ID) == null) {
                manager?.createNotificationChannel(
                    NotificationChannel(CHANNEL_ID, "后台醒来", NotificationManager.IMPORTANCE_LOW),
                )
            }
        }
        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat)
            .setContentTitle("小手机 · 醒来中")
            .setContentText("正在处理到点的安排")
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(open)
            .build()
    }

    private fun holdWakeLock() {
        runCatching {
            val power = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
            wakeLock = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "FloatShell:wake").apply {
                setReferenceCounted(false)
                acquire(MAX_ALIVE_MS + 30_000L)
            }
        }
    }

    override fun onDestroy() {
        handler.removeCallbacks(shutdown)
        runCatching { wakeLock?.release() }
        wakeLock = null
        runCatching {
            webView?.stopLoading()
            webView?.destroy()
        }
        webView = null
        super.onDestroy()
    }
}