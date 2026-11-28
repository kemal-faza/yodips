package ac.undip.sso.ui.shell

import ac.undip.sso.core.data.SsoRepository
import ac.undip.sso.core.network.KulonAssignment
import ac.undip.sso.core.network.KulonCourse
import ac.undip.sso.core.push.NotificationHistoryStore
import ac.undip.sso.core.push.PushTargets
import ac.undip.sso.encodeUriComponent
import ac.undip.sso.uptimeMs
import ac.undip.sso.ui.feature.AssignmentDetailScreen
import ac.undip.sso.ui.feature.CourseDetailScreen
import ac.undip.sso.ui.feature.CoursesScreen
import ac.undip.sso.ui.feature.DashboardScreen
import ac.undip.sso.ui.feature.NotificationsScreen
import ac.undip.sso.ui.feature.IrsScreen
import ac.undip.sso.ui.feature.KhsScreen
import ac.undip.sso.ui.feature.NilaiDetailScreen
import ac.undip.sso.ui.feature.ProfileScreen
import ac.undip.sso.ui.feature.ScanScreen
import ac.undip.sso.ui.feature.ScheduleScreen
import ac.undip.sso.ui.feature.SettingsScreen
import ac.undip.sso.ui.feature.TasksScreen
import ac.undip.sso.ui.navigation.AppNavigation
import ac.undip.sso.ui.navigation.LocalAppNavigation
import ac.undip.sso.ui.navigation.LocalRequireLogin
import ac.undip.sso.ui.privacy.LocalPrivacy
import ac.undip.sso.ui.privacy.rememberPrivacySettings
import ac.undip.sso.ui.theme.ThemeController
import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearOutSlowInEasing
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.DateRange
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.QrCodeScanner
import androidx.compose.material.icons.filled.SpaceDashboard
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Icon
import androidx.compose.material3.ShortNavigationBar
import androidx.compose.material3.ShortNavigationBarItem
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.navigation.NavBackStackEntry
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController

/** Min gap (ms) between two accepted bottom-tab taps. Collapses machine-gun taps
 *  (esp. onto the heavy Scan/QR camera screen) into one navigation per window,
 *  so the camera is not torn down & re-bound in a tight loop that janks the UI. */
internal const val TabTapDebounceMs = 250L

/** Durasi transisi antar halaman (ms). Keluar lebih cepat daripada masuk,
 *  supaya perpindahan terasa responsif dan halaman baru yang datang tenang. */
internal const val NavEnterDurationMs = 300
internal const val NavExitDurationMs = 220

enum class Tab(
    val route: String,
    val label: String,
    val icon: ImageVector,
) {
    Dashboard("dashboard", "Dashboard", Icons.Filled.SpaceDashboard),
    Tasks("tasks", "Tugas", Icons.Filled.Checklist),
    Scan("scan", "Scan", Icons.Filled.QrCodeScanner),
    Schedule("schedule", "Jadwal", Icons.Filled.DateRange),
    Profile("profile", "Profil", Icons.Filled.Person),
}

