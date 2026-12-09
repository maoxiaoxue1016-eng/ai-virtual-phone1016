package app.floatphone.shell

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.content.ContextCompat
import org.json.JSONArray
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 蓝牙直连：不依赖 Shizuku、不依赖 app_process、不依赖外部 dex、不开端口。
 *
 * 协议来自 BleCtl.java：
 *   - 设备地址  3C:CD:73:2C:97:DA（可在网页层覆盖）
 *   - 服务      00009000-0000-1000-8000-00805f9b34fb
 *   - 特征      00009002-0000-1000-8000-00805f9b34fb
 *   - 震动      头部 A0 98 02 + 强度字节 + 强度字节；强度 0x01..0x64 对应 1..100
 *               停震动 = A0 98 02 00 00
 *   - 吮吸关    A0 88 01 01
 *   - 关机      A2 80
 *
 * 壳只做三件笨事：连、写一串字节、按时间表播放。预设与编排全在网页层，
 * 所以以后改花样不用重新打包。
 */
class BleController(private val context: Context) {

    companion object {
        const val DEFAULT_ADDRESS = "3C:CD:73:2C:97:DA"
        val SERVICE_UUID: UUID = UUID.fromString("00009000-0000-1000-8000-00805f9b34fb")
        val CHAR_UUID: UUID = UUID.fromString("00009002-0000-1000-8000-00805f9b34fb")

        /** 安卓 12+ 需要运行时授权；更老的版本连 BLE 不需要运行时权限。 */
        fun requiredPermissions(): Array<String> =
            if (Build.VERSION.SDK_INT >= 31) arrayOf(
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_CONNECT,
            ) else emptyArray()

        fun hasPermissions(context: Context): Boolean =
            requiredPermissions().all {
                ContextCompat.checkSelfPermission(context, it) == PackageManager.PERMISSION_GRANTED
            }
    }

    @Volatile private var gatt: BluetoothGatt? = null
    @Volatile private var characteristic: BluetoothGattCharacteristic? = null
    @Volatile private var writeLatch: CountDownLatch = CountDownLatch(1)
    @Volatile private var lastWriteStatus: Int = -1

    @Volatile var lastError: String = ""
        private set

    @Volatile var connected: Boolean = false
        private set

    @Volatile var playing: Boolean = false
        private set

    @Volatile private var connecting: Boolean = false

    @Volatile private var playThread: Thread? = null
    /** 每次开播自增；旧线程发现令牌变了就自己退出，避免新旧线程互相踩。 */
    @Volatile private var playToken: Int = 0

    private val callback = object : BluetoothGattCallback() {
        override fun onConnectionStateChange(g: BluetoothGatt, status: Int, newState: Int) {
            if (status == BluetoothGatt.GATT_SUCCESS && newState == BluetoothProfile.STATE_CONNECTED) {
                connected = true
                g.discoverServices()
            } else {
                connected = false
                characteristic = null
            }
        }

        override fun onServicesDiscovered(g: BluetoothGatt, status: Int) {
            if (status != BluetoothGatt.GATT_SUCCESS) {
                lastError = "发现服务失败：$status"
                return
            }
            characteristic = g.getService(SERVICE_UUID)?.getCharacteristic(CHAR_UUID)
            if (characteristic == null) lastError = "找不到控制特征（9002）"
        }

        @Deprecated("旧签名在 Android 33+ 被取代，但全版本仍会回调")
        override fun onCharacteristicWrite(g: BluetoothGatt, ch: BluetoothGattCharacteristic, status: Int) {
            lastWriteStatus = status
            writeLatch.countDown()
        }
    }

    /** 连接（阻塞，最长约 25 秒）。连完务必用 statusJson 复核。 */
    fun connect(address: String = DEFAULT_ADDRESS): Boolean {
        if (!hasPermissions(context)) {
            lastError = "缺少蓝牙权限"
            return false
        }
        if (connected && characteristic != null) return true
        if (connecting) return connected
        connecting = true
        lastError = ""
        try {
            val adapter: BluetoothAdapter? =
                (context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager)?.adapter
            if (adapter == null || !adapter.isEnabled) {
                lastError = "蓝牙没打开"
                return false
            }
            val device: BluetoothDevice = runCatching { adapter.getRemoteDevice(address) }.getOrNull() ?: run {
                lastError = "地址无效：$address"
                return false
            }
            gatt?.close()
            gatt = device.connectGatt(context, false, callback, BluetoothDevice.TRANSPORT_LE)
            val deadline = System.currentTimeMillis() + 15_000
            while (!connected && System.currentTimeMillis() < deadline) Thread.sleep(150)
            if (!connected) {
                lastError = "连接超时（设备没开或不在范围）"
                return false
            }
            val chDeadline = System.currentTimeMillis() + 10_000
            while (characteristic == null && System.currentTimeMillis() < chDeadline) Thread.sleep(150)
            if (characteristic == null) {
                if (lastError.isEmpty()) lastError = "没找到控制特征（9002）"
                return false
            }
            return true
        } catch (error: Exception) {
            lastError = "连接异常：${error.message ?: error.javaClass.simpleName}"
            return false
        } finally {
            connecting = false
        }
    }

