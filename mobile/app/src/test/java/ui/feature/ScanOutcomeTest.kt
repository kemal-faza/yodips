package ac.undip.sso.ui.feature

import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.ErrorType
import ac.undip.sso.core.network.KehadiranResponse
import ac.undip.sso.core.network.MeResponse
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ScanOutcomeTest {
    // Success
    @Test
    fun `success maps to a Berhasil Absen caption`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "success", message = "Kehadiran tercatat")))
        assertTrue(out.success)
        assertEquals("Berhasil Absen", out.message)
    }

    @Test
    fun `documented success statuses blank 1 and true map to Berhasil Absen`() {
        for (status in listOf("", "1", "true")) {
            val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = status, message = null)))
            assertTrue("status '$status' must be success", out.success)
            assertEquals("Berhasil Absen", out.message)
        }
    }

    @Test
    fun `Success status with a different casing maps to Berhasil Absen`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "Success", message = "OK")))
        assertTrue(out.success)
        assertEquals("Berhasil Absen", out.message)
    }

    @Test
    fun `Sukses status maps to Berhasil Absen`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "Sukses", message = "Kehadiran tercatat")))
        assertTrue(out.success)
        assertEquals("Berhasil Absen", out.message)
    }

    @Test
    fun `OK status maps to Berhasil Absen`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "OK", message = null)))
        assertTrue(out.success)
        assertEquals("Berhasil Absen", out.message)
    }

    @Test
    fun `Berhasil status maps to Berhasil Absen`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "Berhasil", message = null)))
        assertTrue(out.success)
        assertEquals("Berhasil Absen", out.message)
    }

    @Test
    fun `unknown status maps to an unknown-status message instead of success or failure`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "weird", message = "Berhasil absen tersimpan")))
        assertFalse(out.success)
        assertTrue(out.message.contains("tidak dikenal", ignoreCase = true))
        assertTrue(out.message.contains("riwayat", ignoreCase = true))
    }

    @Test
    fun `fail failed and invalid statuses are failures`() {
        for (status in listOf("fail", "failed", "invalid", "false", "0")) {
            val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = status, message = null)))
            assertFalse("status $status must fail", out.success)
            assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
        }
    }

    @Test
    fun `success status with an Indonesian used-QR message still fails`() {
        val out =
            scanOutcome(
                ApiResult.Success(
                    KehadiranResponse(status = "success", message = "QR sudah digunakan"),
                ),
            )
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    @Test
    fun `non-success status without message maps to Kode QR tidak valid caption`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "error", message = null)))
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    @Test
    fun `error status with different casing maps to Kode QR tidak valid`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "Error", message = null)))
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    @Test
    fun `Gagal status maps to Kode QR tidak valid`() {
        val out = scanOutcome(ApiResult.Success(KehadiranResponse(status = "Gagal", message = null)))
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    @Test
    fun `status success but expired message still maps to Kode QR tidak valid`() {
        val out =
            scanOutcome(
                ApiResult.Success(
                    KehadiranResponse(status = "success", message = "Gagal: QRcode tidak valid atau sudah expired"),
                ),
            )
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    // Errors
    @Test
    fun `UNAUTHORIZED prompts re-login`() {
        val out = scanOutcome(ApiResult.Error(401, "Unauthorized", ErrorType.UNAUTHORIZED))
        assertFalse(out.success)
        assertTrue(out.message.contains("login ulang", ignoreCase = true))
    }

    @Test
    fun `NETWORK error mentions connectivity`() {
        val out = scanOutcome(ApiResult.Error(null, "host unreachable", ErrorType.NETWORK))
        assertFalse(out.success)
        assertTrue(out.message.contains("server", ignoreCase = true))
    }

    @Test
    fun `UPSTREAM business rejection shows Kode QR tidak valid`() {
        val out = scanOutcome(ApiResult.Error(400, "", ErrorType.UPSTREAM))
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    @Test
    fun `UPSTREAM ignores the raw SIAP message for a clean caption`() {
        val out =
            scanOutcome(
                ApiResult.Error(400, "Gagal: QRcode tidak valid atau sudah expired", ErrorType.UPSTREAM),
            )
        assertFalse(out.success)
        assertEquals("Kode QR tidak valid atau sudah kedaluwarsa.", out.message)
    }

    @Test
    fun `SERVER error uses the fallback text`() {
        val out = scanOutcome(ApiResult.Error(500, "boom", ErrorType.SERVER), fallback = "Coba lagi.")
        assertFalse(out.success)
        assertEquals("Coba lagi.", out.message)
    }

    @Test
    fun `SESSION_RECOVERED shows the recovery message instead of prompting re-login`() {
        val message = "Sesi SIAP pulih. Silakan scan ulang hanya jika presensi sebelumnya belum tercatat."
        val out = scanOutcome(ApiResult.Error(401, message, ErrorType.SESSION_RECOVERED))
        assertFalse(out.success)
        assertEquals(message, out.message)
        assertFalse(out.message.contains("login ulang", ignoreCase = true))
    }

    @Test
    fun `STALE_SESSION still prompts re-login`() {
        val out = scanOutcome(ApiResult.Error(401, "stale", ErrorType.STALE_SESSION))
        assertFalse(out.success)
        assertTrue(out.message.contains("login ulang", ignoreCase = true))
    }

    @Test
    fun `stale session marks the outcome as stale`() {
        val outcome = scanOutcome(
            ApiResult.Error(401, "Sesi SIAP kedaluwarsa", ErrorType.STALE_SESSION),
        )
        assertTrue(outcome.staleSession)
    }

    @Test
    fun `preflight allows the camera only when SIAP is valid`() {
        assertTrue(scanAllowed(MeResponse(hasSiap = true)))
        assertFalse(scanAllowed(MeResponse(hasSiap = false)))
    }
}
