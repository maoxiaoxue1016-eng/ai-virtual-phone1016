package app.floatphone.shell

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/** 闹钟落地页：把后台醒来服务拉起来。 */
class WakeAlarmReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent?) {
        if (intent?.action != WakeAlarm.ACTION_WAKE) return
        runCatching { WakeService.start(context) }
    }
}