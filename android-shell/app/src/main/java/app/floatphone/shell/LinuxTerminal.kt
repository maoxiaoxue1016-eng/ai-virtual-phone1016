package app.floatphone.shell

import android.content.Context
import android.util.Log
import java.io.File
import java.nio.file.Files
import java.util.UUID
import java.util.concurrent.TimeUnit

/**
 * 内置 Ubuntu（proot）——和星潮/Operit 同一套 rootfs，全部在本机跑，不经过任何云端。
 *
 * - rootfs 以压缩包放在 APK 的 assets 里，第一次使用时解压到 App 私有目录（约 2-3 分钟）。
 * - proot / bash / busybox 从 nativeLibraryDir 软链出来：安卓 10+ 不允许执行 App 私有目录里新建的文件。
 * - 每次执行命令前都会重建软链，App 更新后 nativeLibraryDir 换路径也不会断。
 */
object LinuxTerminal {
    private const val TAG = "LinuxTerminal"
    private const val ROOTFS_ASSET = "ubuntu-noble-aarch64-pd-v4.18.0.tar.xz"

    @Volatile private var installing = false
    @Volatile private var stage = ""
    @Volatile private var lastError = ""
    private val runLock = Any()

    private fun home(context: Context): File = context.filesDir
    private fun binDir(context: Context): File = File(context.filesDir, "usr/bin")
    private fun tmpDir(context: Context): File = File(context.filesDir, "tmp")
    private fun rootfsDir(context: Context): File =
        File(context.filesDir, "usr/var/lib/proot-distro/installed-rootfs/ubuntu")

    fun isInstalled(context: Context): Boolean =
        File(rootfsDir(context), ".installed_ok").isFile && File(rootfsDir(context), "etc/issue.net").isFile

    fun status(context: Context): String {
        val ready = isInstalled(context)
        val body = StringBuilder()
        body.append("\"ready\":").append(ready)
        body.append(",\"installing\":").append(installing)
        body.append(",\"stage\":").append(JsonUtil.quote(stage.ifBlank { if (ready) "已就绪" else "尚未安装" }))
        if (lastError.isNotBlank()) body.append(",\"error\":").append(JsonUtil.quote(lastError))
        return JsonUtil.ok(body.toString())
    }

    fun exec(context: Context, command: String, timeoutMs: Long): String {
        val cmd = command.trim()
        if (cmd.isEmpty()) return JsonUtil.error("命令为空")
        if (!isInstalled(context)) {
            startInstall(context)
            val message = stage.ifBlank { "Ubuntu 正在首次安装（约 2-3 分钟）" }
            return JsonUtil.ok("\"ready\":false,\"installing\":true,\"message\":${JsonUtil.quote(message)}")
        }
        synchronized(runLock) {
            return try {
                prepareLinks(context)
                runScript(context, cmd, timeoutMs.coerceIn(1_000L, 300_000L))
            } catch (error: Throwable) {
                JsonUtil.error(error.message ?: error.javaClass.simpleName)
            }
        }
    }

    fun ensureInstalled(context: Context) {
        if (!isInstalled(context)) startInstall(context)
    }

    private fun runScript(context: Context, command: String, timeoutMs: Long): String {
        val script = File(tmpDir(context), "run-${UUID.randomUUID().toString().take(8)}.sh")
        script.parentFile?.mkdirs()
        script.writeText(command.replace("\r\n", "\n").replace("\r", "\n") + "\n", Charsets.UTF_8)

        val bash = File(binDir(context), "bash")
        val launcher = "source \"\$HOME/linux/common.sh\" && run_linux_file ${shellQuote(script.absolutePath)}"
        val builder = ProcessBuilder(bash.absolutePath, "-c", launcher)
        builder.directory(home(context))
        builder.redirectErrorStream(false)
        val env = builder.environment()
        env["HOME"] = home(context).absolutePath
        env["PATH"] = "${binDir(context).absolutePath}:/system/bin:/system/xbin"
        env["TMPDIR"] = tmpDir(context).absolutePath
        env["PROOT_TMP_DIR"] = tmpDir(context).absolutePath
        env["PROOT_LOADER"] = File(binDir(context), "loader").absolutePath
        env["LD_LIBRARY_PATH"] = "${context.applicationInfo.nativeLibraryDir}:${binDir(context).absolutePath}"
        env["LANG"] = "C.UTF-8"

        val process = builder.start()
        val out = StringBuilder()
        val err = StringBuilder()
        val outThread = Thread {
            runCatching { process.inputStream.bufferedReader().use { reader -> out.append(reader.readText()) } }
        }
        val errThread = Thread {
            runCatching { process.errorStream.bufferedReader().use { reader -> err.append(reader.readText()) } }
        }
        outThread.isDaemon = true
        errThread.isDaemon = true
        outThread.start()
        errThread.start()

        val finished = process.waitFor(timeoutMs, TimeUnit.MILLISECONDS)
        if (!finished) {
            runCatching { process.destroyForcibly() }
            return JsonUtil.error("Linux 命令超时（${timeoutMs}ms）")
        }
        outThread.join(2000)
        errThread.join(2000)
        val code = runCatching { process.exitValue() }.getOrDefault(-1)
        val stdout = out.toString().take(120_000)
        val stderr = err.toString().take(30_000)
        return JsonUtil.ok(
            "\"linux\":true,\"code\":$code,\"stdout\":${JsonUtil.quote(stdout)},\"stderr\":${JsonUtil.quote(stderr)}"
        )
    }

