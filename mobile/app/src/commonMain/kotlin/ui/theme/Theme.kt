package ac.undip.sso.ui.theme

import ac.undip.sso.ui.theme.Res // generated accessor (module :app)
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.remember
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import org.jetbrains.compose.resources.Font

// ===== Material 3 Expressive color scheme =====
// Brand teal #01637E is the light primary and the dark primaryContainer (as
// dark text it is only 2.7:1, so the dark primary is a light teal). Secondary
// is Undip blue, tertiary Undip gold. Every role is set so nothing falls back
// to the baseline purple scheme. All pairs checked for WCAG AA contrast.
val Primary = Color(0xFF01637E)

private val LightColors =
    lightColorScheme(
        primary = Primary,
        onPrimary = Color(0xFFFFFFFF),
        primaryContainer = Color(0xFFB8EAFF),
        onPrimaryContainer = Color(0xFF001F29),
        secondary = Color(0xFF33618D),
        onSecondary = Color(0xFFFFFFFF),
        secondaryContainer = Color(0xFFD1E4FF),
        onSecondaryContainer = Color(0xFF001D35),
        tertiary = Color(0xFF7A5900),
        onTertiary = Color(0xFFFFFFFF),
        tertiaryContainer = Color(0xFFFFDEA1),
        onTertiaryContainer = Color(0xFF261900),
        error = Color(0xFFBA1A1A),
        onError = Color(0xFFFFFFFF),
        errorContainer = Color(0xFFFFDAD6),
        onErrorContainer = Color(0xFF410002),
        background = Color(0xFFF5FAFC),
        onBackground = Color(0xFF171C1F),
        surface = Color(0xFFF5FAFC),
        onSurface = Color(0xFF171C1F),
        surfaceVariant = Color(0xFFDBE4E8),
        onSurfaceVariant = Color(0xFF40484C),
        surfaceTint = Primary,
        surfaceDim = Color(0xFFD6DBDE),
        surfaceBright = Color(0xFFF5FAFC),
        surfaceContainerLowest = Color(0xFFFFFFFF),
        surfaceContainerLow = Color(0xFFEFF4F7),
        surfaceContainer = Color(0xFFE9EFF1),
        surfaceContainerHigh = Color(0xFFE3E9EB),
        surfaceContainerHighest = Color(0xFFDEE3E6),
        inverseSurface = Color(0xFF2C3134),
        inverseOnSurface = Color(0xFFECF1F4),
        inversePrimary = Color(0xFF6CD2F2),
        outline = Color(0xFF70787C),
        outlineVariant = Color(0xFFBFC8CC),
        scrim = Color(0xFF000000),
    )

private val DarkColors =
    darkColorScheme(
        primary = Color(0xFF6CD2F2),
        onPrimary = Color(0xFF003545),
        primaryContainer = Color(0xFF01637E),
        onPrimaryContainer = Color(0xFFFFFFFF),
        secondary = Color(0xFFA3C9FC),
        onSecondary = Color(0xFF003256),
        secondaryContainer = Color(0xFF174973),
        onSecondaryContainer = Color(0xFFD1E4FF),
        tertiary = Color(0xFFF6BE48),
        onTertiary = Color(0xFF402D00),
        tertiaryContainer = Color(0xFF5C4300),
        onTertiaryContainer = Color(0xFFFFDEA1),
        error = Color(0xFFFFB4AB),
        onError = Color(0xFF690005),
        errorContainer = Color(0xFF93000A),
        onErrorContainer = Color(0xFFFFDAD6),
        background = Color(0xFF0F1416),
        onBackground = Color(0xFFDEE3E6),
        surface = Color(0xFF0F1416),
        onSurface = Color(0xFFDEE3E6),
        surfaceVariant = Color(0xFF40484C),
        onSurfaceVariant = Color(0xFFBFC8CC),
        surfaceTint = Color(0xFF6CD2F2),
        surfaceDim = Color(0xFF0F1416),
        surfaceBright = Color(0xFF353A3D),
        surfaceContainerLowest = Color(0xFF0A0F11),
        surfaceContainerLow = Color(0xFF171C1F),
        surfaceContainer = Color(0xFF1B2023),
        surfaceContainerHigh = Color(0xFF252B2D),
        surfaceContainerHighest = Color(0xFF303538),
        inverseSurface = Color(0xFFDEE3E6),
        inverseOnSurface = Color(0xFF2C3134),
        inversePrimary = Primary,
        outline = Color(0xFF899296),
        outlineVariant = Color(0xFF40484C),
        scrim = Color(0xFF000000),
    )

/**
 * Status colors the scheme has no role for (success: task done, scan OK;
 * warning: orange, kept apart from the gold tertiary). Error uses the scheme.
 */
