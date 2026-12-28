package ac.undip.sso.core.data

import ac.undip.sso.core.network.ApiHttpException
import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.BackendCodes
import ac.undip.sso.core.network.Backend
import ac.undip.sso.core.network.ErrorType
import ac.undip.sso.core.network.UserMessages
import ac.undip.sso.core.network.isServiceStaleCode
import ac.undip.sso.core.network.jwtExpiryEpochSeconds
import ac.undip.sso.nowMs
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.async
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerializationException

/** HTTP status → coarse [ErrorType] for every non-401 backend failure. */
fun typeForHttp(code: Int): ErrorType =
    when (code) {
        401 -> ErrorType.UNAUTHORIZED
        404 -> ErrorType.NOT_FOUND
        in 400..499 -> ErrorType.UPSTREAM
        else -> ErrorType.SERVER
    }

/**
 * Refresh proaktif bila JWT tinggal ≤ 5 menit lagi. Cukup lega untuk JWT 12h
 * (hampir tak pernah menembak) sekaligus menutup JWT ber-TTL pendek: setiap
 * app dibuka/foreground lagi token dirotasi sebelum sempat 401.
 */
const val DEFAULT_REFRESH_LEEWAY_SECONDS: Long = 300L

/**
 * Session refresh + error taxonomy, extracted from SsoRepository so the
 * taxonomy is reusable by push/session paths and refresh single-flight is
 * testable without cache machinery.
 *
 * Maps every suspend block into [ApiResult]. On a retryable 401 it triggers a
 * SINGLE-FLIGHT refresh via the shared [SessionFlight] primitive (ADR-0003) —
 * N concurrent 401s issue exactly ONE refresh POST, with one kotlinx-Mutex
 * race policy instead of the previous unsynchronized raw Deferred.
 * On dead session [onSessionExpired] fires (universal re-login dialog); on a
 * network failure no dialog fires (server down != dead session).
 *
 * STALE CLASSIFICATION: a 401 is "upstream stale" when its call site sets
 * [serviceStale] (a scraper route) OR the backend envelope carried a
 * [SERVICE_STALE_CODES] code. The code fallback is the contract-driven half of
 * candidate #5 — it does not depend on the route flag staying in sync.
 */