    private fun newProcess(context: Context, vararg command: String): ProcessBuilder {
        val builder = ProcessBuilder(*command)
        builder.directory(home(context))
        val env = builder.environment()
        env["HOME"] = home(context).absolutePath
        env["PATH"] = "${binDir(context).absolutePath}:/system/bin:/system/xbin"
        env["TMPDIR"] = tmpDir(context).absolutePath
        env["PROOT_TMP_DIR"] = tmpDir(context).absolutePath
        env["PROOT_LOADER"] = File(binDir(context), "loader").absolutePath
        env["LD_LIBRARY_PATH"] = "${context.applicationInfo.nativeLibraryDir}:${binDir(context).absolutePath}"
        return builder
    }

    private fun shellQuote(value: String): String = "'" + value.replace("'", "'\\''") + "'"

    private fun startInstall(context: Context) {
        synchronized(this) {
            if (installing || isInstalled(context)) return
            installing = true
            lastError = ""
            stage = "准备文件"
        }
        Thread {
            try {
                prepareLinks(context)
                extractRootfs(context)
                stage = "Ubuntu 已就绪"
            } catch (error: Throwable) {
                lastError = error.message ?: error.javaClass.simpleName
                stage = "安装失败：$lastError"
                Log.e(TAG, "install failed", error)
            } finally {
                installing = false
            }
        }.apply {
            name = "linux-install"
            isDaemon = true
            start()
        }
    }

    private fun prepareLinks(context: Context) {
        val bin = binDir(context)
        bin.mkdirs()
        tmpDir(context).mkdirs()
        val native = File(context.applicationInfo.nativeLibraryDir)
        link(bin, "busybox", File(native, "libbusybox.so"))
        link(bin, "bash", File(native, "libbash.so"))
        link(bin, "proot", File(native, "liboperit_proot.so"))
        link(bin, "loader", File(native, "liboperit_loader.so"))
        val applets = listOf(
            "sh", "tar", "xz", "unxz", "mkdir", "rm", "mv", "cp", "ln", "ls", "cat",
            "sed", "grep", "chmod", "chown", "id", "tr", "uname", "sleep", "kill",
            "find", "env", "printf", "echo", "dirname", "basename", "head", "tail",
            "wc", "sort", "uniq", "cut", "touch", "df", "du", "expr", "test", "date",
            "gzip", "gunzip", "zcat", "tee", "xargs", "stat", "readlink", "realpath",
            "mktemp", "sha256sum", "md5sum", "hexdump", "xxd"
        )
        applets.forEach { link(bin, it, File(native, "libbusybox.so")) }
        copyAsset(context, "linux/common.sh", File(home(context), "linux/common.sh"))
    }

    private fun link(dir: File, name: String, target: File) {
        if (!target.isFile) return
        val dest = File(dir, name).toPath()
        runCatching { Files.deleteIfExists(dest) }
        runCatching {
            if (!target.canExecute()) target.setExecutable(true, false)
            Files.createSymbolicLink(dest, target.toPath())
        }.onFailure { Log.w(TAG, "link $name failed: ${it.message}") }
    }