@Composable
fun AppShell(
    repo: SsoRepository,
    themeController: ThemeController,
    onLogout: () -> Unit,
    initialNavTarget: String? = null,
    onNavConsumed: () -> Unit = {},
    notificationHistory: NotificationHistoryStore? = null,
    debugContent: (@Composable () -> Unit)? = null,
) {
    val navController = rememberNavController()
    val privacy = rememberPrivacySettings()
    val backStackEntry by navController.currentBackStackEntryAsState()
    val currentRoute = backStackEntry?.destination?.route
    // Selected task handed to the detail sub-screen (navigated by id so the
    // back stack stays light; the screen re-fetches detail from the api).
    var selectedTask by remember { mutableStateOf<KulonAssignment?>(null) }
    // Selected course handed to the course-detail sub-screen (same pattern as
    // selectedTask — route carries only the id, the full object rides here).
    var selectedCourse by remember { mutableStateOf<KulonCourse?>(null) }
    // Selected KHS grade handed to the nilai-detail sub-screen (route carries
    // only the id; the row (nama matkul utk judul) rides here).
    var selectedNilai by remember { mutableStateOf<ac.undip.sso.core.network.SiapNilai?>(null) }

    CompositionLocalProvider(
        LocalAppNavigation provides AppNavigation(
            onNavigateDashboard = {
                navigate(navController, Tab.Dashboard.route)
            },
        ),
        LocalRequireLogin provides onLogout,
        LocalPrivacy provides privacy,
    ) {
        Scaffold(
            bottomBar = { ShellBottomBar(currentRoute) { route -> navigate(navController, route) } },
            contentWindowInsets = WindowInsets(0, 0, 0, 0),
        ) { pad ->
        NavHost(
            navController = navController,
            startDestination = Tab.Dashboard.route,
            // Halaman baru masuk dari KANAN dan halaman lama keluar ke KIRI;
            // saat back arahnya dibalik. Sebelumnya semua perpindahan hanya
            // cross-fade, jadi maju & mundur terasa sama saja.
            //
            // Pindah tab mengikuti urutan bottom bar (seperti pager): pindah ke
            // tab yang ada di KANAN → konten bergerak KANAN→KIRI, pindah ke tab
            // di KIRI → konten bergerak KIRI→KANAN. Detail screen tetap push
            // dari kanan; pop tetap ke kanan.
            enterTransition = {
                slideIntoContainer(
                    tabSlideDirection() ?: AnimatedContentTransitionScope.SlideDirection.Left,
                    tween(NavEnterDurationMs, easing = FastOutSlowInEasing),
                )
            },
            exitTransition = {
                slideOutOfContainer(
                    tabSlideDirection() ?: AnimatedContentTransitionScope.SlideDirection.Left,
                    tween(NavExitDurationMs, easing = LinearOutSlowInEasing),
                )
            },
            popEnterTransition = {
                slideIntoContainer(
                    AnimatedContentTransitionScope.SlideDirection.Right,
                    tween(NavExitDurationMs, easing = LinearOutSlowInEasing),
                )
            },
            popExitTransition = {
                slideOutOfContainer(
                    AnimatedContentTransitionScope.SlideDirection.Right,
                    tween(NavEnterDurationMs, easing = FastOutSlowInEasing),
                )
            },
            modifier =
                Modifier
                    .fillMaxSize()
                    .padding(pad)
                    // The emulator has a 145px display-cutout inset but only an
                    // 84px status-bar inset. safeDrawing uses the larger bound,
                    // preventing content from entering the cutout area.
                    .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top)),
        ) {
            composable(Tab.Dashboard.route) {
                DashboardScreen(
                    repo = repo,
                    onOpenIrs = { navController.navigate("irs") },
                    onOpenKhs = { navController.navigate("khs") },
                    onOpenNotifications = { navController.navigate("notifications") },
                    onOpenCourses = { navController.navigate("courses") },
                )
            }
            composable(Tab.Tasks.route) {
                TasksScreen(repo, onOpenDetail = { task ->
                    selectedTask = task
                    navController.navigate("task/${task.id}")
                })
            }
            composable(Tab.Scan.route) { ScanScreen(repo) }
            composable(Tab.Schedule.route) { ScheduleScreen(repo) }
            composable(Tab.Profile.route) {
                ProfileScreen(
                    repo = repo,
                    onOpenSettings = { navController.navigate("settings") },
                    onLogout = onLogout,
                    debugContent = debugContent,
                )
            }
            composable("settings") {
                SettingsScreen(themeController = themeController, onBack = { navController.popBackStack() })
            }
            composable("khs") {
                KhsScreen(
                    repo = repo,
                    onBack = { navController.popBackStack() },
                    onOpenNilaiDetail = { nilai ->
                        selectedNilai = nilai
                        // detailId (`id#nim#kode`) memuat `#` yg akan dipecah
                        // Navigation Compose sbg fragment → URL-encode dulu.
                        nilai.detailId?.let { navController.navigate("nilai/${encodeUriComponent(it)}") }
                    },
                )
            }
            composable("nilai/{nilaiId}") {
                val nilai = selectedNilai
                if (nilai?.detailId == null) {
                    // Navigation is a side effect: never run it during composition.
                    LaunchedEffect(Unit) { navController.popBackStack() }
                } else {
                    NilaiDetailScreen(
                        repo = repo,
                        nilaiId = nilai.detailId!!,
                        mataKuliah = nilai.mataKuliah,
                        onBack = { navController.popBackStack() },
                    )
                }
            }
            composable("irs") { IrsScreen(repo, onBack = { navController.popBackStack() }) }
            composable("notifications") {
                val history = notificationHistory
                if (history != null) {
                    NotificationsScreen(
                        history = history,
                        onBack = { navController.popBackStack() },
                        onOpenTarget = { target ->
                            when (target) {
                                PushTargets.TASKS -> navigate(navController, Tab.Tasks.route)
                                PushTargets.SCHEDULE -> navigate(navController, Tab.Schedule.route)
                                else -> Unit
                            }
                        },
                    )
                }
            }
            composable("courses") {
                CoursesScreen(
                    repo = repo,
                    onOpenCourse = { course ->
                        selectedCourse = course
                        navController.navigate("courses/${course.id}")
                    },
                    onBack = { navController.popBackStack() },
                )
            }
            composable("courses/{courseId}") {
                val course = selectedCourse
                if (course == null) {
                    LaunchedEffect(Unit) { navController.popBackStack() }
                } else {
                    CourseDetailScreen(
                        repo = repo,
                        courseId = course.id,
                        courseName = course.fullname,
                        semester = course.semester,
                        onOpenAssignment = { task ->
                            selectedTask = task
                            navController.navigate("task/${task.id}")
                        },
                        onBack = { navController.popBackStack() },
                    )
                }
            }
            composable("task/{taskId}") {
                val task = selectedTask
                if (task != null) {
                    AssignmentDetailScreen(
                        repo = repo,
                        assignment = task,
                        onBack = { navController.popBackStack() },
                    )
                }
            }
        }

        // Push tap-navigation: FCM data.target -> tab route. Runs after the
        // NavHost is composed so the graph exists; consumed exactly once per
        // delivered target (MainActivity nulls it back via onNavConsumed).
        LaunchedEffect(initialNavTarget) {
            val route =
                when (initialNavTarget) {
                    PushTargets.TASKS -> Tab.Tasks.route
                    PushTargets.SCHEDULE -> Tab.Schedule.route
                    else -> null
                } ?: return@LaunchedEffect
            navigate(navController, route)
            onNavConsumed()
        }
        }
    }
}

