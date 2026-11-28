package ac.undip.sso.ui.feature

import ac.undip.sso.core.data.CacheKeys
import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.nowMs
import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.ErrorType
import ac.undip.sso.core.network.SiapAbsen
import ac.undip.sso.core.network.SiapIrsMataKuliah
import ac.undip.sso.core.network.SiapJadwal
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.ui.common.AppPullToRefreshBox
import ac.undip.sso.ui.common.LoadableData
import ac.undip.sso.ui.common.REFRESH_COOLDOWN_MS
import ac.undip.sso.ui.common.SkeletonBlock
import ac.undip.sso.ui.common.SkeletonGroup
import ac.undip.sso.ui.common.StaleSessionState
import ac.undip.sso.ui.theme.AppCard
import ac.undip.sso.ui.theme.AppElevation
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

// Compiled once: these run per row during composition.
private val SEMESTER_BERJALAN_REGEX = Regex("""(\d{4})/\d{4}\s+(\w+)""")

/**
 * Ordinal semester from the profile's starting year + current term label.
 * "2024" + "2026/2027 Ganjil" => (2026-2024)*2 + 1 = semester 5.
 */
internal fun semesterOrdinal(
    angkatan: String,
    semesterBerjalan: String?,
): Int? {
    if (angkatan.isBlank() || semesterBerjalan.isNullOrBlank()) return null
    val m = SEMESTER_BERJALAN_REGEX.find(semesterBerjalan.trim()) ?: return null
    val tahunMulai = m.groupValues[1].toIntOrNull() ?: return null
    val ak = angkatan.toIntOrNull() ?: return null
    if (tahunMulai < ak) return null
    val withinYear = if (m.groupValues[2].equals("Genap", ignoreCase = true)) 2 else 1
    return (tahunMulai - ak) * 2 + withinYear
}

/**
 * Build the jadwal view-model for one IRS course. The IRS payload only carries
 * kode/nama/sks/kelas/status — ruang & waktu di-join dari `repo.jadwal()`
 * (SIAP `get_jadwal` feed, match by nama matkul) supaya kartu IRS setara dengan
 * kartu Jadwal; absen (kehadiran) di-join dari `repo.absen()`.
 */
internal fun irsJadwal(mk: SiapIrsMataKuliah, jadwalByNama: Map<String, SiapJadwal>): SiapJadwal {
    val joined = jadwalByNama[mk.nama.trim().lowercase()]
    return SiapJadwal(
        kode = joined?.kode ?: mk.kode,
        // Hari ikut di-join: kartu IRS tidak dikelompokkan per tanggal, jadi
        // tanpa `hari` user tidak tahu kuliahnya jatuh di hari apa.
        hari = joined?.hari.orEmpty(),
        matakuliah = cleanCourseName(mk.nama),
        ruang = joined?.ruang ?: mk.ruang,
        waktu = joined?.waktu ?: mk.jadwal.orEmpty(),
        sks = mk.sks,
    )
}

/**
 * Kartu IRS di-dedupe by kode MIK (fallback nama): backend kini mengembalikan
 * hanya mata kuliah semester berjalan, tapi baris ganda upstream (dan kursus
 * yang muncul pada jadwal yang sama) masih bisa muncul berulang. Mirror web
 * `dedupeSchedule`. Occurrence pertama menang.
 */
