package app.floatphone.shell

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File

/**
 * 文件桥：角色的「硬盘」。
 *
 * 有两种路径：
 *   1. 相对路径（默认）——App 自己的外部目录：
 *      /sdcard/Android/data/app.floatphone.shell/files/小手机
 *      这个目录一定能读能写，不用任何授权。
 *   2. 绝对路径（以 / 开头）——整台手机的存储（下载、Documents、相册等）。
 *      需要「所有文件访问」权限（安卓 11+ 的系统设置里单独开）。
 *
 * 导出到手机「下载/小手机」走 MediaStore，在文件管理器里能直接看到。
 */
class FileBridge(private val context: Context) {

    private val maxReadChars = 200_000
    private val maxWriteChars = 2_000_000

    private fun root(): File {
        val base = context.getExternalFilesDir(null) ?: File(context.filesDir, "external")
        val dir = File(base, "小手机")
        if (!dir.exists()) dir.mkdirs()
        return dir
    }

    /** 有没有「所有文件访问」权限。安卓 10 及以下老系统一律按有权限处理。 */
    private fun sharedAllowed(): Boolean =
        if (Build.VERSION.SDK_INT >= 30) Environment.isExternalStorageManager() else true

    /** 绝对路径只允许落在共享存储区，防止误碰 /system、/data。 */
    private fun sharedRoots(): List<String> = listOf(
        Environment.getExternalStorageDirectory().canonicalPath,
        "/storage/emulated/0",
        "/sdcard",
    )

    private fun resolveShared(path: String): File? {
        val target = File(path)
        val targetPath = runCatching { target.canonicalPath }.getOrNull() ?: return null
        val inside = sharedRoots().any { rootPath ->
            targetPath == rootPath || targetPath.startsWith(rootPath + File.separator)
        }
        return if (inside) target else null
    }

    private fun resolve(path: String): File? {
        val clean = path.trim()
        if (clean.startsWith("/")) return resolveShared(clean)
        val relative = clean.removePrefix("/")
        val target = if (relative.isEmpty()) root() else File(root(), relative)
        val rootPath = root().canonicalPath
        val targetPath = target.canonicalPath
        if (targetPath != rootPath && !targetPath.startsWith(rootPath + File.separator)) return null
        return target
    }

    private fun resolveError(path: String): String {
        val clean = path.trim()
        if (clean.startsWith("/")) {
            if (!sharedAllowed()) {
                return "没有「所有文件访问」权限，读不了 $clean。先调「申请存储权限」让对方打开，或者改用相对路径（存在小手机自己目录）。"
            }
            return "这个路径不在允许范围内（只能访问手机存储，不能碰系统目录）：$clean"
        }
        return "路径越界：$path"
    }

    fun info(): String = JsonUtil.ok(
        "\"root\":${JsonUtil.quote(root().absolutePath)},\"shared\":${sharedAllowed()}"
    )

    fun sharedReady(): String = JsonUtil.ok("\"granted\":${sharedAllowed()}")

    fun list(path: String): String {
        val dir = resolve(path) ?: return JsonUtil.error(resolveError(path))
        if (!dir.exists()) return JsonUtil.error("没有这个目录：$path")
        if (!dir.isDirectory) return JsonUtil.error("不是目录：$path")
        val children = dir.listFiles() ?: emptyArray()
        val items = children.sortedWith(compareBy({ !it.isDirectory }, { it.name })).take(500).joinToString(",") { file ->
            "{\"name\":${JsonUtil.quote(file.name)},\"dir\":${file.isDirectory},\"size\":${if (file.isFile) file.length() else 0}}"
        }
        return JsonUtil.ok("\"path\":${JsonUtil.quote(dir.absolutePath)},\"items\":[$items]")
    }

    fun read(path: String): String {
        val file = resolve(path) ?: return JsonUtil.error(resolveError(path))
        if (!file.exists()) return JsonUtil.error("没有这个文件：$path")
        if (file.isDirectory) return JsonUtil.error("这是个目录：$path")
        return runCatching {
            val text = file.readText().take(maxReadChars)
            JsonUtil.ok("\"path\":${JsonUtil.quote(file.absolutePath)},\"size\":${file.length()},\"content\":${JsonUtil.quote(text)}")
        }.getOrElse { error -> JsonUtil.error("读不出来（可能是二进制文件）：${error.message}") }
    }

    fun write(path: String, content: String): String {
        if (content.length > maxWriteChars) return JsonUtil.error("内容太大（上限 200 万字符）")
        val file = resolve(path) ?: return JsonUtil.error(resolveError(path))
        return runCatching {
            file.parentFile?.mkdirs()
            file.writeText(content)
            JsonUtil.ok("\"path\":${JsonUtil.quote(file.absolutePath)},\"size\":${file.length()}")
        }.getOrElse { error -> JsonUtil.error("写入失败：${error.message}") }
    }

    fun delete(path: String): String {
        val file = resolve(path) ?: return JsonUtil.error(resolveError(path))
        if (file == root()) return JsonUtil.error("不能删根目录")
        if (!file.exists()) return JsonUtil.error("没有这个文件：$path")
        val removed = if (file.isDirectory) file.deleteRecursively() else file.delete()
        return if (removed) JsonUtil.ok("\"path\":${JsonUtil.quote(file.absolutePath)}") else JsonUtil.error("删不掉：$path")
    }

    /** 导出到手机「下载/小手机」目录，文件管理器里能直接看到。 */
    fun exportToDownloads(name: String, content: String): String {
        val safeName = name.trim().ifEmpty { "导出-${System.currentTimeMillis()}.txt" }.replace("/", "_")
        if (content.length > maxWriteChars) return JsonUtil.error("内容太大")
        if (Build.VERSION.SDK_INT >= 29) {
            return runCatching {
                val values = ContentValues().apply {
                    put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                    put(MediaStore.Downloads.MIME_TYPE, guessMime(safeName))
                    put(MediaStore.Downloads.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/小手机")
                }
                val uri = context.contentResolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                    ?: return JsonUtil.error("系统没让写下载目录")
                context.contentResolver.openOutputStream(uri)?.use { stream ->
                    stream.write(content.toByteArray())
                } ?: return JsonUtil.error("打不开输出流")
                JsonUtil.ok("\"uri\":${JsonUtil.quote(uri.toString())},\"name\":${JsonUtil.quote(safeName)}")
            }.getOrElse { error -> JsonUtil.error("导出失败：${error.message}") }
        }
        return runCatching {
            val dir = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), "小手机")
            if (!dir.exists()) dir.mkdirs()
            val file = File(dir, safeName)
            file.writeText(content)
            JsonUtil.ok("\"path\":${JsonUtil.quote(file.absolutePath)},\"name\":${JsonUtil.quote(safeName)}")
        }.getOrElse { error -> JsonUtil.error("导出失败：${error.message}") }
    }

    private fun guessMime(name: String): String = when {
        name.endsWith(".json") -> "application/json"
        name.endsWith(".md") || name.endsWith(".txt") -> "text/plain"
        name.endsWith(".csv") -> "text/csv"
        name.endsWith(".html") -> "text/html"
        else -> "application/octet-stream"
    }
}