class SessionRefresher(
    private val scope: CoroutineScope,
    private val refreshToken: suspend () -> String,
    private val tokenStore: TokenStoreLike?,
    private val onSessionExpired: () -> Unit,
) {
    enum class RefreshResult { SUCCESS, DEAD_SESSION, REJECTED, NETWORK_FAILURE }

    private companion object {
        const val REFRESH_IDENTITY = "session-refresh"
    }

    private val refreshFlight = SessionFlight<RefreshResult>()
    private val lifecycleMutex = Mutex()
    private var lifecycleEpoch = 0L
    private var active = true

    /** Fence any outstanding refresh before logout clears persisted credentials. */
    suspend fun clearForLogout() = lifecycleMutex.withLock {
        active = false
        lifecycleEpoch += 1
    }

    /** A newly established login owns a new refresh epoch. */
    suspend fun resumeForNewSession() = lifecycleMutex.withLock {
        lifecycleEpoch += 1
        active = true
    }

    /**
     * Single-flight refresh: concurrent 401s share one in-flight refresh, so N
     * parallel 401s issue exactly ONE refresh POST. Returns the outcome so the
     * caller can distinguish a genuinely dead session (dialog) from a network
     * blip (no dialog). The work runs in the repository-owned [scope] so a
     * caller (a screen) leaving does not cancel it; the shared outcome is
     * published from inside that job to every joiner.
     */
    suspend fun tryRefresh(): RefreshResult {
        val (requestEpoch, expectedToken) = lifecycleMutex.withLock {
            if (!active) return RefreshResult.REJECTED
            lifecycleEpoch to tokenStore?.currentToken()
        }
        val claim = refreshFlight.claim("$REFRESH_IDENTITY:$requestEpoch")
        if (!claim.isOwner) return refreshFlight.join(claim)
        return scope.async {
            try {
                performRefresh(requestEpoch, expectedToken).also { refreshFlight.release(claim, it) }
            } catch (e: Throwable) {
                refreshFlight.fail(claim, e)
                throw e
            }
        }.await()
    }

    /**
     * Refresh PROAKTIF: rotasi JWT sebelum kedaluwarsa supaya kembali ke app
     * setelah didiamkan tidak memunculkan 401 — dan dialog "Sesi Berakhir" —
     * untuk sesi yang sebenarnya masih hidup (backend `/auth/refresh` sengaja
     * menerima token yang sudah expired, lihat `ignoreExpiration`).
     *
     * No-op (SUCCESS) bila tidak ada token, token bukan JWT yang bisa dibaca,
     * atau `exp` masih lebih jauh dari [leewaySeconds]. Tidak memicu dialog
     * sendiri; `DEAD_SESSION` dibiarkan ditangani pemanggil (boot gate / 401).
     */
    suspend fun ensureFresh(
        token: String? = Backend.authToken,
        nowEpochSeconds: Long = nowMs() / 1000,
        leewaySeconds: Long = DEFAULT_REFRESH_LEEWAY_SECONDS,
    ): RefreshResult {
        if (token.isNullOrBlank()) return RefreshResult.SUCCESS
        val exp = jwtExpiryEpochSeconds(token) ?: return RefreshResult.SUCCESS
        if (exp - nowEpochSeconds > leewaySeconds) return RefreshResult.SUCCESS
        return tryRefresh()
    }

    private suspend fun performRefresh(requestEpoch: Long, expectedToken: String?): RefreshResult {
        return try {
            if (!lifecycleMutex.withLock { active && lifecycleEpoch == requestEpoch }) {
                return RefreshResult.REJECTED
            }
            val newJwt = refreshToken()
            lifecycleMutex.withLock {
                if (!active || lifecycleEpoch != requestEpoch) return@withLock RefreshResult.REJECTED
                // Compare and rotate without replaying a cookie snapshot: a
                // newer login or concurrent cookie renewal must survive.
                if (tokenStore != null && !tokenStore.replaceTokenIfCurrent(expectedToken, newJwt)) {
                    return@withLock RefreshResult.REJECTED
                }
                Backend.authToken = newJwt
                RefreshResult.SUCCESS
            }
        } catch (e: ApiHttpException) {
            if (!lifecycleMutex.withLock { active && lifecycleEpoch == requestEpoch }) {
                return RefreshResult.REJECTED
            }
            when {
                // Both terminal refresh codes mean the stored credential can
                // never be refreshed: SESSION_DEAD = session record gone,
                // INVALID_TOKEN = JWT unverifiable/legacy claims. The token
                // stays rejected either way; the only recovery is the
                // re-login dialog, so both surface as DEAD_SESSION. Mapping
                // INVALID_TOKEN to REJECTED instead stranded the user on a
                // retry button that replays the same unusable token forever
                // (and kept the 60s refresh loop alive indefinitely).
                e.status == 401 &&
                    (e.code == BackendCodes.SESSION_DEAD ||
                        e.code == BackendCodes.INVALID_TOKEN) ->
                    RefreshResult.DEAD_SESSION
                e.status == 401 -> RefreshResult.REJECTED
                else -> RefreshResult.NETWORK_FAILURE
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            RefreshResult.NETWORK_FAILURE // do NOT fire the dialog (wasmJs has no IOException)
        }
    }

    /**
     * Maps every backend call into [ApiResult] (see [ErrorType]). On 401:
     * - If !retryable (POST path like markKehadiran): no refresh attempted;
     *   serviceStale 401 → upstream data gagal (error per-layar).
     * - If retryable: single-flight refresh, then retries block() once.
     *
     * [serviceStale] marks calls whose data is scraped from Kulon/SIAP with the
     * user's stored cookies: their 401 means the UPSTREAM session died while
     * the JWT may still be valid, mapped to [ErrorType.STALE_SESSION]. A backend
     * envelope carrying a [SERVICE_STALE_CODES] code is treated the same way.
     *
     * DIALOG POLICY: an explicit terminal code opens the global login dialog
     * — `SESSION_DEAD` on any call, and `INVALID_TOKEN` when it comes from
     * the refresh probe (see [performRefresh]). Other 401s stay local,
     * including codeless/unclassified refresh rejections and protected
     * routes that return an unclassified 401.
     */
    suspend fun <T> safe(
        retryable: Boolean = true,
        serviceStale: Boolean = false,
        block: suspend () -> T,
    ): ApiResult<T> {
        val requestEpoch = lifecycleMutex.withLock { lifecycleEpoch }
        suspend fun expireIfCurrent() = lifecycleMutex.withLock {
            if (active && lifecycleEpoch == requestEpoch) onSessionExpired()
        }
        return try {
            ApiResult.Success(block())
        } catch (e: ApiHttpException) {
            if (e.status == 401 && e.code == BackendCodes.SESSION_DEAD) {
                expireIfCurrent()
                return failure(e.status, ErrorType.UNAUTHORIZED, e.code)
            }
            val stale = serviceStale || isServiceStaleCode(e.code)
            val staleType = if (stale) ErrorType.STALE_SESSION else ErrorType.UNAUTHORIZED
            if (e.status == 401) {
                if (!retryable) {
                    return failure(e.status, staleType, e.code)
                }
                when (tryRefresh()) {
                    RefreshResult.SUCCESS -> {
                        try {
                            ApiResult.Success(block())
                        } catch (e2: ApiHttpException) {
                            if (e2.status == 401 && e2.code == BackendCodes.SESSION_DEAD) {
                                expireIfCurrent()
                                return failure(e2.status, ErrorType.UNAUTHORIZED, e2.code)
                            }
                            val t = typeForHttp(e2.status)
                            // JWT segar PASTI lolos JwtAuthGuard → 401 pada
                            // retry = upstream stale (serviceStale). Endpoint
                            // non-upstream yang masih 401 = sesi bermasalah.
                            val staleRetry = serviceStale || isServiceStaleCode(e2.code)
                            failure(
                                e2.status,
                                if (t == ErrorType.UNAUTHORIZED) {
                                    if (staleRetry) ErrorType.STALE_SESSION else ErrorType.UNAUTHORIZED
                                } else {
                                    t
                                },
                                e2.code,
                            )
                        }
                    }
                    RefreshResult.DEAD_SESSION -> {
                        expireIfCurrent()
                        failure(e.status, ErrorType.UNAUTHORIZED, e.code)
                    }
                    RefreshResult.REJECTED -> failure(e.status, ErrorType.UNAUTHORIZED, e.code)
                    RefreshResult.NETWORK_FAILURE -> failure(null, ErrorType.NETWORK)
                }
            } else {
                failure(e.status, typeForHttp(e.status), e.code)
            }
        } catch (e: SerializationException) {
            ApiResult.Error(null, UserMessages.UNPARSEABLE, ErrorType.SERVER)
        } catch (e: Exception) {
            // Network or generic error. IOException is JVM-only; wasmJs uses
            // Exception for network failures. The message text only CLASSIFIES
            // the failure — it is never rendered (see [failure]).
            val msg = e.message.orEmpty()
            val isNetwork = msg.contains("connect", ignoreCase = true) ||
                msg.contains("econn", ignoreCase = true) ||
                msg.contains("timeout", ignoreCase = true) ||
                msg.contains("timed out", ignoreCase = true) ||
                msg.contains("network", ignoreCase = true) ||
                msg.contains("offline", ignoreCase = true) ||
                msg.contains("unreachable", ignoreCase = true) ||
                msg.contains("fetch", ignoreCase = true) ||
                msg.contains("resolve", ignoreCase = true) ||
                msg.contains("socket", ignoreCase = true)
            val type = if (isNetwork) ErrorType.NETWORK else ErrorType.SERVER
            ApiResult.Error(null, UserMessages.forError(type), type)
        }
    }

    /**
     * The only place that turns a transport outcome into an [ApiResult.Error]:
     * `message` always comes from the copy catalog, never from the response.
     */
    private fun failure(
        status: Int?,
        type: ErrorType,
        code: String? = null,
    ): ApiResult.Error =
        ApiResult.Error(status, UserMessages.forError(type, status, code), type)
}