@Immutable
data class StatusColors(
    val success: Color,
    val onSuccess: Color,
    val successContainer: Color,
    val onSuccessContainer: Color,
    val warning: Color,
    val onWarning: Color,
    val warningContainer: Color,
    val onWarningContainer: Color,
)

private val LightStatus = StatusColors(
    success = Color(0xFF146C2E),
    onSuccess = Color(0xFFFFFFFF),
    successContainer = Color(0xFFA3F5B0),
    onSuccessContainer = Color(0xFF002109),
    warning = Color(0xFF9C4400),
    onWarning = Color(0xFFFFFFFF),
    warningContainer = Color(0xFFFFDBCA),
    onWarningContainer = Color(0xFF341100),
)

private val DarkStatus = StatusColors(
    success = Color(0xFF7DDA8F),
    onSuccess = Color(0xFF00391A),
    successContainer = Color(0xFF005321),
    onSuccessContainer = Color(0xFFA3F5B0),
    warning = Color(0xFFFFB68F),
    onWarning = Color(0xFF4F1E00),
    warningContainer = Color(0xFF743300),
    onWarningContainer = Color(0xFFFFDBCA),
)

val LocalStatusColors = staticCompositionLocalOf { LightStatus }

// Expressive shape scale: larger, softer corners than the baseline.
private val AppShapes =
    Shapes(
        extraSmall = RoundedCornerShape(8.dp),
        small = RoundedCornerShape(12.dp),
        medium = RoundedCornerShape(16.dp),
        large = RoundedCornerShape(24.dp),
        extraLarge = RoundedCornerShape(32.dp),
    )

// ===== Geist (mirrors web font stack: Geist 400/500/600/700) =====
// Embedded static TTFs (SIL OFL) via Compose Multiplatform resources. A single
// FontFamily of four weights lets Material3 pick the right face for each
// TextStyle/fontWeight. CMP's resource-backed Font() is @Composable (unlike the
// old androidx Font(resId)), so the family is built inside composition.
@Composable
private fun geistFontFamily(): FontFamily =
    FontFamily(
        Font(Res.font.geist_regular, weight = FontWeight.Normal),
        Font(Res.font.geist_medium, weight = FontWeight.Medium),
        Font(Res.font.geist_semibold, weight = FontWeight.SemiBold),
        Font(Res.font.geist_bold, weight = FontWeight.Bold),
    )

// Web uses Geist across all weights; keep each face's own size/style/weight but
// point the family at Geist so the whole UI follows the brand typeface.
@Composable
private fun appTypography(): Typography {
    val geist = geistFontFamily()
    // Rebuilt only when the font family changes, not on every theme recomposition
    // (a new Typography instance invalidates every text reader).
    return remember(geist) { geistTypography(geist) }
}

private fun geistTypography(geist: FontFamily): Typography {
    fun rewrite(ts: TextStyle) = ts.copy(fontFamily = geist)
    return Typography().run {
        Typography(
            displayLarge = rewrite(displayLarge),
            displayMedium = rewrite(displayMedium),
            displaySmall = rewrite(displaySmall),
            headlineLarge = rewrite(headlineLarge),
            headlineMedium = rewrite(headlineMedium),
            headlineSmall = rewrite(headlineSmall),
            titleLarge = rewrite(titleLarge),
            titleMedium = rewrite(titleMedium),
            titleSmall = rewrite(titleSmall),
            bodyLarge = rewrite(bodyLarge),
            bodyMedium = rewrite(bodyMedium),
            bodySmall = rewrite(bodySmall),
            labelLarge = rewrite(labelLarge),
            labelMedium = rewrite(labelMedium),
            labelSmall = rewrite(labelSmall),
        )
    }
}

/** True when the active Material color scheme is the dark one. */
val LocalIsDark = staticCompositionLocalOf { false }

@Composable
fun isDarkTheme(): Boolean = LocalIsDark.current

/** Accent for text/icons. The dark scheme's primary is a light teal, so it reads on both. */
@Composable
fun accentForeground(): Color = MaterialTheme.colorScheme.primary

// Always the brand scheme: wallpaper (dynamic) color would replace the teal.
@Composable
fun UndipSSOTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colors = if (darkTheme) DarkColors else LightColors
    CompositionLocalProvider(
        LocalIsDark provides darkTheme,
        LocalStatusColors provides if (darkTheme) DarkStatus else LightStatus,
    ) {
        MaterialExpressiveTheme(
            colorScheme = colors,
            motionScheme = MotionScheme.expressive(),
            shapes = AppShapes,
            typography = appTypography(),
            content = content,
        )
    }
}
