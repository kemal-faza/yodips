package ac.undip.sso.ui.feature

import ac.undip.sso.core.data.CacheKeys
import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.core.network.ApiResult
import ac.undip.sso.core.network.KulonAssignment
import ac.undip.sso.core.network.KulonCourse
import ac.undip.sso.core.network.UpstreamSessionService
import ac.undip.sso.ui.common.LoadableData
import ac.undip.sso.ui.common.RefreshableLoadableData
import ac.undip.sso.ui.common.SkeletonBlock
import ac.undip.sso.ui.common.SkeletonGroup
import ac.undip.sso.ui.theme.AppCard
import ac.undip.sso.ui.theme.AppElevation
import ac.undip.sso.ui.theme.LocalStatusColors
import ac.undip.sso.ui.theme.accentForeground
import ac.undip.sso.ui.theme.appCardColors
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

/**
 * Aktif course ids (`timelineStatus == "inprogress"`), populated from
 * /api/kulon/courses so `taskBucket` matches web categorization (Perlu dikerjakan
 * hanya utk matkul semester berjalan).
 */
private data class CourseCtx(
    val activeCourseIds: Set<Long> = emptySet(),
)

private fun courseCtx(courses: List<KulonCourse>): CourseCtx =
    CourseCtx(
        activeCourseIds = courses
            .filter { it.timelineStatus == "inprogress" }
            .map { it.id }
            .toSet(),
    )

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TasksScreen(
    repo: SsoRepository,
    onOpenDetail: (KulonAssignment) -> Unit = {},
) {
    // Seeded from the already-cached course list so a re-entered screen buckets
    // tasks correctly in its first frame. Tasks still wait for the course list
    // on a cold load: without it every task falls out of "Perlu dikerjakan"
    // and the default filter would flash a false empty state.
    var ctx by remember {
        val cached = repo.state<List<KulonCourse>>(CacheKeys.COURSES_LIST)?.value
        mutableStateOf((cached as? ApiResult.Success)?.data?.let(::courseCtx) ?: CourseCtx())
    }
    FeatureScreen("Tugas") {
        suspend fun loadData(force: Boolean): ApiResult<List<KulonAssignment>> = coroutineScope {
            val courses = async { repo.courseList(force) }
            val assignments = async { repo.assignments(force) }
            when (val r = courses.await()) {
                is ApiResult.Success -> ctx = courseCtx(r.data)
                is ApiResult.Error -> Unit
            }
            assignments.await()
        }
        RefreshableLoadableData(
            load = { loadData(false) },
            onRefresh = { loadData(true) },
            emptyMessage = "Tidak ada tugas saat ini.",
            staleService = UpstreamSessionService.KULON,
            loading = { TasksSkeleton() },
        ) { tasks ->
            var filter by remember { mutableStateOf<TaskBucket?>(TaskBucket.NEED) }
            var showCount by remember { mutableStateOf(TASK_PAGE_SIZE) }
            var searchQuery by remember { mutableStateOf("") }
            // Switching filter resets the page back to the first chunk.
            LaunchedEffect(filter, searchQuery) { showCount = TASK_PAGE_SIZE }
            Column(Modifier.fillMaxSize()) {
                // Search bar (active on "Semua" and any bucket filter).
                OutlinedTextField(
                    value = searchQuery,
                    onValueChange = { searchQuery = it },
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 4.dp),
                    singleLine = true,
                    placeholder = { Text("Cari tugas…") },
                    leadingIcon = {
                        Icon(Icons.Outlined.Search, contentDescription = null)
                    },
                    trailingIcon = {
                        if (searchQuery.isNotBlank()) {
                            IconButton(onClick = { searchQuery = "" }) {
                                Icon(Icons.Outlined.Close, contentDescription = "Hapus pencarian")
                            }
                        }
                    },
                )
                Row(
                    Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp, vertical = 4.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    FilterChip(selected = filter == null, onClick = { filter = null }, label = { Text("Semua") })
                    TaskBucket.entries.forEach { b ->
                        FilterChip(selected = filter == b, onClick = { filter = b }, label = { Text(taskBucketLabel(b)) })
                    }
                }
                val visible =
                    remember(tasks, filter, searchQuery, ctx) {
                        tasks
                            .filter { filter == null || taskBucket(it, ctx.activeCourseIds) == filter }
                            .filter { filterTasksByQuery(it, searchQuery) }
                            .let { sortTasksByFilter(it, filter) }
                    }
                if (visible.isEmpty()) {
                    EmptyTasks(filter, searchQuery)
                } else {
                    val (page, remaining) = pagedTasks(visible, showCount)
                    LazyColumn(
                        Modifier.fillMaxSize(),
                        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 8.dp, bottom = 32.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        items(page, key = { it.id }, contentType = { "task" }) { t ->
                            val bucket = taskBucket(t, ctx.activeCourseIds)
                            TaskCard(
                                t = t,
                                bucket = bucket,
                                // Pill hanya saat beda dari filter aktif: di tab
                                // "Perlu dikerjakan" semua kartu ber-pill sama,
                                // jadi pill-nya tidak memberi informasi apa pun.
                                showBucket = filter == null || bucket != filter,
                                onClick = { onOpenDetail(t) },
                            )
                        }
                        if (remaining > 0) {
                            item(key = "load-more") {
                                LoadMoreTasks(remaining) { showCount += TASK_PAGE_SIZE }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Bentuk layar Tugas selama muat pertama: kolom pencarian, baris chip filter,
 * lalu kartu tugas. Daftar tugas bisa memakan belasan detik pada muat pertama
 * (fan-out Kulon), jadi halaman menahan bentuknya alih-alih kosong + spinner.
 */
@Composable
private fun TasksSkeleton() {
    SkeletonGroup {
        Column(
            Modifier
                .fillMaxSize()
                .padding(horizontal = 16.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            SkeletonBlock(Modifier.fillMaxWidth().height(56.dp), shape = RoundedCornerShape(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                repeat(3) {
                    SkeletonBlock(Modifier.width(96.dp).height(32.dp), shape = RoundedCornerShape(50))
                }
            }
            Spacer(Modifier.height(4.dp))
            repeat(4) {
                SkeletonBlock(Modifier.fillMaxWidth().height(92.dp), shape = RoundedCornerShape(12.dp))
            }
        }
    }
}

private fun emptyTasksMessage(filter: TaskBucket?, searchQuery: String = ""): String =
    when {
        searchQuery.isNotBlank() -> "Tidak ada tugas yang cocok dengan pencarian."
        filter == null -> "Tidak ada tugas saat ini."
        filter == TaskBucket.NEED -> "Tidak ada tugas yang perlu dikerjakan. Kamu sudah beres."
        filter == TaskBucket.DONE -> "Belum ada tugas yang selesai dikerjakan."
        filter == TaskBucket.LATE -> "Tidak ada tugas terlambat."
        else -> "Tidak ada tugas saat ini."
    }

@Composable
private fun EmptyTasks(filter: TaskBucket?, searchQuery: String = "") {
    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Icon(Icons.Outlined.Inbox, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.size(56.dp))
            Text(
                emptyTasksMessage(filter, searchQuery),
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
                modifier = Modifier.padding(horizontal = 32.dp),
            )
        }
    }
}

@Composable
private fun TaskCard(
    t: KulonAssignment,
    bucket: TaskBucket?,
    showBucket: Boolean = true,
    onClick: () -> Unit = {},
) {
    AppCard(
        level = AppElevation.Lifted,
        modifier = Modifier.fillMaxWidth(),
        colors =
            if (bucket == TaskBucket.LATE) {
                CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.errorContainer)
            } else {
                appCardColors()
            },
        onClick = onClick,
    ) {
        Column(Modifier.padding(16.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text(
                    t.name,
                    style = MaterialTheme.typography.titleSmall,
                    fontWeight = FontWeight.SemiBold,
                    color = if (bucket == TaskBucket.LATE) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurface,
                    maxLines = 2,
                    modifier = Modifier.weight(1f),
                )
                if (bucket != null && showBucket) {
                    Spacer(Modifier.width(10.dp))
                    BucketPill(bucket)
                }
            }
            Spacer(Modifier.height(6.dp))
            Text(t.course, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Spacer(Modifier.height(8.dp))
            Text(
                "Deadline: ${epochToDate(t.duedate)}",
                style = MaterialTheme.typography.labelMedium,
                fontWeight = FontWeight.Medium,
                color = if (bucket == TaskBucket.LATE) MaterialTheme.colorScheme.onErrorContainer else MaterialTheme.colorScheme.primary,
            )
        }
    }
}

@Composable
private fun BucketPill(bucket: TaskBucket) {
    val (container, content) =
        when (bucket) {
            TaskBucket.NEED -> MaterialTheme.colorScheme.primaryContainer to MaterialTheme.colorScheme.onPrimaryContainer

            TaskBucket.DONE -> LocalStatusColors.current.let { it.successContainer to it.onSuccessContainer }

            // Solid error so the pill stays visible on the errorContainer card bg.
            TaskBucket.LATE -> MaterialTheme.colorScheme.error to MaterialTheme.colorScheme.onError
        }
    Surface(shape = RoundedCornerShape(50), color = container) {
        Text(
            taskBucketLabel(bucket),
            style = MaterialTheme.typography.labelMedium,
            fontWeight = FontWeight.SemiBold,
            color = content,
            modifier = Modifier.padding(horizontal = 10.dp, vertical = 4.dp),
        )
    }
}

/** Client-side page size for the tasks list (not all assignments render at once). */
internal const val TASK_PAGE_SIZE = 15

/** Case-insensitive match on task name or course name; blank query matches all. */
internal fun filterTasksByQuery(
    t: KulonAssignment,
    query: String,
): Boolean {
    val q = query.trim()
    if (q.isEmpty()) return true
    return t.name.contains(q, ignoreCase = true) || t.course.contains(q, ignoreCase = true)
}

/**
 * Urutan daftar tugas per tab (item revisi user):
 * - [TaskBucket.NEED] ("Perlu dikerjakan", tab default): deadline TERDEKAT di atas —
 *   prioritas urgensi, tugas yang harus dikerjakan lebih dulu tampil pertama.
 * - filter `null` ("Semua"), [TaskBucket.DONE] ("Sudah dikerjakan") dan
 *   [TaskBucket.LATE] ("Terlambat"): duedate MENURUN — tugas TERBARU di atas,
 *   jadi status tugas terbaru terlihat tanpa scroll/search.
 */
internal fun sortTasksByFilter(
    tasks: List<KulonAssignment>,
    filter: TaskBucket?,
): List<KulonAssignment> =
    if (filter == TaskBucket.NEED) {
        tasks.sortedBy { it.duedate }
    } else {
        tasks.sortedByDescending { it.duedate }
    }

/** Slice for one page of a sorted task list; returns (shown slice, how many remain).
 *  Kept pure so pagination behavior is unit-testable. */
internal fun <T> pagedTasks(
    list: List<T>,
    showCount: Int,
): Pair<List<T>, Int> {
    val safe = showCount.coerceAtLeast(0)
    val slice = list.take(safe)
    return slice to (list.size - slice.size).coerceAtLeast(0)
}

@Composable
private fun LoadMoreTasks(
    remaining: Int,
    onLoadMore: () -> Unit,
) {
    Button(
        onClick = onLoadMore,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text("Muat lebih banyak ($remaining lagi)")
    }
}
