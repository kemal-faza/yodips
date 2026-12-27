package ac.undip.sso.core.network

private val KULON_URL_RE = Regex("^https://kulon2\\.undip\\.ac\\.id(?:[/?#]|$)", RegexOption.IGNORE_CASE)

/**
 * Content URLs from Kulon are author-controlled. Only https on the Kulon host
 * may be opened via UriHandler (blocks javascript:/data:/phishing hosts).
 */
fun isAllowedKulonUrl(raw: String): Boolean {
    val value = raw.trim()
    if (value.isEmpty()) return false
    if (value.any { it.code <= 0x20 || it.code == 0x7f }) return false
    return KULON_URL_RE.containsMatchIn(value)
}
