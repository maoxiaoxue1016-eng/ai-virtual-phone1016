package app.floatphone.shell

/** 极简 JSON 拼装：只用来把结果包成 {"ok":...} 交给网页，不引第三方库。 */
object JsonUtil {

    fun quote(raw: String): String {
        val out = StringBuilder(raw.length + 16)
        out.append('"')
        for (ch in raw) {
            when (ch) {
                '\\' -> out.append("\\\\")
                '"' -> out.append("\\\"")
                '\n' -> out.append("\\n")
                '\r' -> out.append("\\r")
                '\t' -> out.append("\\t")
                else -> if (ch < ' ') out.append(String.format("\\u%04x", ch.code)) else out.append(ch)
            }
        }
        out.append('"')
        return out.toString()
    }

    fun ok(body: String = ""): String =
        if (body.isEmpty()) "{\"ok\":true}" else "{\"ok\":true,$body}"

    fun error(message: String): String = "{\"ok\":false,\"error\":${quote(message)}}"
}