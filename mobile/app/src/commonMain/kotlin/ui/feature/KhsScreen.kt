package ac.undip.sso.ui.feature

import ac.undip.sso.core.data.CacheKeys
import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.core.network.SiapNilai
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.ui.common.RefreshableLoadableData
import ac.undip.sso.ui.common.SkeletonBlock
import ac.undip.sso.ui.common.SkeletonGroup
import ac.undip.sso.ui.privacy.PrivateField
import ac.undip.sso.ui.privacy.PrivateText
import ac.undip.sso.ui.theme.AppCard
import ac.undip.sso.ui.theme.AppElevation
import ac.undip.sso.ui.theme.accentForeground
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp

@Composable
fun KhsScreen(
    repo: SsoRepository,
    onBack: () -> Unit,
    onOpenNilaiDetail: (SiapNilai) -> Unit = {},
) {
    FeatureScreen("KHS", onBack = onBack) {
        RefreshableLoadableData(
            load = { repo.khs() },
            onRefresh = { repo.khs(force = true) },
            emptyMessage = "Belum ada KHS",
            state = repo.state(CacheKeys.KHS),
            staleService = UpstreamSessionService.SIAP,
            loading = { KhsSkeleton() },
        ) { khs ->
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding =
                    androidx.compose.foundation.layout
                        .PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item {
                    AppCard(
                        Modifier.fillMaxWidth(),
                        level = AppElevation.Lifted,
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
                    ) {
                        Row(Modifier.padding(16.dp)) {
                            Column {
                                Text("IPK Kumulatif", style = MaterialTheme.typography.labelLarge)
                                Spacer(Modifier.height(2.dp))
                                PrivateText(formatIpk(khs.ipk), PrivateField.Ipk, style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
                items(khs.semesters, key = { it.semester }) { sem ->
                    AppCard(Modifier.fillMaxWidth()) {
                        Column(Modifier.padding(16.dp)) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(
                                    sem.semester,
                                    style = MaterialTheme.typography.titleMedium,
                                    fontWeight = FontWeight.SemiBold,
                                    color = accentForeground(),
                                )
                                Row {
                                    Text("IP ", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                    PrivateText(formatIpk(sem.ip), PrivateField.Ipk, style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                                }
                            }
                            if (sem.totalSks > 0) {
                                Row {
                                    Text(
                                        "SKS ",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                    PrivateText(
                                        formatSks(sem.totalSks),
                                        PrivateField.Sks,
                                        style = MaterialTheme.typography.labelMedium,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                }
                            }
                            Spacer(Modifier.height(8.dp))
                            semanticNilai(sem, onOpenNilaiDetail)
                        }
                    }
                }
            }
        }
    }
}

/** Skeleton KHS: kartu IPK + tiga kartu semester (bentuk yang sama dengan konten). */
@Composable
private fun KhsSkeleton() {
    SkeletonGroup {
        Column(
            Modifier
                .fillMaxSize()
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SkeletonBlock(
                Modifier
                    .fillMaxWidth()
                    .height(104.dp),
                shape = RoundedCornerShape(12.dp),
            )
            repeat(3) {
                SkeletonBlock(
                    Modifier
                        .fillMaxWidth()
                        .height(156.dp),
                    shape = RoundedCornerShape(12.dp),
                )
            }
        }
    }
}

@Composable
private fun semanticNilai(
    sem: ac.undip.sso.core.network.SiapKhsSemester,
    onOpenNilaiDetail: (SiapNilai) -> Unit,
) {
    if (sem.nilai.isEmpty()) {
        Text("Belum ada nilai", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        return
    }
    Column {
        sem.nilai.forEach { n ->
            // detailId = full `id#nim#kode` dari HTML KHS web; hanya matkul yg
            // web SIAP-nya menyediakan rincian komponen punya ini (semester
            // lama seperti 2024/2025 Ganjil tidak → tidak bisa di-tap).
            val clickable = n.detailId != null
            Row(
                Modifier
                    .fillMaxWidth()
                    .padding(vertical = 2.dp)
                    // Clip first so the ripple follows the row's rounded shape.
                    .clip(MaterialTheme.shapes.small)
                    .then(if (clickable) Modifier.clickable { onOpenNilaiDetail(n) } else Modifier)
                    .padding(horizontal = 4.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(
                        n.mataKuliah,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = FontWeight.Medium,
                        maxLines = 2,
                    )
                    Text(
                        "SKS ${formatSks(n.sks)}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                GradeBadge(n.nilaiHuruf)
            }
            HorizontalDivider()
        }
    }
}

/** Letter grade on a tonal pill so it scans faster than inline text. */
@Composable
private fun GradeBadge(grade: String) {
    Surface(
        shape = MaterialTheme.shapes.small,
        color = MaterialTheme.colorScheme.secondaryContainer,
        contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
    ) {
        PrivateText(
            grade.ifBlank { "—" },
            PrivateField.Nilai,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}
