package app.floatphone.shell

import java.util.concurrent.TimeUnit

/**
 * 在 App 自己的权限下跑命令（不是 root，也不是 Shizuku 的 shell 用户）。
 * 能干：跑 sh 脚本、读写自己能访问的目录、调用系统自带的 toybox 工具。
 * 不能干：am / pm / input 这类只有 shell 用户能用的命令 —— 那些等 Shizuku 桥。
 */
object ShellRunner {

    fun exec(command: String, timeoutMs: Long = 15_000): String {
        val cmd = command.trim()
        if (cmd.isEmpty()) return JsonUtil.error("命令为空")
        var process: Process? = null
        return try {
            val builder = ProcessBuilder("/system/bin/sh", "-c", cmd)
            builder.redirectErrorStream(false)
            val p = builder.start()
            process = p
            val out = StringBuilder()
            val err = StringBuilder()
            val outThread = Thread { runCatching { p.inputStream.bufferedReader().use { r -> out.append(r.readText()) } } }
            val errThread = Thread { runCatching { p.errorStream.bufferedReader().use { r -> err.append(r.readText()) } } }
            outThread.isDaemon = true
            errThread.isDaemon = true
            outThread.start()
            errThread.start()
            val finished = p.waitFor(timeoutMs, TimeUnit.MILLISECONDS)
            if (!finished) {
                runCatching { p.destroyForcibly() }
                return JsonUtil.error("命令超时（${timeoutMs}ms）")
            }
            outThread.join(1500)
            errThread.join(1500)
            val code = runCatching { p.exitValue() }.getOrDefault(-1)
            val stdout = out.toString().take(60_000)
            val stderr = err.toString().take(20_000)
            JsonUtil.ok("\"code\":$code,\"stdout\":${JsonUtil.quote(stdout)},\"stderr\":${JsonUtil.quote(stderr)}")
        } catch (error: Exception) {
            JsonUtil.error(error.message ?: error.javaClass.simpleName)
        } finally {
            runCatching { process?.destroy() }
        }
    }
}