/**
 * Arah slide untuk perpindahan antar tab top-level: `Left` kalau tab tujuan ada
 * di kanan tab asal (konten bergerak kanan→kiri), `Right` kalau di kiri
 * (konten bergerak kiri→kanan). Null kalau salah satu sisi bukan tab — mis.
 * masuk ke layar detail — supaya arah push/pop biasa yang dipakai.
 */
private fun AnimatedContentTransitionScope<NavBackStackEntry>.tabSlideDirection():
    AnimatedContentTransitionScope.SlideDirection? {
    val from = Tab.entries.indexOfFirst { it.route == initialState.destination.route }
    val to = Tab.entries.indexOfFirst { it.route == targetState.destination.route }
    if (from < 0 || to < 0) return null
    return if (to > from) {
        AnimatedContentTransitionScope.SlideDirection.Left
    } else {
        AnimatedContentTransitionScope.SlideDirection.Right
    }
}

private fun navigate(
    controller: NavHostController,
    route: String,
) {
    controller.navigate(route) {
        // Keep a single sane back stack; Scan is a top-level tab.
        popUpTo(controller.graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

/**
 * Bottom bar (M3 Expressive `ShortNavigationBar`): four icon+label tabs and a
 * prominent Scan action in the centre. The Scan button morphs from a circle to
 * a rounded square while its tab is open, so it also shows a selected state.
 */
@Composable
fun ShellBottomBar(
    currentRoute: String?,
    onSelect: (String) -> Unit,
) {
    // Last accepted tap timestamp; throttles bottom-tab spam so the heavy
    // Scan/QR camera is not torn down & re-bound on every rapid tap.
    var lastTapAt by remember { mutableStateOf(Long.MIN_VALUE) }
    fun throttled(route: String) {
        val now = uptimeMs()
        // Guard the very first tap: Long.MIN_VALUE is the "never tapped yet"
        // sentinel; subtracting it from a real uptime overflows (which would
        // block every tap), so treat it as always allowed.
        val isFirst = lastTapAt == Long.MIN_VALUE
        if (isFirst || now - lastTapAt >= TabTapDebounceMs) {
            lastTapAt = now
            onSelect(route)
        }
    }
    ShortNavigationBar(containerColor = MaterialTheme.colorScheme.surfaceContainer) {
        Tab.entries.forEach { tab ->
            val selected = currentRoute == tab.route
            if (tab == Tab.Scan) {
                ScanTabButton(selected = selected, label = tab.label) { throttled(tab.route) }
            } else {
                ShortNavigationBarItem(
                    selected = selected,
                    onClick = { throttled(tab.route) },
                    icon = { Icon(tab.icon, contentDescription = null) },
                    label = { Text(tab.label, maxLines = 1, overflow = TextOverflow.Ellipsis) },
                )
            }
        }
    }
}

@Composable
private fun ScanTabButton(
    selected: Boolean,
    label: String,
    onClick: () -> Unit,
) {
    val corner by animateDpAsState(
        targetValue = if (selected) 16.dp else 28.dp,
        animationSpec = MaterialTheme.motionScheme.fastSpatialSpec(),
    )
    Box(Modifier.fillMaxHeight(), contentAlignment = Alignment.Center) {
        Surface(
            onClick = onClick,
            shape = RoundedCornerShape(corner),
            color = MaterialTheme.colorScheme.primary,
            contentColor = MaterialTheme.colorScheme.onPrimary,
            shadowElevation = 2.dp,
            modifier = Modifier.size(56.dp).semantics { this.selected = selected },
        ) {
            Box(contentAlignment = Alignment.Center) {
                Icon(Icons.Filled.QrCodeScanner, contentDescription = label, modifier = Modifier.size(28.dp))
            }
        }
    }
}
