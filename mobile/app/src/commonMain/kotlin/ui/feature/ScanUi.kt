package ac.undip.sso.ui.feature

import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.ErrorType
import ac.undip.sso.core.network.KehadiranResponse
import ac.undip.sso.core.network.MeResponse
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.core.network.UserMessages
import ac.undip.sso.ui.common.LoadableData
import ac.undip.sso.ui.common.StaleSessionState
import ac.undip.sso.ui.navigation.LocalAppNavigation
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.ContainedLoadingIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback

/** Vibrates once when an attendance scan succeeds (camera or gallery). */
@Composable
internal fun ScanSuccessHaptic(outcome: ScanOutcome?) {
    val haptic = LocalHapticFeedback.current
    LaunchedEffect(outcome) {
        if (outcome?.success == true) haptic.performHapticFeedback(HapticFeedbackType.Confirm)
    }
}

/**
 * Result of interpreting a presence (absen) attendance response, for surfacing
 * in the QR scan UI. Pure so it is unit-testable without camera/network.
 */
data class ScanOutcome(
    val success: Boolean,
    val message: String,
    val staleSession: Boolean = false,
)

/**
 * Map the backend presence-proxy result ([SsoRepository.markKehadiran]) to a
 * concise user-facing outcome. The backend passes through SIAP's own message
 * for a business rejection (e.g. an expired/consumed QR); the /me-grade failures
 * (no-session, network, 5xx) get a generic prompt.
 */
fun scanOutcome(
    result: ApiResult<KehadiranResponse>,
    fallback: String = "Gagal mencatat kehadiran.",
): ScanOutcome =
    when (result) {
        is ApiResult.Success -> {
            // Status SIAP tidak konsisten (success/"", "1", "true", ...). Pakai
            // daftar eksplisit: status sukses terdokumentasi -> sukses; status
            // gagal eksplisit/pesan gagal -> gagal; sisanya "tidak dikenal" agar
            // user cek riwayat, bukan false-positive maupun false-negative.
            val status = result.data.status.trim().lowercase()
            val message = result.data.message.orEmpty()
            val failureMessage =
                listOf(
                    "tidak valid",
                    "expired",
                    "kedaluwarsa",
                    "gagal",
                    "sudah digunakan",
                    "sudah dipakai",
                    "invalid",
                    "fail",
                    "error",
                ).any { message.contains(it, ignoreCase = true) }
            val isSuccessStatus =
                status in setOf("", "1", "true", "success", "sukses", "ok", "berhasil")
            val isFailureStatus =
                status in setOf("0", "false", "error", "gagal", "fail", "failed", "invalid")
            when {
                !failureMessage && isSuccessStatus ->
                    ScanOutcome(success = true, message = "Berhasil Absen")
                failureMessage || isFailureStatus ->
                    ScanOutcome(success = false, message = UserMessages.QR_INVALID)
                else ->
                    ScanOutcome(
                        success = false,
                        message = "Status presensi tidak dikenal. Cek riwayat kehadiran.",
                    )
            }
        }

        is ApiResult.Error -> {
            when (result.type) {
                ErrorType.UNAUTHORIZED -> {
                    ScanOutcome(false, "Sesi berakhir. Silakan login ulang.")
                }

                ErrorType.NETWORK -> {
                    ScanOutcome(false, "Tidak dapat terhubung ke server.")
                }

                ErrorType.UPSTREAM -> {
                    ScanOutcome(false, UserMessages.QR_INVALID)
                }

                ErrorType.STALE_SESSION -> {
                    ScanOutcome(false, "Sesi SIAP kedaluwarsa. Silakan login ulang.", staleSession = true)
                }

                ErrorType.SESSION_RECOVERED -> {
                    ScanOutcome(false, result.message)
                }

                ErrorType.RECOVERY_UNSUPPORTED -> {
                    ScanOutcome(false, result.message)
                }

                ErrorType.NOT_FOUND, ErrorType.SERVER -> {
                    ScanOutcome(false, fallback)
                }
            }
        }
    }

private const val SCAN_SESSION_MAX_AGE_MS = 60_000L

/** Scan needs a valid SIAP session; Kulon/SSO alone cannot record attendance. */
internal fun scanAllowed(me: MeResponse): Boolean = me.hasSiap

/**
 * QR presence scanner entry point. The common preflight gates the platform
 * camera on a live SIAP session so a stale session shows a re-login CTA
 * instead of a camera that can only fail on submit.
 */
@Composable
internal fun ScanScreen(repo: SsoRepository) {
    val nav = LocalAppNavigation.current
    FeatureScreen(
        title = "Scan QR",
        onBack = nav?.let { { it.onNavigateDashboard() } },
    ) {
        LoadableData(
            // Reuse the boot-time `/me` when it is recent: the backend's own
            // probe cache is 60 s, so a fresher check would return the same.
            load = { repo.sessionStatus(maxAgeMs = SCAN_SESSION_MAX_AGE_MS) },
            loading = {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    ContainedLoadingIndicator()
                }
            },
        ) { me ->
            if (scanAllowed(me)) {
                ScanCamera(repo)
            } else {
                StaleSessionState(UpstreamSessionService.SIAP)
            }
        }
    }
}

@Composable
internal expect fun ScanCamera(repo: SsoRepository)
