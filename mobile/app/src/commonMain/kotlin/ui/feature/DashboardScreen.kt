@file:OptIn(kotlin.time.ExperimentalTime::class)
package ac.undip.sso.ui.feature

import ac.undip.sso.core.data.CacheKeys
import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.SiapJadwal
import ac.undip.sso.core.network.SiapProfile
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.ui.common.AppPullToRefreshBox
import ac.undip.sso.ui.common.LoadableData
import ac.undip.sso.ui.common.REFRESH_COOLDOWN_MS
import ac.undip.sso.ui.common.StaleSessionState
import ac.undip.sso.ui.common.isStaleForService
import ac.undip.sso.ui.common.SkeletonBlock
import ac.undip.sso.ui.common.SkeletonGroup
import ac.undip.sso.ui.privacy.PrivateField
import ac.undip.sso.ui.privacy.PrivateText
import ac.undip.sso.ui.theme.AppCard
import ac.undip.sso.ui.theme.accentForeground
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Description
import androidx.compose.material.icons.filled.ListAlt
import androidx.compose.material.icons.filled.MenuBook
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialShapes
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.toShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.datetime.Instant
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import ac.undip.sso.nowMs

// Compiled once: these run per row during composition.
private val CLOCK_REGEX = Regex("""^(\d{1,2}):(\d{2})$""")
private val WAKTU_REGEX =
    Regex("""(\d{1,2}):(\d{2})(?::\d{2})?\s*s/d\s*(\d{1,2}):(\d{2})(?::\d{2})?""", RegexOption.IGNORE_CASE)

internal const val DashboardContentBottomPadding = 32

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DashboardScreen(
    repo: SsoRepository,
    onOpenIrs: () -> Unit,
    onOpenKhs: () -> Unit,
    onOpenNotifications: () -> Unit = {},
    onOpenCourses: () -> Unit = {},
) {
    var refreshTick by remember { mutableIntStateOf(0) }
    var isRefreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val lastRefreshAt = remember { arrayOf(0L) }
    val profile by remember(repo) { requireNotNull(repo.state<SiapProfile>(CacheKeys.PROFILE)) }.collectAsState()

    // A dead SIAP session affects every section below: show one re-login CTA
    // instead of four stacked stale cards.
    val p = profile
    if (p is ApiResult.Error && isStaleForService(p.type, UpstreamSessionService.SIAP)) {
        StaleSessionState(UpstreamSessionService.SIAP)
        return
    }

    AppPullToRefreshBox(
        isRefreshing = isRefreshing,
        onRefresh = {
            val now = nowMs()
            if (now - lastRefreshAt[0] < REFRESH_COOLDOWN_MS) return@AppPullToRefreshBox
            lastRefreshAt[0] = now
            isRefreshing = true
            refreshTick++
            scope.launch {
                repo.profile(force = true)
                isRefreshing = false
            }
        },
        modifier = Modifier.fillMaxSize(),
    ) {
        DashboardContent(repo, onOpenIrs, onOpenKhs, onOpenNotifications, onOpenCourses, refreshTick)
    }
}

/** Greeting placeholder while the profile loads; keeps the header height stable. */
@Composable
private fun DashboardHeaderSkeleton() {
    SkeletonGroup {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            SkeletonBlock(Modifier.fillMaxWidth(0.62f).height(30.dp))
            SkeletonBlock(Modifier.fillMaxWidth(0.48f).height(16.dp))
        }
    }
}

/**
 * Every section loads independently and in parallel: the profile only drives
 * the greeting, so a slow SIAP profile scrape no longer delays stats, the
 * upcoming classes, or the charts.
 */
