package ac.undip.sso.core.network

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * Regression guard for the refresh path: Backend.refresh() must carry the
 * envelope code so SessionRefresher can tell a dead session (SESSION_DEAD →
 * global re-login) from any other 401. The extractor is the single owner
 * shared by refresh, handoff, and KtorSsoApi's error path.
 */
class BackendErrorCodeTest {
    @Test
    fun `lifts SESSION_DEAD from the backend refresh envelope`() {
        val body = """{"message":"Sesi berakhir. Silakan login ulang","code":"SESSION_DEAD"}"""
        assertEquals("SESSION_DEAD", errorCode(body))
    }

    @Test
    fun `lifts service-stale codes from the envelope`() {
        assertEquals("KULON_STALE", errorCode("""{"message":"x","code":"KULON_STALE"}"""))
        assertEquals("SIAP_STALE", errorCode("""{"code":"SIAP_STALE"}"""))
    }

    @Test
    fun `null for missing blank or non-string code`() {
        assertNull(errorCode("""{"message":"x"}"""))
        assertNull(errorCode("""{"code":""}"""))
        assertNull(errorCode("""{"code":401}"""))
    }

    @Test
    fun `null for non-JSON or empty bodies`() {
        assertNull(errorCode("<html>bad gateway</html>"))
        assertNull(errorCode(""))
        assertNull(errorCode("[]"))
    }
}
