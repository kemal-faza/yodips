package ac.undip.sso.core.session

import ac.undip.sso.core.data.TokenStoreLike
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.core.network.jwtSessionGeneration
import ac.undip.sso.core.data.CookieUpdateResult
import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.flow.map

/** Process-singleton DataStore backing [TokenStore] (see MainActivity wiring). */
internal val Context.tokenDataStore: DataStore<Preferences> by preferencesDataStore(name = "sso_session")

/**
 * Persist the JWT (and the raw per-source session cookies captured during
 * handoff) in jetpack DataStore, encrypted at rest via [cipher].
 *
 * Everything sensitive is wrapped by [TokenCipher] (on-device:
 * [KeystoreTokenCipher] with an Android-KeyStore-backed AES key), so a raw
 * backup / rooted device / file read exposes only ciphertext. A value that
 * cannot be decrypted (tampered, wrong key, or legacy pre-encryption plaintext)
 * is treated as absent — fail-closed: never trust an unverifiable credential,
 * always fall back to a fresh login.
 */
class TokenStore(
    private val dataStore: DataStore<Preferences>,
    private val cipher: TokenCipher,
) : TokenStoreLike {
    private object Keys {
        val JWT = stringPreferencesKey("jwt")
        val SIAP_COOKIE = stringPreferencesKey("siap_cookie")
        val KULON_COOKIE = stringPreferencesKey("kulon_cookie")
    }

    // Keystore decrypt is binder IPC: keep it off the collector's (Main) thread.
    val jwt: Flow<String?> = dataStore.data.map { decryptOrNull(it[Keys.JWT]) }.flowOn(Dispatchers.IO)
    override val siapCookie: Flow<String?> = dataStore.data.map { decryptOrNull(it[Keys.SIAP_COOKIE]) }.flowOn(Dispatchers.IO)
    override val kulonCookie: Flow<String?> = dataStore.data.map { decryptOrNull(it[Keys.KULON_COOKIE]) }.flowOn(Dispatchers.IO)

    /**
     * Encrypts and persists the token + optional cookies. A failure to encrypt
     * (throws) aborts the write — fail-closed, never persist plaintext.
     */
    override suspend fun save(token: String, siap: String?, kulon: String?) {
        dataStore.edit {
            it[Keys.JWT] = cipher.encrypt(token)
            if (siap != null) it[Keys.SIAP_COOKIE] = cipher.encrypt(siap)
            if (kulon != null) it[Keys.KULON_COOKIE] = cipher.encrypt(kulon)
        }
    }

    override suspend fun replaceTokenIfCurrent(expected: String?, replacement: String): Boolean {
        var updated = false
        dataStore.edit { prefs ->
            if (expected != null && decryptOrNull(prefs[Keys.JWT]) == expected) {
                prefs[Keys.JWT] = cipher.encrypt(replacement)
                updated = true
            }
        }
        return updated
    }

    /** Guard the cookie write and JWT generation in the same DataStore transaction. */
    override suspend fun updateUpstreamCookie(
        service: UpstreamSessionService,
        cookie: String,
        expectedGeneration: String,
    ): CookieUpdateResult {
        if (cookie.isBlank()) return CookieUpdateResult.FAILED
        return try {
            var result = CookieUpdateResult.SESSION_CHANGED
            dataStore.edit { prefs ->
                val jwt = decryptOrNull(prefs[Keys.JWT])
                if (jwt != null && jwtSessionGeneration(jwt) == expectedGeneration) {
                    val key = if (service == UpstreamSessionService.SIAP) Keys.SIAP_COOKIE else Keys.KULON_COOKIE
                    prefs[key] = cipher.encrypt(cookie)
                    result = CookieUpdateResult.UPDATED
                }
            }
            result
        } catch (e: kotlinx.coroutines.CancellationException) {
            throw e
        } catch (_: Exception) {
            CookieUpdateResult.FAILED
        }
    }

    override suspend fun currentToken(): String? = jwt.first()

    override suspend fun clear() {
        dataStore.edit { it.clear() }
    }

    /** Returns null when the stored value is absent, tampered, wrong key or
     *  legacy plaintext — a clean, non-throwing "no valid session" signal. */
    private fun decryptOrNull(encoded: String?): String? =
        encoded?.let(cipher::decrypt)
}