@Composable
private fun DashboardContent(
    repo: SsoRepository,
    onOpenIrs: () -> Unit,
    onOpenKhs: () -> Unit,
    onOpenNotifications: () -> Unit,
    onOpenCourses: () -> Unit,
    refreshTick: Int,
) {
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(start = 16.dp, top = 16.dp, end = 16.dp, bottom = DashboardContentBottomPadding.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(Modifier.weight(1f)) {
                LoadableData(
                    load = { repo.profile() },
                    state = repo.state(CacheKeys.PROFILE),
                    staleService = UpstreamSessionService.SIAP,
                    loading = { DashboardHeaderSkeleton() },
                ) { profile ->
                    DashboardGreeting(profile)
                }
            }
            IconButton(onClick = onOpenNotifications) {
                Icon(
                    Icons.Outlined.Notifications,
                    contentDescription = "Notifikasi",
                    tint = accentForeground(),
                )
            }
        }

        AcademicStats(repo, refreshTick)

        MenuRow(
            items =
                listOf(
                    MenuSpec("IRS", Icons.Filled.ListAlt, onOpenIrs),
                    MenuSpec("KHS", Icons.Filled.Description, onOpenKhs),
                    MenuSpec("Mata Kuliah", Icons.Filled.MenuBook, onOpenCourses),
                ),
        )

        LoadableData(
            // force saat sudah pernah pull-to-refresh, supaya "Kelas Mendatang"
            // ikut data TERKINI (bukan cache) — bukan cuma profile yang di-force.
            load = { repo.jadwal(force = refreshTick > 0) },
            emptyMessage = "Belum ada jadwal",
            refreshTrigger = refreshTick,
            state = repo.state(CacheKeys.JADWAL),
            staleService = UpstreamSessionService.SIAP,
        ) { jadwal ->
            UpcomingClasses(jadwal)
        }

        AcademicCharts(repo, refreshTick)
    }
}

