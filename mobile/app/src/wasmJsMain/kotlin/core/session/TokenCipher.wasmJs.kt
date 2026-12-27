package ac.undip.sso.core.session

/**
 * PWA/browser token "cipher" is a deliberate no-op, NOT encryption: the wasmJs
 * surface has no hardware-backed key store, so the JWT at rest in localStorage
 * stays plaintext (documented risk acceptance; mitigated by strict CSP and
 * sanitized server HTML). Do not present this as encryption.
 */
class WasmJsTokenCipher : TokenCipher {
    override fun encrypt(plain: String): String = plain
    override fun decrypt(encoded: String): String? = encoded
}