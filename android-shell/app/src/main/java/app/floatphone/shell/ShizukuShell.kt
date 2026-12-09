package app.floatphone.shell

import android.content.pm.PackageManager
import android.os.ParcelFileDescriptor
import moe.shizuku.server.IShizukuService
import rikka.shizuku.Shizuku

/**
 * Shizuku 桥：借用 Shizuku 服务，以 shell 用户（uid 2000）执行系统命令。
 *
 * 和星潮/Operit 走同一条路：am / pm / input / settings / wm / screencap 这些
 * 普通 App 权限跑不了的命令，走这里。Shizuku 由用户用无线调试或电脑启动。
 *
 * Shizuku 13 把 Shizuku.newProcess 收回成了私有，所以这里直接调服务端的
 * IShizukuService.newProcess（公开 AIDL），拿到 IRemoteProcess 再读输出。
 */
object ShizukuShell {
    const val REQUEST_CODE = 4210

    private fun alive(): Boolean = runCatching { Shizuku.pingBinder() }.getOrDefault(false)

    private fun preV11(): Boolean = runCatching { Shizuku.isPreV11() }.getOrDefault(true)

    private fun granted(): Boolean = runCatching {
        Shizuku.checkSelfPermission() == PackageManager.PERMISSION_GRANTED
    }.getOrDefault(false)

    /** 给网页看的状态：服务在不在跑、有没有授权、能不能直接用。 */
    fun status(): String {
        val running = alive()
        val old = running && preV11()
        val ok = running && !old && granted()
        val version = runCatching { if (running) Shizuku.getVersion() else 0 }.getOrDefault(0)
        return JsonUtil.ok(
            "\"running\":$running,\"granted\":${running && granted()}," +
                "\"preV11\":$old,\"ready\":$ok,\"version\":$version",
        )
    }

    /** 弹 Shizuku 的授权窗口（必须在主线程调用）。 */
    fun requestPermission(): String {
        if (!alive()) {
            return JsonUtil.error("Shizuku 服务没在跑：先在手机上打开 Shizuku，看到「正在运行」再回来")
        }
        if (preV11()) {
            return JsonUtil.error("Shizuku 版本太旧（需要 11 以上），请更新 Shizuku")
        }
        if (granted()) return JsonUtil.ok("\"granted\":true")
        return runCatching {
            Shizuku.requestPermission(REQUEST_CODE)
            JsonUtil.ok("\"requested\":true")
        }.getOrElse { JsonUtil.error(it.message ?: "发起授权失败") }
    }

    fun exec(command: String, timeoutMs: Long): String {
        val cmd = command.trim()
        if (cmd.isEmpty()) return JsonUtil.error("命令为空")
        if (!alive()) return JsonUtil.error("Shizuku 服务没在跑，请先启动 Shizuku")
        if (preV11()) return JsonUtil.error("Shizuku 版本太旧（需要 11 以上）")
        if (!granted()) {
            return JsonUtil.error("还没授权小手机使用 Shizuku：去 设置 → 角色能力授权 → 连接 Shizuku，点允许")
        }
        val ms = timeoutMs.coerceIn(1_000L, 300_000L)
        var remote: moe.shizuku.server.IRemoteProcess? = null
        return try {
            val service = IShizukuService.Stub.asInterface(Shizuku.getBinder())
                ?: return JsonUtil.error("Shizuku 服务不可用")
            val process = service.newProcess(arrayOf("sh", "-c", cmd), null, null)
            remote = process

            val out = StringBuilder()
            val err = StringBuilder()
            val outThread = Thread {
                runCatching {
                    ParcelFileDescriptor.AutoCloseInputStream(process.getInputStream()).use { stream ->
                        out.append(stream.bufferedReader().readText())
                    }
                }
            }
            val errThread = Thread {
                runCatching {
                    ParcelFileDescriptor.AutoCloseInputStream(process.getErrorStream()).use { stream ->
                        err.append(stream.bufferedReader().readText())
                    }
                }
            }
            outThread.isDaemon = true
            errThread.isDaemon = true
            outThread.start()
            errThread.start()

            val finished = process.waitForTimeout(ms, null)
            if (!finished) {
                runCatching { process.destroy() }
                runCatching { outThread.join(1500) }
                runCatching { errThread.join(1500) }
                return JsonUtil.error("Shizuku 命令超时（${ms}ms）")
            }
            outThread.join(3000)
            errThread.join(3000)
            val code = runCatching { process.exitValue() }.getOrDefault(-1)
            val stdout = out.toString().take(120_000)
            val stderr = err.toString().take(30_000)
            JsonUtil.ok(
                "\"shizuku\":true,\"code\":$code,\"stdout\":${JsonUtil.quote(stdout)},\"stderr\":${JsonUtil.quote(stderr)}",
            )
        } catch (error: Throwable) {
            JsonUtil.error(error.message ?: error.javaClass.simpleName)
        } finally {
            runCatching { remote?.destroy() }
        }
    }
}