    fun disconnect() {
        stopPlay()
        runCatching { gatt?.disconnect() }
        runCatching { gatt?.close() }
        gatt = null
        characteristic = null
        connected = false
    }

    /** 写一串字节（阻塞到回调返回或超时）。 */
    @SuppressLint("MissingPermission")
    fun send(hex: String): Boolean {
        val ch = characteristic ?: run { lastError = "还没连上"; return false }
        val bytes = hexToBytes(hex) ?: run { lastError = "指令不是合法HEX：$hex"; return false }
        if (bytes.isEmpty()) { lastError = "指令为空"; return false }
        val g = gatt ?: run { lastError = "连接已断开"; return false }
        return try {
            writeLatch = CountDownLatch(1)
            lastWriteStatus = -1
            ch.value = bytes
            if (!g.writeCharacteristic(ch)) {
                lastError = "写入被拒：$hex"
                return false
            }
            if (!writeLatch.await(3000, TimeUnit.MILLISECONDS)) {
                lastError = "写入超时：$hex"
                return false
            }
            if (lastWriteStatus != BluetoothGatt.GATT_SUCCESS) {
                lastError = "写入失败 status=$lastWriteStatus"
                return false
            }
            true
        } catch (error: Exception) {
            lastError = "写入异常：${error.message ?: error.javaClass.simpleName}"
            false
        }
    }

    /**
     * 按时间表播放一串字节。
     * @param stepsJson [{"h":"A098020000","ms":120}, ...]
     * @param loopCount 正数=跑这么多遍；0 或负数=一直循环到 stopPlay()
     */
    fun play(stepsJson: String, loopCount: Int): Boolean {
        val steps = parseSteps(stepsJson)
        if (steps.isEmpty()) { lastError = "时间表为空"; return false }
        if (characteristic == null) { lastError = "还没连上"; return false }
        stopPlay()
        val token = playToken
        playing = true
        val thread = Thread {
            var round = 0
            try {
                while (playing && playToken == token) {
                    for (step in steps) {
                        if (!playing || playToken != token) break
                        send(step.first)
                        if (step.second > 0) Thread.sleep(step.second.toLong())
                    }
                    round += 1
                    if (loopCount > 0 && round >= loopCount) break
                }
            } catch (_: InterruptedException) {
                // 被停止指令打断
            } finally {
                if (playToken == token) playing = false
            }
        }
        thread.isDaemon = true
        playThread = thread
        thread.start()
        return true
    }

    fun stopPlay() {
        playToken += 1
        playing = false
        playThread?.interrupt()
        playThread = null
    }

    fun statusJson(): String {
        val perms = hasPermissions(context)
        val address = gatt?.device?.address ?: ""
        return "{\"connected\":$connected,\"hasCh\":${characteristic != null},\"perm\":$perms," +
            "\"playing\":$playing,\"address\":\"$address\",\"error\":\"${escape(lastError)}\"}"
    }

    private fun parseSteps(json: String): List<Pair<String, Int>> {
        val out = ArrayList<Pair<String, Int>>()
        runCatching {
            val array = JSONArray(json)
            for (index in 0 until array.length()) {
                val item = array.optJSONObject(index) ?: continue
                val hex = item.optString("h").trim()
                if (hex.isEmpty()) continue
                out.add(hex to item.optInt("ms", 100).coerceIn(0, 60_000))
            }
        }
        return out
    }

    private fun hexToBytes(hex: String): ByteArray? {
        val clean = hex.filter { !it.isWhitespace() }
        if (clean.isEmpty() || clean.length % 2 != 0) return null
        val out = ByteArray(clean.length / 2)
        for (index in out.indices) {
            val value = clean.substring(index * 2, index * 2 + 2).toIntOrNull(16) ?: return null
            out[index] = value.toByte()
        }
        return out
    }

    private fun escape(raw: String): String = raw
        .replace("\\", "\\\\")
        .replace("\"", "\\\"")
        .replace("\n", " ")
}