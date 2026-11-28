package ac.undip.sso.ui.feature

import ac.undip.sso.core.data.CacheKeys
import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.core.network.SiapProfile
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.ui.common.RefreshableLoadableData
import ac.undip.sso.ui.common.SkeletonBlock
import ac.undip.sso.ui.common.SkeletonGroup
import ac.undip.sso.ui.theme.AppCard
import ac.undip.sso.ui.theme.AppElevation
import ac.undip.sso.ui.theme.ThemeController
import ac.undip.sso.ui.theme.accentForeground
import ac.undip.sso.ui.theme.appCardColors
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp

// Compiled once: these run per row during composition.
private val WHITESPACE_REGEX = Regex("\\s+")

private data class PInfo(
    val label: String,
    val value: String,
    val masked: Boolean = false,
)

private data class PGroup(
    val name: String,
    val rows: List<PInfo>,
)

@Composable
fun ProfileScreen(
    repo: SsoRepository,
    themeController: ThemeController,
    onLogout: () -> Unit,
    debugContent: (@Composable () -> Unit)? = null,
) {
    val darkTheme = themeController.dark
    FeatureScreen(
        "Profil",
        headerAction = {
            IconButton(onClick = themeController::toggle) {
                Icon(
                    if (darkTheme) Icons.Outlined.LightMode else Icons.Outlined.DarkMode,
                    contentDescription = if (darkTheme) "Mode terang" else "Mode gelap",
                    tint = accentForeground(),
                )
            }
        },
    ) {
        Column(Modifier.fillMaxSize()) {
            debugContent?.invoke()
            RefreshableLoadableData(
                load = { repo.profile() },
                onRefresh = { repo.profile(force = true) },
                modifier = Modifier.weight(1f),
                emptyMessage = "Profil belum tersedia",
                state = repo.state(CacheKeys.PROFILE),
                staleService = UpstreamSessionService.SIAP,
                loading = { ProfileSkeleton() },
            ) { p ->
                ProfileContent(p)
            }
            // Tombol Logout adalah komponen bawaan aplikasi, bukan data backend:
            // selalu tampil, tidak ikut skeleton/menunggu muat profil.
            OutlinedButton(
                onClick = onLogout,
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                border = BorderStroke(1.dp, MaterialTheme.colorScheme.error),
                modifier =
                    Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                        .heightIn(min = 48.dp),
            ) {
                Icon(Icons.AutoMirrored.Outlined.Logout, contentDescription = null, modifier = Modifier.size(ButtonDefaults.IconSize))
                Spacer(Modifier.width(ButtonDefaults.IconSpacing))
                Text("Keluar")
            }
        }
    }
}

/**
 * Bentuk halaman Profil selama muat pertama: satu kartu identitas + dua kartu
 * grup field. Hanya area data backend yang di-skeleton — header dan tombol
 * Logout tetap tampil (lihat [ProfileScreen]).
 */
@Composable
private fun ProfileSkeleton() {
    SkeletonGroup {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            SkeletonBlock(Modifier.fillMaxWidth().height(176.dp), shape = RoundedCornerShape(12.dp))
            repeat(2) {
                SkeletonBlock(Modifier.fillMaxWidth().height(168.dp), shape = RoundedCornerShape(12.dp))
            }
        }
    }
}