    private fun extractRootfs(context: Context) {
        val home = home(context)
        val archive = File(home, ROOTFS_ASSET)
        if (!archive.isFile || archive.length() < 1_000_000L) {
            stage = "复制安装包"
            copyAsset(context, ROOTFS_ASSET, archive)
        }

        val base = File(home, "usr/var/lib/proot-distro/installed-rootfs")
        base.mkdirs()
        val tmp = File(base, "ubuntu.install.tmp")
        if (tmp.exists()) tmp.deleteRecursively()
        tmp.mkdirs()

        val busybox = File(binDir(context), "busybox")
        stage = "解压 Ubuntu（约 2 分钟，先别退后台）"
        val output = StringBuilder()
        val unzip = newProcess(
            context, busybox.absolutePath, "tar", "xf", archive.absolutePath, "-C", tmp.absolutePath
        ).redirectErrorStream(true).start()
        val drain = Thread {
            runCatching { unzip.inputStream.bufferedReader().use { reader -> output.append(reader.readText()) } }
        }
        drain.isDaemon = true
        drain.start()
        if (!unzip.waitFor(15, TimeUnit.MINUTES)) {
            runCatching { unzip.destroyForcibly() }
            throw IllegalStateException("解压超时")
        }
        drain.join(3000)
        if (unzip.exitValue() != 0) {
            throw IllegalStateException("解压失败：${output.take(300)}")
        }

        stage = "整理文件"
        val inner = tmp.listFiles()?.firstOrNull { File(it, "etc/issue.net").isFile }
        if (inner != null && inner.absolutePath != tmp.absolutePath) {
            inner.listFiles()?.forEach { child ->
                val dest = File(tmp, child.name)
                if (dest.exists()) dest.deleteRecursively()
                if (!child.renameTo(dest)) {
                    val copy = newProcess(
                        context, busybox.absolutePath, "cp", "-a", child.absolutePath, dest.absolutePath
                    ).redirectErrorStream(true).start()
                    copy.inputStream.bufferedReader().use { it.readText() }
                    copy.waitFor(5, TimeUnit.MINUTES)
                    child.deleteRecursively()
                }
            }
            inner.deleteRecursively()
        }

        File(tmp, "root").mkdirs()
        File(tmp, "sdcard").mkdirs()
        File(tmp, "storage/emulated/0").mkdirs()
        File(tmp, home(context).absolutePath.trimStart('/')).mkdirs()
        File(tmp, "etc").mkdirs()
        File(tmp, "etc/resolv.conf").writeText(
            "nameserver 223.5.5.5\nnameserver 119.29.29.29\nnameserver 8.8.8.8\n"
        )
        File(tmp, "root/.bashrc").appendText("\nexport ANDROID_DATA=/home/\n")
        configureSources(tmp)
        File(tmp, ".installed_ok").writeText("ok\n")

        val target = rootfsDir(context)
        if (target.exists()) target.deleteRecursively()
        if (!tmp.renameTo(target)) {
            val copy = newProcess(
                context, busybox.absolutePath, "cp", "-a", tmp.absolutePath + "/.", target.absolutePath
            ).redirectErrorStream(true).start()
            copy.inputStream.bufferedReader().use { it.readText() }
            copy.waitFor(5, TimeUnit.MINUTES)
            tmp.deleteRecursively()
        }
        runCatching { archive.delete() }
    }

    private fun configureSources(root: File) {
        val apt = File(root, "etc/apt")
        apt.mkdirs()
        File(apt, "ubuntu.sources").delete()
        File(apt, "sources.list").writeText(
            "deb https://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports/ noble main restricted universe multiverse\n" +
                "deb https://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports/ noble-updates main restricted universe multiverse\n" +
                "deb https://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports/ noble-backports main restricted universe multiverse\n" +
                "deb https://mirrors.tuna.tsinghua.edu.cn/ubuntu-ports/ noble-security main restricted universe multiverse\n"
        )
        val pip = File(root, "root/.config/pip")
        pip.mkdirs()
        File(pip, "pip.conf").writeText("[global]\nindex-url = https://pypi.tuna.tsinghua.edu.cn/simple\n")
        File(root, "root/.npmrc").writeText("registry=https://registry.npmmirror.com\n")
    }

    private fun copyAsset(context: Context, assetName: String, dest: File) {
        dest.parentFile?.mkdirs()
        context.assets.open(assetName).use { input ->
            dest.outputStream().use { output -> input.copyTo(output) }
        }
    }
}
