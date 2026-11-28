package ac.undip.sso.ui.privacy

import android.content.Context
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalContext

@Composable
actual fun rememberPrivacySettings(): PrivacySettings {
    val context = LocalContext.current.applicationContext
    return remember(context) {
        val prefs = context.getSharedPreferences("sso_privacy", Context.MODE_PRIVATE)
        PrivacySettings(
            read = { prefs.getBoolean(it, false) },
            write = { key, value -> prefs.edit().putBoolean(key, value).apply() },
        )
    }
}
