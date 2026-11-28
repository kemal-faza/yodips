package ac.undip.sso.ui.theme

import androidx.compose.material3.ColorScheme
import androidx.compose.runtime.Composable

/** No wallpaper colors on the web: the brand scheme applies. */
@Composable
internal actual fun platformDynamicColorScheme(darkTheme: Boolean): ColorScheme? = null