@Composable
private fun ProfileContent(p: SiapProfile) {
    var showNamaIbu by remember { mutableStateOf(false) }
    val groups =
        listOf(
            PGroup(
                "Data Diri",
                listOf(
                    PInfo("NIM", p.nim),
                    PInfo("Nama Lengkap", p.nama),
                    PInfo("Fakultas", p.fakultas),
                    PInfo("Prodi", p.prodi),
                    PInfo("Angkatan", p.angkatan),
                ),
            ),
            PGroup(
                "Kependudukan",
                listOf(
                    PInfo("Tempat lahir", p.tempatLahir.orEmpty()),
                    PInfo("Tanggal lahir", formatIsoDateId(p.tanggalLahir.orEmpty())),
                    PInfo("NIK", p.nik.orEmpty()),
                    PInfo("Nama Ibu", p.namaIbu.orEmpty(), masked = true),
                    PInfo("Kode kewarganegaraan", p.kodeKewarganegaraan.orEmpty()),
                ),
            ),
            PGroup(
                "Kontak",
                listOf(
                    PInfo("Nomor HP", p.nomorHp.orEmpty()),
                    PInfo("Email SSO", p.emailSso.orEmpty()),
                    PInfo("Email pribadi", p.emailPribadi.orEmpty()),
                ),
            ),
            PGroup(
                "Alamat",
                listOf(
                    PInfo("Alamat Asal", p.alamatAsal.orEmpty()),
                    PInfo("Alamat Sekarang", p.alamatSekarang.orEmpty()),
                ),
            ),
        ).map { g -> g.copy(rows = g.rows.filter { it.value.isNotBlank() }) }

    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        // Identity header: initials, current semester, academic status.
        AppCard(colors = appCardColors(MaterialTheme.colorScheme.primaryContainer)) {
            Column(Modifier.fillMaxWidth().padding(24.dp), horizontalAlignment = Alignment.CenterHorizontally) {
                Avatar(p)
                Spacer(Modifier.height(16.dp))
                Text(
                    p.nama,
                    style = MaterialTheme.typography.headlineSmall,
                    fontWeight = FontWeight.Bold,
                    color = MaterialTheme.colorScheme.onPrimaryContainer,
                    textAlign = TextAlign.Center,
                )
                if (!p.semesterBerjalan.isNullOrBlank()) {
                    Text(
                        p.semesterBerjalan,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onPrimaryContainer.copy(alpha = 0.8f),
                    )
                }
                if (!p.status.isBlank()) {
                    Spacer(Modifier.height(12.dp))
                    Surface(shape = CircleShape, color = MaterialTheme.colorScheme.tertiaryContainer) {
                        Text(
                            p.status,
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.SemiBold,
                            color = MaterialTheme.colorScheme.onTertiaryContainer,
                            modifier = Modifier.padding(horizontal = 12.dp, vertical = 4.dp),
                        )
                    }
                }
            }
        }

        groups.forEach { group ->
            FieldGroup(group, maskShown = showNamaIbu, onToggleMask = { showNamaIbu = !showNamaIbu })
        }
    }
}

@Composable
private fun Avatar(p: SiapProfile) {
    val initials =
        p.nama
            .split(WHITESPACE_REGEX)
            .filter { it.isNotBlank() }
            .take(2)
            .joinToString("") { it.first().uppercase() }
            .ifBlank { "?" }
    val photo = p.fotoUrl?.takeIf { it.isNotBlank() }
    // Expressive "cookie" shape instead of a plain circle.
    val shape = MaterialShapes.Cookie9Sided.toShape()
    Box(
        Modifier
            .size(104.dp)
            .clip(shape)
            .background(MaterialTheme.colorScheme.primary, shape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            initials,
            style = MaterialTheme.typography.headlineMedium,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onPrimary,
        )
        // Loaded photo covers the initials (initial fallback stays visible beneath
        // if the image fails or is missing).
        if (photo != null) {
            ProfilePhoto(
                url = photo,
                contentDescription = "Foto profil",
                modifier = Modifier.matchParentSize(),
            )
        }
    }
}

/** Renders a group of label/value rows, with a reveal toggle when it holds a masked field (e.g. Nama Ibu). */
@Composable
private fun FieldGroup(
    group: PGroup,
    maskShown: Boolean = false,
    onToggleMask: (() -> Unit)? = null,
) {
    val hasMasked = group.rows.any { it.masked }
    AppCard {
        Column(Modifier.padding(16.dp)) {
            Text(
                group.name,
                style = MaterialTheme.typography.labelLarge,
                fontWeight = FontWeight.SemiBold,
                color = accentForeground(),
            )
            Spacer(Modifier.height(8.dp))
            group.rows.forEach { row ->
                InfoRow(row.label, if (row.masked && !maskShown) "********" else row.value)
            }
            if (hasMasked && onToggleMask != null) {
                Spacer(Modifier.height(4.dp))
                TextButton(onClick = onToggleMask) {
                    Text(if (maskShown) "Sembunyikan" else "Tampilkan", style = MaterialTheme.typography.labelLarge)
                }
            }
        }
    }
}

@Composable
private fun InfoRow(
    label: String,
    value: String,
) {
    Column(Modifier.fillMaxWidth()) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(value, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        Spacer(Modifier.height(6.dp))
    }
}
