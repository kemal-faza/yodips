package ac.undip.sso.core.data

import ac.undip.sso.core.network.ApiHttpException
import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.BackendCodes
import ac.undip.sso.core.network.ErrorType
import ac.undip.sso.core.network.UserMessages
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.SerializationException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.IOException

/** Session refresh + error taxonomy, split out of SsoRepository (one concern per class). */
class SessionRefresherTest {
    private class FakeStore : TokenStoreLike {
        var saved: Triple<String, String?, String?>? = null
        override val siapCookie: Flow<String?> = flowOf("siap-c")
        override val kulonCookie: Flow<String?> = flowOf("kulon-c")
        override suspend fun save(token: String, siap: String?, kulon: String?) {
            saved = Triple(token, siap, kulon)
        }
        override suspend fun currentToken(): String? = saved?.first
        override suspend fun clear() { saved = null }
    }

    private fun http401() = ApiHttpException(401, "unauthorized")

    @Test
    fun `concurrent 401s share one in-flight refresh`() = runTest {
        var calls = 0
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = {
                calls += 1
                kotlinx.coroutines.delay(100) // widen the race window
                "new-jwt"
            },
            tokenStore = FakeStore(),
            onSessionExpired = {},
        )
        val results = coroutineScope {
            (1..5).map { async { refresher.tryRefresh() } }.awaitAll()
        }
        assertEquals(1, calls)
        assertTrue(results.all { it == SessionRefresher.RefreshResult.SUCCESS })
    }

    @Test
    fun `refresh SESSION_DEAD maps to DEAD_SESSION and fires no dialog by itself`() = runTest {
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = { throw ApiHttpException(401, "SESSION_DEAD", BackendCodes.SESSION_DEAD) },
            tokenStore = null,
            onSessionExpired = {},
        )
        assertEquals(
            SessionRefresher.RefreshResult.DEAD_SESSION,
            refresher.tryRefresh(),
        )
    }

    @Test
    fun `old refresh failure after a new login cannot expire the new session`() = runTest {
        val started = CompletableDeferred<Unit>()
        val finish = CompletableDeferred<Unit>()
        var dialogs = 0
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = {
                started.complete(Unit)
                finish.await()
                throw ApiHttpException(401, "SESSION_DEAD", BackendCodes.SESSION_DEAD)
            },
            tokenStore = null,
            onSessionExpired = { dialogs++ },
        )
        val request = async { refresher.safe(serviceStale = true) { throw http401() } }
        started.await()
        refresher.clearForLogout()
        refresher.resumeForNewSession()
        finish.complete(Unit)
        request.await()
        assertEquals(0, dialogs)
    }

    // A codeless refresh 401 (e.g. a proxy stripped the envelope) proves
    // nothing about the credential: stay local instead of opening the
    // non-dismissible dialog on an infra artifact.
    @Test
    fun `refresh 401 without a terminal code is rejected without global logout`() = runTest {
        var dialogs = 0
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = {
                throw ApiHttpException(401, "invalid token")
            },
            tokenStore = null,
            onSessionExpired = { dialogs++ },
        )
        assertEquals(SessionRefresher.RefreshResult.REJECTED, refresher.tryRefresh())
        assertEquals(0, dialogs)
    }

    // Regression: a corrupt/legacy stored token makes the backend answer
    // INVALID_TOKEN. That credential can never refresh — REJECTED looped the
    // screen retry (and the 60s loop) forever. It must surface exactly like
    // SESSION_DEAD so the existing re-login dialog is the recovery path.
    @Test
    fun `refresh INVALID_TOKEN maps to DEAD_SESSION and fires no dialog by itself`() = runTest {
        var dialogs = 0
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = {
                throw ApiHttpException(401, "Token tidak valid", BackendCodes.INVALID_TOKEN)
            },
            tokenStore = null,
            onSessionExpired = { dialogs++ },
        )
        assertEquals(SessionRefresher.RefreshResult.DEAD_SESSION, refresher.tryRefresh())
        assertEquals(0, dialogs)
    }

    @Test
    fun `network failure maps to NETWORK_FAILURE (no dead-session dialog)`() = runTest {
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = { throw IOException("airplane mode") },
            tokenStore = null,
            onSessionExpired = {},
        )
        assertEquals(
            SessionRefresher.RefreshResult.NETWORK_FAILURE,
            refresher.tryRefresh(),
        )
    }

    // RED (fix relogin-loop): refresh endpoint yang 429/5xx BUKAN bukti sesi
    // mati — hanya 401 (SESSION_DEAD/INVALID_TOKEN) yang boleh dianggap dead.
    @Test
    fun `refresh 5xx maps to NETWORK_FAILURE, not DEAD_SESSION`() = runTest {
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = { throw ApiHttpException(500, "server error") },
            tokenStore = null,
            onSessionExpired = {},
        )
        assertEquals(
            SessionRefresher.RefreshResult.NETWORK_FAILURE,
            refresher.tryRefresh(),
        )
    }

    @Test
    fun `refresh 429 maps to NETWORK_FAILURE, not DEAD_SESSION`() = runTest {
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = { throw ApiHttpException(429, "too many requests") },
            tokenStore = null,
            onSessionExpired = {},
        )
        assertEquals(
            SessionRefresher.RefreshResult.NETWORK_FAILURE,
            refresher.tryRefresh(),
        )
    }

    @Test
    fun `successful refresh updates only the token so a concurrent cookie renewal is not overwritten`() = runTest {
        val store = FakeStore()
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = { "rotated-jwt" },
            tokenStore = store,
            onSessionExpired = {},
        )
        refresher.tryRefresh()
        assertEquals(Triple("rotated-jwt", null, null), store.saved)
    }

    // ---------- safe(): dialog policy (fix relogin-loop) ----------

    private fun refresher(
        scope: kotlinx.coroutines.CoroutineScope,
        refreshToken: suspend () -> String,
        onSessionExpired: () -> Unit,
    ) = SessionRefresher(
        scope = scope,
        refreshToken = refreshToken,
        tokenStore = null,
        onSessionExpired = onSessionExpired,
    )

    // JWT segar (refresh sukses) PASTI lolos JwtAuthGuard — 401 pada retry
    // berarti upstream stale (SIAP/Kulon), bukan sesi backend mati. Harus
    // jadi error per-layar STALE_SESSION TANPA memaksa popup login ulang.
    @Test
    fun `serviceStale retry 401 maps to STALE_SESSION and fires no dialog`() = runTest {
        var dialogs = 0
        val r = refresher(backgroundScope, { "fresh-jwt" }, { dialogs++ })
        var calls = 0
        val result = r.safe(serviceStale = true) {
            calls += 1
            throw ApiHttpException(401, "SIAP session belum ada. Silakan login ulang via SSO")
        }
        assertTrue(result is ApiResult.Error)
        assertEquals(ErrorType.STALE_SESSION, (result as ApiResult.Error).type)
        assertEquals(2, calls) // 401 → refresh sukses → retry
        assertEquals(0, dialogs)
    }

    // markKehadiran (retryable=false, serviceStale=true): 401 upstream-stale
    // tidak boleh memaksa logout; cukup error per-layar.
    @Test
    fun `non-retryable serviceStale 401 fires no dialog`() = runTest {
        var dialogs = 0
        val r = refresher(backgroundScope, { "fresh-jwt" }, { dialogs++ })
        val result = r.safe(retryable = false, serviceStale = true) { throw http401() }
        assertTrue(result is ApiResult.Error)
        assertEquals(ErrorType.STALE_SESSION, (result as ApiResult.Error).type)
        assertEquals(0, dialogs)
    }

    // Endpoint yang TIDAK menyentuh upstream (mis. register push): an unclassified
    // 401 stays local; only an explicit SESSION_DEAD code opens the global dialog.
    @Test
    fun `non-serviceStale retry 401 stays local without SESSION_DEAD`() = runTest {
        var dialogs = 0
        val r = refresher(backgroundScope, { "fresh-jwt" }, { dialogs++ })
        val result = r.safe(serviceStale = false) { throw http401() }
        assertTrue(result is ApiResult.Error)
        assertEquals(ErrorType.UNAUTHORIZED, (result as ApiResult.Error).type)
        assertEquals(0, dialogs)
    }

    // Token tersimpan korup/legacy: data call 401, probe refresh menjawab
    // INVALID_TOKEN. Sama seperti SESSION_DEAD, satu-satunya pemulihan
    // adalah login ulang penuh lewat dialog yang sudah ada — bukan tombol
    // retry layar yang memutar token yang sama tanpa henti.
    @Test
    fun `refresh INVALID_TOKEN still fires the dialog`() = runTest {
        var dialogs = 0
        val r = refresher(
            backgroundScope,
            { throw ApiHttpException(401, "Token tidak valid", BackendCodes.INVALID_TOKEN) },
            { dialogs++ },
        )
        val result = r.safe(serviceStale = true) { throw http401() }
        assertTrue(result is ApiResult.Error)
        assertEquals(1, dialogs)
    }

    // Refresh yang gagal 401 (SESSION_DEAD — backend kehilangan record sesi)
    // tetap memicu dialog: ini satu-satunya kondisi yang hanya bisa diperbaiki
    // dengan login ulang penuh.
    @Test
    fun `refresh DEAD_SESSION still fires the dialog`() = runTest {
        var dialogs = 0
        val r = refresher(
            backgroundScope,
            { throw ApiHttpException(401, "SESSION_DEAD", BackendCodes.SESSION_DEAD) },
            { dialogs++ },
        )
        val result = r.safe(serviceStale = true) { throw http401() }
        assertTrue(result is ApiResult.Error)
        assertEquals(1, dialogs)
    }

    // Candidate #5: when the backend envelope carries a SERVICE_STALE_CODES
    // code, a route that did NOT set the manual serviceStale flag is still
    // classified as upstream-stale — the constants are read, not dead.
    @Test
    fun `backend stale code classifies a non-route 401 as STALE_SESSION`() = runTest {
        var dialogs = 0
        val r = refresher(backgroundScope, { "fresh-jwt" }, { dialogs++ })
        val result = r.safe(serviceStale = false) {
            throw ApiHttpException(401, "SIAP session belum ada", BackendCodes.SIAP_STALE)
        }
        assertTrue(result is ApiResult.Error)
        assertEquals(ErrorType.STALE_SESSION, (result as ApiResult.Error).type)
        assertEquals(0, dialogs)
    }

    @Test
    fun `explicit SESSION_DEAD maps to UNAUTHORIZED and fires the dialog`() = runTest {
        var dialogs = 0
        val r = refresher(backgroundScope, { "fresh-jwt" }, { dialogs++ })
        val result = r.safe(serviceStale = false) {
            throw ApiHttpException(401, "expired", BackendCodes.SESSION_DEAD)
        }
        assertTrue(result is ApiResult.Error)
        assertEquals(ErrorType.UNAUTHORIZED, (result as ApiResult.Error).type)
        assertEquals(1, dialogs)
    }

    // ---------- ensureFresh(): refresh proaktif sebelum token kedaluwarsa ----------

    private fun jwt(exp: Long): String {
        fun b64(json: String) = java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(json.toByteArray())
        return "${b64("{\"alg\":\"HS256\"}")}.${b64("{\"exp\":$exp}")}.sig"
    }

    @Test
    fun `ensureFresh rotates a token that is within the leeway`() = runTest {
        var calls = 0
        val r = refresher(backgroundScope, { calls += 1; "fresh-jwt" }, {})
        val result = r.ensureFresh(token = jwt(1_000_000 + 60), nowEpochSeconds = 1_000_000, leewaySeconds = 300)
        assertEquals(SessionRefresher.RefreshResult.SUCCESS, result)
        assertEquals(1, calls)
    }

    @Test
    fun `ensureFresh no-ops when the token is still far from expiry`() = runTest {
        var calls = 0
        val r = refresher(backgroundScope, { calls += 1; "fresh-jwt" }, {})
        val result = r.ensureFresh(token = jwt(1_000_000 + 10_000), nowEpochSeconds = 1_000_000, leewaySeconds = 300)
        assertEquals(SessionRefresher.RefreshResult.SUCCESS, result)
        assertEquals(0, calls)
    }

    @Test
    fun `ensureFresh no-ops without a readable token`() = runTest {
        var calls = 0
        val r = refresher(backgroundScope, { calls += 1; "fresh-jwt" }, {})
        assertEquals(SessionRefresher.RefreshResult.SUCCESS, r.ensureFresh(token = null, nowEpochSeconds = 0))
        assertEquals(SessionRefresher.RefreshResult.SUCCESS, r.ensureFresh(token = "", nowEpochSeconds = 0))
        assertEquals(SessionRefresher.RefreshResult.SUCCESS, r.ensureFresh(token = "not-a-jwt", nowEpochSeconds = 0))
        assertEquals(0, calls)
    }

    @Test
    fun `ensureFresh surfaces DEAD_SESSION without firing the dialog`() = runTest {
        var dialogs = 0
        val r = refresher(
            backgroundScope,
            { throw ApiHttpException(401, "SESSION_DEAD", BackendCodes.SESSION_DEAD) },
            { dialogs++ },
        )
        val result = r.ensureFresh(token = jwt(1_000_000), nowEpochSeconds = 1_000_000, leewaySeconds = 300)
        assertEquals(SessionRefresher.RefreshResult.DEAD_SESSION, result)
        assertEquals(0, dialogs)
    }

    // --- User copy boundary: transport text must never reach a screen. ---

    @Test
    fun `a raw 5xx body never becomes the user message`() = runTest {
        val r = refresher(backgroundScope, { "fresh-jwt" }, {})
        val out = r.safe<String> {
            throw ApiHttpException(500, """{"message":"boom","statusCode":500}""")
        }
        val error = out as ApiResult.Error
        assertEquals(ErrorType.SERVER, error.type)
        assertEquals(UserMessages.SERVER, error.message)
        assertFalse(error.message.contains("boom"))
        assertFalse(error.message.contains("{"))
    }

    @Test
    fun `throttling maps to the retry copy`() = runTest {
        val r = refresher(backgroundScope, { "fresh-jwt" }, {})
        val out = r.safe<String> { throw ApiHttpException(429, "ThrottlerException: Too Many Requests") }
        val error = out as ApiResult.Error
        assertEquals(ErrorType.UPSTREAM, error.type)
        assertEquals(UserMessages.THROTTLED, error.message)
    }

    @Test
    fun `a not-found response keeps the human not-found copy`() = runTest {
        val r = refresher(backgroundScope, { "fresh-jwt" }, {})
        val out = r.safe<String> { throw ApiHttpException(404, "Cannot GET /api/nope") }
        val error = out as ApiResult.Error
        assertEquals(ErrorType.NOT_FOUND, error.type)
        assertEquals(UserMessages.NOT_FOUND, error.message)
    }

    @Test
    fun `an IO failure maps to the network copy`() = runTest {
        val r = refresher(backgroundScope, { "fresh-jwt" }, {})
        val out = r.safe<String> { throw IOException("connect timed out") }
        val error = out as ApiResult.Error
        assertEquals(ErrorType.NETWORK, error.type)
        assertEquals(UserMessages.NETWORK, error.message)
    }
}