@Composable
private fun DashboardGreeting(profile: SiapProfile) {
    Column {
        Text(
            if (profile.nama.isBlank()) "Selamat datang" else "Halo, ${profile.nama.split(' ').firstOrNull() ?: profile.nama}!",
            style = MaterialTheme.typography.headlineSmall,
            fontWeight = FontWeight.Bold,
            color = accentForeground(),
        )
        Row {
            Text(
                "${profile.prodi} · ",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            PrivateText(
                profile.nim,
                PrivateField.Identitas,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

data class MenuSpec(
    val label: String,
    val icon: ImageVector,
    val onClick: () -> Unit,
)

/** Today's weekday rank (senin=0 … minggu=6) and minutes-from-midnight. */
private fun nowMinutes(): Pair<Int, Int> {
    val now = Instant.fromEpochMilliseconds(nowMs()).toLocalDateTime(TimeZone.currentSystemDefault())
    return (now.dayOfWeek.ordinal) to (now.hour * 60 + now.minute)
}

@Composable
private fun MenuRow(items: List<MenuSpec>) {
    // One shortcut panel instead of three identical cards: each entry is a
    // large Expressive-shaped icon in its own role color, label centered below.
    val scheme = MaterialTheme.colorScheme
    val palette = listOf(
        scheme.primary to scheme.onPrimary,
        scheme.secondary to scheme.onSecondary,
        scheme.tertiary to scheme.onTertiary,
    )
    AppCard(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 12.dp),
        ) {
            items.forEachIndexed { i, spec ->
                val (container, content) = palette[i % palette.size]
                MenuShortcut(spec, container, content, Modifier.weight(1f))
            }
        }
    }
}

@Composable
private fun MenuShortcut(
    spec: MenuSpec,
    container: Color,
    content: Color,
    modifier: Modifier = Modifier,
) {
    val shape = MaterialShapes.Cookie6Sided.toShape()
    Column(
        modifier
            .clip(MaterialTheme.shapes.medium)
            .clickable(role = Role.Button, onClick = spec.onClick)
            .padding(vertical = 8.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            Modifier
                .size(56.dp)
                .background(container, shape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(spec.icon, contentDescription = null, tint = content, modifier = Modifier.size(26.dp))
        }
        Text(
            spec.label,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.SemiBold,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * Minutes-from-midnight of an `HH:mm` token, else null for unparseable input.
 */
internal fun parseClockMinute(s: String): Int? {
    val ms = CLOCK_REGEX.find(s.trim())
        ?: return null
    val h = ms.groupValues[1].toIntOrNull() ?: return null
    val m = ms.groupValues[2].toIntOrNull() ?: return null
    if (h !in 0..23 || m !in 0..59) return null
    return h * 60 + m
}

/**
 * Parse SIAP `waktu` like `"09:40:00 s/d 12:10:00"` into (startMin, endMin)
 * minutes-from-midnight. Null when the range token is missing/malformed.
 */
internal fun parseWaktu(raw: String): Pair<Int, Int>? {
    if (raw.isBlank()) return null
    val m =
        WAKTU_REGEX.find(raw)
            ?: return null
    val start = parseClockMinute("${m.groupValues[1]}:${m.groupValues[2]}") ?: return null
    val end = parseClockMinute("${m.groupValues[3]}:${m.groupValues[4]}") ?: return null
    if (end < start) return null
    return start to end
}

/**
 * Minutes until this weekly lesson's next occurrence, measured from
 * `(nowDayRank, nowMinutes)` (dayRank senin=0 … minggu=6, minutes from midnight).
 *
 * - A lesson still in progress now returns a NEGATIVE value (→ sorted first).
 * - A lesson later in the current cycle (same/later day) returns a positive value.
 * - A lesson that already ended this cycle is assigned its next-week occurrence
 *   (+7 days) for ordering. The caller separately removes a lesson that already
 *   ended today from the dashboard list.
 */
internal fun minutesUntil(
    nowDayRank: Int,
    nowMinutes: Int,
    rank: Int,
    startMin: Int,
    endMin: Int,
): Int {
    var delta = (rank - nowDayRank + 7) % 7
    if (delta == 0) {
        when {
            nowMinutes >= startMin && nowMinutes < endMin -> return -(endMin - nowMinutes)
            startMin > nowMinutes -> return startMin - nowMinutes
            else -> delta = 7
        }
    }
    return delta * 1440 + (startMin - nowMinutes)
}

/**
 * Upcoming-class list: time-aware AND date-aware. Returns the next actual
 * meetings in chronological order (one card per meeting, so a course with two
 * meetings this week shows twice), capped at [limit].
 *
 * `get_jadwal` is a PER-MEETING feed (`SiapJadwal.tanggal` = `tanggal_pertemuan`),
 * NOT a weekly template: a reschedule or a switch to "daring" lives on its own
 * dated row. Selecting by the *nearest actual date* per row is what keeps this
 * section in sync with the calendar — the old `distinctBy(course)` kept the
 * earliest (often last week's) instance and showed its stale room/time.
 *
 * - Dated rows: an instance is "past" when its date is before today, or it is
 *   today and its slot already ended → dropped.
 * - Undated rows (legacy/weekly fallback): the weekly heuristic ([minutesUntil])
 *   is used, so tests/data without `tanggal` keep working.
 * - Identical rows (same date/day/course/time/room) are collapsed — SIAP can
 *   emit duplicates for one real meeting.
 */
internal fun upcomingLessons(
    source: List<SiapJadwal>,
    limit: Int = 4,
    nowDayRank: Int,
    nowMinutes: Int,
    today: LocalDate = todayLocalDate(),
): List<SiapJadwal> =
    source
        .asSequence()
        .distinctBy { row ->
            listOf(row.tanggal, row.hari, row.matakuliah, row.waktu, row.ruang.orEmpty())
                .joinToString("|")
                .trim()
                .lowercase()
        }
        .mapNotNull { j ->
            val (start, end) = parseWaktu(j.waktu) ?: return@mapNotNull null
            val sortKey = minutesUntilNextMeeting(j, today, nowDayRank, nowMinutes, start, end)
                ?: return@mapNotNull null
            j to sortKey
        }
        .sortedBy { it.second }
        .map { it.first }
        .take(limit)
        .toList()

/**
 * Comparable "minutes until this meeting starts" sort key, or null when the
 * instance is already over.
 *
 * A dated meeting uses its real date (so this week's room/time wins); an
 * undated meeting falls back to the weekly recurrence.
 */
private fun minutesUntilNextMeeting(
    j: SiapJadwal,
    today: LocalDate,
    nowDayRank: Int,
    nowMinutes: Int,
    startMin: Int,
    endMin: Int,
): Long? {
    val tanggal = j.tanggal.takeIf { it.isNotBlank() }?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
    if (tanggal != null) {
        val dayDelta = tanggal.toEpochDays() - today.toEpochDays()
        if (dayDelta < 0) return null
        if (dayDelta == 0L && nowMinutes >= endMin) return null
        return dayDelta * 1440 + (startMin - nowMinutes)
    }
    val rank = dayRank(j.hari)
    val delta = (rank - nowDayRank + 7) % 7
    if (delta == 0 && nowMinutes >= endMin) return null
    return minutesUntil(nowDayRank, nowMinutes, rank, startMin, endMin).toLong()
}

/**
 * Label pertemuan untuk kartu "Kelas Mendatang": tanggal nyata `"Sen, 22 Sep"`
 * bila baris punya `tanggal`, fallback nama hari (`"Senin"`) untuk baris lama.
 * Menampilkan tanggal membuat sesi terverifikasi vs kalender (minggu ini, bukan
 * minggu lalu).
 */
internal fun meetingDateLabel(j: SiapJadwal): String {
    val tanggal = j.tanggal.takeIf { it.isNotBlank() } ?: return capitalizeDay(j.hari)
    val date = runCatching { LocalDate.parse(tanggal) }.getOrNull() ?: return capitalizeDay(j.hari)
    val day = WEEKDAY_SHORT[(date.dayOfWeek.ordinal + 1) % 7]
    return "$day, ${date.dayOfMonth} ${MONTH_SHORT_ID[date.monthNumber - 1]}"
}

/** Short weekday ("Sen") on a tertiary tile, leading each upcoming class. */
@Composable
private fun DayTile(day: String) {
    Box(
        Modifier
            .size(48.dp)
            .background(MaterialTheme.colorScheme.tertiaryContainer, MaterialTheme.shapes.medium),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            day,
            style = MaterialTheme.typography.labelLarge,
            fontWeight = FontWeight.Bold,
            color = MaterialTheme.colorScheme.onTertiaryContainer,
        )
    }
}

@Composable
private fun UpcomingClasses(source: List<SiapJadwal>) {
    // Recompute "now" every minute so the section stays current (an ongoing class
    // rolls into the next one as time passes without needing a manual refresh).
    val now by produceState(initialValue = nowMinutes()) {
        while (true) {
            value = nowMinutes()
            delay(60_000)
        }
    }
    val lessons = remember(source, now) { upcomingLessons(source, nowDayRank = now.first, nowMinutes = now.second) }
    Column {
        SectionHeader("Kelas Mendatang")
        Spacer(Modifier.height(8.dp))
        if (lessons.isEmpty()) {
            Text(
                "Belum ada kelas",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            return@Column
        }
        lessons.forEach { j ->
            val dateLabel = meetingDateLabel(j)
            AppCard {
                Row(
                    Modifier.fillMaxWidth().padding(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    DayTile(dateLabel.substringBefore(',').ifBlank { "—" })
                    Column(Modifier.weight(1f)) {
                        Text(
                            cleanCourseName(j.matakuliah),
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Text(
                            "${formatWaktu(j.waktu)}${cleanRoomName(j.ruang)?.let { " · $it" }.orEmpty()}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                        Text(
                            dateLabel,
                            style = MaterialTheme.typography.labelSmall,
                            color = MaterialTheme.colorScheme.primary,
                        )
                    }
                }
            }
            Spacer(Modifier.height(8.dp))
        }
    }
}
