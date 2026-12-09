package app.floatphone.shell

import android.app.AlarmManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.os.Build

/**
 * 原生闹钟：把「下一次该醒的时间」交给系统。
 * 网页只管算时间，到点由系统叫醒壳 —— 这样 App 被切后台、锁屏、甚至被清掉，
 * 只要闹钟到了，壳都能把页面在后台拉起来跑一轮。
 */
object WakeAlarm {

    const val ACTION_WAKE = "app.floatphone.shell.WAKE"
    private const val REQUEST_CODE = 7131

    fun schedule(context: Context, atMs: Long) {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        val target = atMs.coerceAtLeast(System.currentTimeMillis() + 3_000)
        runCatching {
            if (Build.VERSION.SDK_INT >= 31 && !manager.canScheduleExactAlarms()) {
                // 没给「精确闹钟」权限时退一步：不精确，但也不用用户额外授权
                manager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, target, pending(context))
            } else if (Build.VERSION.SDK_INT >= 23) {
                manager.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, target, pending(context))
            } else {
                @Suppress("DEPRECATION")
                manager.setExact(AlarmManager.RTC_WAKEUP, target, pending(context))
            }
        }.onFailure { error ->
            android.util.Log.w("WakeAlarm", "定闹钟失败: ${error.message}")
        }
    }

    fun cancel(context: Context) {
        val manager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
        runCatching { manager.cancel(pending(context)) }
    }

    private fun pending(context: Context): PendingIntent {
        val intent = Intent(context, WakeAlarmReceiver::class.java).setAction(ACTION_WAKE)
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        return PendingIntent.getBroadcast(context, REQUEST_CODE, intent, flags)
    }
}