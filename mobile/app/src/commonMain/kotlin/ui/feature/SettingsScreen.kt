package ac.undip.sso.ui.feature

import ac.undip.sso.ui.privacy.LocalPrivacy
import ac.undip.sso.ui.privacy.PrivateField
import ac.undip.sso.ui.theme.AppCard
import ac.undip.sso.ui.theme.ThemeController
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp

@Composable
fun SettingsScreen(
    themeController: ThemeController,
    onBack: () -> Unit,
) {
    val privacy = LocalPrivacy.current
    FeatureScreen("Pengaturan", onBack = onBack) {
        Column(
            Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            SectionHeader("Tampilan", Modifier.padding(horizontal = 4.dp))
            AppCard {
                SettingSwitch(
                    title = "Mode gelap",
                    checked = themeController.dark,
                    onCheckedChange = { if (it != themeController.dark) themeController.toggle() },
                )
            }
            SectionHeader("Privasi", Modifier.padding(start = 4.dp, end = 4.dp, top = 16.dp))
            Text(
                "Data yang disembunyikan tampil sebagai •••• dan bisa diketuk untuk dilihat sebentar.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 4.dp),
            )
            AppCard {
                PrivateField.entries.forEachIndexed { i, field ->
                    SettingSwitch(
                        title = "Sembunyikan ${field.label}",
                        subtitle = field.description,
                        checked = privacy.isHidden(field),
                        onCheckedChange = { privacy.setHidden(field, it) },
                    )
                    if (i < PrivateField.entries.lastIndex) {
                        HorizontalDivider(Modifier.padding(horizontal = 16.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun SettingSwitch(
    title: String,
    checked: Boolean,
    onCheckedChange: (Boolean) -> Unit,
    subtitle: String? = null,
) {
    ListItem(
        headlineContent = { Text(title) },
        supportingContent = subtitle?.let { { Text(it) } },
        trailingContent = { Switch(checked = checked, onCheckedChange = null) },
        colors = ListItemDefaults.colors(containerColor = Color.Transparent),
        modifier = Modifier.toggleable(value = checked, role = Role.Switch, onValueChange = onCheckedChange),
    )
}