internal fun dedupeIrsMk(list: List<SiapIrsMataKuliah>): List<SiapIrsMataKuliah> =
    list.distinctBy { it.kode.ifBlank { it.nama }.trim().lowercase() }

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun IrsScreen(
    repo: SsoRepository,
    onBack: () -> Unit,
) {
    // Nama dosen per matkul di-join dari GET /api/siap/lecturers (parse get_irs,
    // key = kode MIK); endpoint /api/siap/irs tidak menyertakan kolom dosen.
    var lecturerByKode by remember { mutableStateOf(emptyMap<String, String>()) }
    var jadwalByNama by remember { mutableStateOf(emptyMap<String, SiapJadwal>()) }
    var absenByNama by remember { mutableStateOf(emptyMap<String, SiapAbsen>()) }
    var absenByKode by remember { mutableStateOf(emptyMap<String, SiapAbsen>()) }
    // A join source (absen/lecturers/jadwal) can be stale without the IRS list
    // itself failing; surface one CTA instead of silently dropping that data.
    var joinsStale by remember { mutableStateOf(false) }
    FeatureScreen("IRS", onBack = onBack) {
        var refreshTick by remember { mutableIntStateOf(0) }
        var isRefreshing by remember { mutableStateOf(false) }
        val lastRefreshAt = remember { arrayOf(0L) }
        val scope = rememberCoroutineScope()
        AppPullToRefreshBox(
            isRefreshing = isRefreshing,
            onRefresh = {
                val now = nowMs()
                if (now - lastRefreshAt[0] < REFRESH_COOLDOWN_MS) return@AppPullToRefreshBox
                lastRefreshAt[0] = now
                isRefreshing = true
                scope.launch {
                    coroutineScope {
                        launch { repo.profile(force = true) }
                        launch { repo.lecturers(force = true) }
                        launch { repo.jadwal(force = true) }
                        launch { repo.absen(force = true) }
                        launch { repo.irs(force = true) }
                    }
                    refreshTick++
                    isRefreshing = false
                }
            },
            modifier = Modifier.fillMaxSize(),
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                // Semester — derived from the profile (the IRS payload itself carries no label).
                LoadableData(
                    load = { repo.profile() },
                    emptyMessage = "",
                    refreshTrigger = refreshTick,
                    state = repo.state(CacheKeys.PROFILE),
                    loading = { IrsSemesterSkeleton() },
                ) { profile ->
                    val ordinal = semesterOrdinal(profile.angkatan, profile.semesterBerjalan)
                    AppCard(
                        level = AppElevation.Lifted,
                        colors = CardDefaults.cardColors(
                            containerColor = MaterialTheme.colorScheme.secondaryContainer,
                            contentColor = MaterialTheme.colorScheme.onSecondaryContainer,
                        ),
                    ) {
                        Column(Modifier.fillMaxWidth().padding(16.dp)) {
                            Text(
                                if (ordinal != null) "Semester $ordinal" else "Semester",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                            )
                            if (!profile.semesterBerjalan.isNullOrBlank()) {
                                Text(
                                    profile.semesterBerjalan!!,
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                )
                            }
                        }
                    }
                }

                LoadableData(
                    load = {
                        joinsStale = false
                        // Halaman IRS = data jarang berubah: join lookup dibaca
                        // cache-only juga, supaya masuk halaman tidak memicu
                        // request background. Pull-to-refresh yang meng-force.
                        // Semua sumber dimuat paralel: daftar IRS tampil lewat
                        // `state` begitu irs() selesai, join menyusul.
                        coroutineScope {
                            launch {
                                when (val r = repo.lecturers(revalidate = false)) {
                                    is ApiResult.Success -> {
                                        lecturerByKode =
                                            r.data.filter { it.dosen.isNotBlank() }.associate { it.kode to it.dosen }
                                    }

                                    is ApiResult.Error -> {
                                        if (r.type == ErrorType.STALE_SESSION) joinsStale = true
                                    }
                                }
                            }
                            launch {
                                when (val r = repo.jadwal(revalidate = false)) {
                                    is ApiResult.Success -> {
                                        jadwalByNama = r.data
                                            .filter { it.matakuliah.isNotBlank() && it.tanggal.isNotBlank() }
                                            .distinctBy { it.matakuliah.trim().lowercase() }
                                            .associate { it.matakuliah.trim().lowercase() to it }
                                    }

                                    is ApiResult.Error -> {
                                        if (r.type == ErrorType.STALE_SESSION) joinsStale = true
                                    }
                                }
                            }
                            launch {
                                when (val r = repo.absen(revalidate = false)) {
                                    is ApiResult.Success -> {
                                        absenByNama = r.data.associate { it.nama.trim().lowercase() to it }
                                        // Join by kode MIK lebih tahan terhadap perbedaan
                                        // format nama antar payload SIAP; nama tetap
                                        // dipakai sebagai fallback (backend lama).
                                        absenByKode =
                                            r.data.filter { it.kode.isNotBlank() }.associate { it.kode to it }
                                    }

                                    is ApiResult.Error -> {
                                        if (r.type == ErrorType.STALE_SESSION) joinsStale = true
                                    }
                                }
                            }
                            repo.irs()
                        }
                    },
                    emptyMessage = "Belum ada IRS",
                    refreshTrigger = refreshTick,
                    state = repo.state(CacheKeys.IRS),
                    staleService = UpstreamSessionService.SIAP,
                    loading = { IrsSkeleton() },
                ) { irs ->
                    if (joinsStale) {
                        StaleSessionState(UpstreamSessionService.SIAP)
                    }
                    val mks = remember(irs) { dedupeIrsMk(irs.mataKuliah) }
                    AppCard(Modifier.fillMaxWidth()) {
                        Row(Modifier.fillMaxWidth().padding(16.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                            Text("${mks.size} mata kuliah", style = MaterialTheme.typography.bodyMedium)
                            Text(
                                "Total SKS ${formatSks(irs.totalSks)}",
                                style = MaterialTheme.typography.bodyMedium,
                                fontWeight = FontWeight.Medium,
                            )
                        }
                    }
                    Spacer(Modifier.height(4.dp))
                    mks.forEach { mk ->
                        ScheduleCard(
                            j = irsJadwal(mk, jadwalByNama),
                            lecturer = lecturerByKode[mk.kode] ?: mk.dosen,
                            absen = absenByKode[mk.kode] ?: absenByNama[mk.nama.trim().lowercase()],
                            kode = mk.kode,
                            showDay = true,
                        )
                    }
                }
            }
        }
    }
}

/** Skeleton satu kartu untuk bagian semester (data profil) di atas IRS. */
@Composable
private fun IrsSemesterSkeleton() {
    SkeletonGroup {
        SkeletonBlock(
            Modifier
                .fillMaxWidth()
                .height(84.dp),
            shape = MaterialTheme.shapes.large,
        )
    }
}

/** Skeleton daftar IRS: kartu ringkasan + tiga kartu mata kuliah. */
@Composable
private fun IrsSkeleton() {
    SkeletonGroup {
        Column(
            Modifier.fillMaxWidth(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SkeletonBlock(
                Modifier
                    .fillMaxWidth()
                    .height(56.dp),
                shape = MaterialTheme.shapes.large,
            )
            repeat(3) {
                SkeletonBlock(
                    Modifier
                        .fillMaxWidth()
                        .height(118.dp),
                    shape = MaterialTheme.shapes.large,
                )
            }
        }
    }
}