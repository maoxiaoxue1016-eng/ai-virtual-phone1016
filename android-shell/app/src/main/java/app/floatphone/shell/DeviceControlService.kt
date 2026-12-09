package app.floatphone.shell

import android.accessibilityservice.AccessibilityService
import android.accessibilityservice.GestureDescription
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Path
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 手机控制：无障碍服务。
 *
 * 干的是 OP 那两件事——「看屏幕」和「动手」：
 *   · 读当前界面的文字和可点元素
 *   · 按文字点、按坐标点、滑动、长按、输入文字、返回/主页/最近
 *   · 打开任意 App、截图
 *
 * 必须在系统设置里手动开启「小手机·手机控制」这个无障碍服务，App 自己开不了。
 */
class DeviceControlService : AccessibilityService() {

    companion object {
        @Volatile private var instance: DeviceControlService? = null
        fun isReady(): Boolean = instance != null
        fun service(): DeviceControlService? = instance
    }

    private val mainHandler = Handler(Looper.getMainLooper())

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // 不需要实时监听，全部按需读取当前界面
    }

    override fun onInterrupt() {
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    // ── 看屏幕 ─────────────────────────────────────────

    fun snapshotJson(limit: Int = 120): String {
        val root = rootInActiveWindow ?: return JsonUtil.error("读不到当前界面（无障碍没开，或这个界面禁止读取）")
        val lines = StringBuilder()
        var count = 0
        var guard = 0
        val queue = ArrayDeque<Pair<AccessibilityNodeInfo, Int>>()
        queue.add(root to 0)
        lines.append("[")
        while (queue.isNotEmpty() && count < limit.coerceIn(5, 200) && guard < 1200) {
            guard += 1
            val pair = queue.removeFirst()
            val node = pair.first
            val depth = pair.second
            if (depth > 14) continue
            val text = node.text?.toString()?.trim().orEmpty()
            val desc = node.contentDescription?.toString()?.trim().orEmpty()
            val id = node.viewIdResourceName.orEmpty().substringAfterLast('/')
            if (text.isNotEmpty() || desc.isNotEmpty() || node.isClickable) {
                if (count > 0) lines.append(",")
                lines.append("{\"text\":").append(JsonUtil.quote(text.take(120)))
                lines.append(",\"desc\":").append(JsonUtil.quote(desc.take(120)))
                lines.append(",\"id\":").append(JsonUtil.quote(id.take(80)))
                lines.append(",\"cls\":").append(JsonUtil.quote((node.className?.toString() ?: "").substringAfterLast('.')))
                lines.append(",\"clickable\":").append(node.isClickable)
                lines.append(",\"editable\":").append(node.isEditable)
                lines.append(",\"bounds\":").append(JsonUtil.quote(rectOf(node)))
                lines.append("}")
                count += 1
            }
            for (index in 0 until node.childCount) {
                val child = runCatching { node.getChild(index) }.getOrNull() ?: continue
                queue.add(child to depth + 1)
            }
        }
        lines.append("]")
        val pkg = root.packageName?.toString().orEmpty()
        return JsonUtil.ok("\"package\":${JsonUtil.quote(pkg)},\"count\":$count,\"nodes\":$lines")
    }

    // ── 动手 ───────────────────────────────────────────

    fun clickTextJson(text: String, occurrence: Int): String {
        val query = text.trim()
        if (query.isEmpty()) return JsonUtil.error("要点的文字是空的")
        val root = rootInActiveWindow ?: return JsonUtil.error("读不到当前界面")
        val matches = ArrayList<AccessibilityNodeInfo>()
        collectMatches(root, query, matches, 0)
        if (matches.isEmpty()) return JsonUtil.error("屏幕上没有「$query」")
        val index = occurrence.coerceIn(0, matches.size - 1)
        var target: AccessibilityNodeInfo? = matches[index]
        var guard = 0
        while (target != null && !target.isClickable && guard < 6) {
            target = target.parent
            guard += 1
        }
        val clicked = runCatching {
            target?.performAction(AccessibilityNodeInfo.ACTION_CLICK) == true
        }.getOrDefault(false)
        return if (clicked) JsonUtil.ok("\"matched\":${matches.size},\"index\":$index")
        else JsonUtil.error("找到了「$query」但点不动（控件不可点，试试按坐标点）")
    }

    fun tapJson(x: Float, y: Float): String {
        val path = Path().apply { moveTo(x, y) }
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, 60L))
            .build()
        return dispatch(gesture, "点 ($x,$y)")
    }

    fun longPressJson(x: Float, y: Float, durationMs: Long): String {
        val path = Path().apply { moveTo(x, y) }
        val duration = durationMs.coerceIn(300L, 5_000L)
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, duration))
            .build()
        return dispatch(gesture, "长按 ($x,$y)")
    }

    fun swipeJson(x1: Float, y1: Float, x2: Float, y2: Float, durationMs: Long): String {
        val path = Path().apply {
            moveTo(x1, y1)
            lineTo(x2, y2)
        }
        val duration = durationMs.coerceIn(80L, 4_000L)
        val gesture = GestureDescription.Builder()
            .addStroke(GestureDescription.StrokeDescription(path, 0L, duration))
            .build()
        return dispatch(gesture, "滑动")
    }

    fun setTextJson(text: String): String {
        val root = rootInActiveWindow ?: return JsonUtil.error("读不到当前界面")
        val node = findEditable(root, 0) ?: return JsonUtil.error("没找到输入框（先点一下输入框再输入）")
        node.performAction(AccessibilityNodeInfo.ACTION_FOCUS)
        val args = Bundle().apply {
            putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text)
        }
        val done = runCatching { node.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args) }.getOrDefault(false)
        return if (done) JsonUtil.ok("\"length\":${text.length}") else JsonUtil.error("输入失败（个别输入框要用系统输入法）")
    }

    fun globalActionJson(action: String): String {
        val code = when (action.trim().lowercase()) {
            "back", "返回" -> GLOBAL_ACTION_BACK
            "home", "主页", "桌面" -> GLOBAL_ACTION_HOME
            "recents", "最近任务", "任务" -> GLOBAL_ACTION_RECENTS
            "notifications", "通知栏" -> GLOBAL_ACTION_NOTIFICATIONS
            "quick_settings", "下拉菜单" -> GLOBAL_ACTION_QUICK_SETTINGS
            else -> -1
        }
        if (code < 0) return JsonUtil.error("不认识的动作：$action")
        val done = runCatching { performGlobalAction(code) }.getOrDefault(false)
        return if (done) JsonUtil.ok() else JsonUtil.error("系统没让执行")
    }

    fun openAppJson(target: String): String {
        val query = target.trim()
        if (query.isEmpty()) return JsonUtil.error("要打开哪个应用？")
        val pm = packageManager
        val direct = runCatching { pm.getLaunchIntentForPackage(query) }.getOrNull()
        if (direct != null) {
            direct.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            val started = runCatching { startActivity(direct) }.isSuccess
            return if (started) JsonUtil.ok("\"package\":${JsonUtil.quote(query)}") else JsonUtil.error("启动失败")
        }
        val apps = runCatching { pm.getInstalledApplications(0) }.getOrElse { emptyList() }
        for (app in apps) {
            val label = runCatching { pm.getApplicationLabel(app).toString() }.getOrDefault("")
            if (label.isEmpty()) continue
            if (label == query || label.contains(query)) {
                val intent = runCatching { pm.getLaunchIntentForPackage(app.packageName) }.getOrNull() ?: continue
                intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                val started = runCatching { startActivity(intent) }.isSuccess
                if (started) return JsonUtil.ok("\"package\":${JsonUtil.quote(app.packageName)},\"label\":${JsonUtil.quote(label)}")
            }
        }
        return JsonUtil.error("找不到应用：$query")
    }

    fun screenshotJson(): String {
        if (Build.VERSION.SDK_INT < 30) return JsonUtil.error("截图需要安卓 11 以上")
        val latch = CountDownLatch(1)
        var savedPath = ""
        var failure = ""
        mainHandler.post {
            runCatching {
                takeScreenshot(Display.DEFAULT_DISPLAY, mainExecutor, object : TakeScreenshotCallback {
                    override fun onSuccess(result: ScreenshotResult) {
                        runCatching {
                            val bitmap = Bitmap.wrapHardwareBuffer(result.hardwareBuffer, result.colorSpace)
                            if (bitmap != null) {
                                val dir = File(getExternalFilesDir(null), "小手机/截图").apply { mkdirs() }
                                val file = File(dir, "shot-${System.currentTimeMillis()}.png")
                                FileOutputStream(file).use { stream ->
                                    bitmap.copy(Bitmap.Config.ARGB_8888, false)
                                        .compress(Bitmap.CompressFormat.PNG, 92, stream)
                                }
                                savedPath = file.absolutePath
                            } else {
                                failure = "截图是空的"
                            }
                        }.onFailure { error -> failure = error.message ?: "保存失败" }
                        runCatching { result.hardwareBuffer.close() }
                        latch.countDown()
                    }

                    override fun onFailure(errorCode: Int) {
                        failure = "系统拒绝了截图（错误码 $errorCode）"
                        latch.countDown()
                    }
                })
            }.onFailure { error ->
                failure = error.message ?: "截图失败"
                latch.countDown()
            }
        }
        latch.await(6, TimeUnit.SECONDS)
        return if (savedPath.isNotEmpty()) JsonUtil.ok("\"path\":${JsonUtil.quote(savedPath)}")
        else JsonUtil.error(failure.ifEmpty { "截图超时" })
    }

    fun currentPackageJson(): String {
        val root = rootInActiveWindow ?: return JsonUtil.error("读不到当前界面")
        return JsonUtil.ok("\"package\":${JsonUtil.quote(root.packageName?.toString().orEmpty())}")
    }

    // ── 内部 ───────────────────────────────────────────

    private fun dispatch(gesture: GestureDescription, label: String): String {
        if (Build.VERSION.SDK_INT < 24) return JsonUtil.error("系统版本太低，不支持手势")
        val latch = CountDownLatch(1)
        var accepted = false
        mainHandler.post {
            accepted = runCatching {
                dispatchGesture(gesture, object : GestureResultCallback() {
                    override fun onCompleted(gestureDescription: GestureDescription?) {
                        latch.countDown()
                    }

                    override fun onCancelled(gestureDescription: GestureDescription?) {
                        latch.countDown()
                    }
                }, null)
            }.getOrDefault(false)
            if (!accepted) latch.countDown()
        }
        latch.await(3, TimeUnit.SECONDS)
        return if (accepted) JsonUtil.ok() else JsonUtil.error("$label 没发出去")
    }

    private fun collectMatches(
        node: AccessibilityNodeInfo,
        query: String,
        out: MutableList<AccessibilityNodeInfo>,
        depth: Int,
    ) {
        if (depth > 16 || out.size >= 30) return
        val text = node.text?.toString()?.trim().orEmpty()
        val desc = node.contentDescription?.toString()?.trim().orEmpty()
        if (text.contains(query, ignoreCase = true) || desc.contains(query, ignoreCase = true)) {
            out.add(node)
        }
        for (index in 0 until node.childCount) {
            val child = runCatching { node.getChild(index) }.getOrNull() ?: continue
            collectMatches(child, query, out, depth + 1)
        }
    }

    private fun findEditable(node: AccessibilityNodeInfo, depth: Int): AccessibilityNodeInfo? {
        if (depth > 16) return null
        if (node.isEditable) return node
        for (index in 0 until node.childCount) {
            val child = runCatching { node.getChild(index) }.getOrNull() ?: continue
            val found = findEditable(child, depth + 1)
            if (found != null) return found
        }
        return null
    }

    private fun rectOf(node: AccessibilityNodeInfo): String {
        val rect = android.graphics.Rect()
        node.getBoundsInScreen(rect)
        return "${rect.left},${rect.top},${rect.right},${rect.bottom}"
    }
}