package ac.undip.sso.core.data

import ac.undip.sso.core.network.ApiHttpException
import ac.undip.sso.core.network.BackendCodes
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.advanceTimeBy
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

@OptIn(kotlinx.coroutines.ExperimentalCoroutinesApi::class)
class SessionRefreshLoopTest {
    @Test
    fun `foreground loop retries at interval and reports a dead session`() = runTest {
        var calls = 0
        var expired = false

        backgroundScope.launch {
            runSessionRefreshLoop(
                ensureFresh = {
                    calls += 1
                    if (calls == 2) {
                        SessionRefresher.RefreshResult.DEAD_SESSION
                    } else {
                        SessionRefresher.RefreshResult.SUCCESS
                    }
                },
                onDeadSession = { expired = true },
                intervalMs = 1_000,
            )
        }

        runCurrent()
        assertEquals(1, calls)
        assertTrue(!expired)

        advanceTimeBy(1_000)
        runCurrent()

        assertEquals(2, calls)
        assertTrue(expired)
    }

    // Regression: a corrupt stored token answers INVALID_TOKEN to refresh.
    // The loop must terminate via the dead-session path after ONE probe —
    // previously this mapped to REJECTED and the loop re-probed the same
    // unusable token every interval, forever.
    @Test
    fun `loop stops after one INVALID_TOKEN refresh instead of retrying forever`() = runTest {
        var refreshCalls = 0
        var deadNotifications = 0
        val refresher = SessionRefresher(
            scope = backgroundScope,
            refreshToken = {
                refreshCalls += 1
                throw ApiHttpException(401, "Token tidak valid", BackendCodes.INVALID_TOKEN)
            },
            tokenStore = null,
            onSessionExpired = {},
        )

        backgroundScope.launch {
            runSessionRefreshLoop(
                ensureFresh = { refresher.tryRefresh() },
                onDeadSession = { deadNotifications += 1 },
                intervalMs = 1_000,
            )
        }

        runCurrent()
        assertEquals(1, refreshCalls)
        assertEquals(1, deadNotifications)

        advanceTimeBy(10_000)
        runCurrent()
        assertEquals(1, refreshCalls)
        assertEquals(1, deadNotifications)
    }
}
