package ac.undip.sso.ui.privacy

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp

/** Data the user can hide behind a mask (Pengaturan → Privasi). */
enum class PrivateField(
    val key: String,
    val label: String,
    val description: String,
) {
    Ipk("hide_ipk", "IPK & IP", "IPK, IP semester dan grafik tren IP"),
    Nilai("hide_nilai", "Nilai", "Nilai huruf, nilai akhir dan distribusi nilai"),
    Sks("hide_sks", "SKS", "SKS kumulatif, SKS semester dan grafik SKS"),
    Identitas("hide_identitas", "NIM & data diri", "NIM dan isian data diri di Profil"),
}

/** Per-field hide flags; storage is injected so the state lives in common code. */
class PrivacySettings(
    read: (String) -> Boolean,
    private val write: (String, Boolean) -> Unit,
) {
    private val hidden = PrivateField.entries.associateWith { mutableStateOf(read(it.key)) }

    fun isHidden(field: PrivateField): Boolean = hidden.getValue(field).value

    fun setHidden(field: PrivateField, value: Boolean) {
        hidden.getValue(field).value = value
        write(field.key, value)
    }
}

/** Platform-backed settings (SharedPreferences on Android, localStorage on web). */
@Composable
expect fun rememberPrivacySettings(): PrivacySettings

/** Nothing hidden outside the shell (previews, tests). */
val LocalPrivacy = staticCompositionLocalOf { PrivacySettings(read = { false }, write = { _, _ -> }) }

private const val MASK = "••••"

/**
 * Text that shows [MASK] while [field] is hidden. Tapping it reveals the value
 * until the screen leaves composition, like a balance in a banking app.
 */
@Composable
fun PrivateText(
    text: String,
    field: PrivateField,
    modifier: Modifier = Modifier,
    style: TextStyle = MaterialTheme.typography.bodyMedium,
    fontWeight: FontWeight? = null,
    color: Color = Color.Unspecified,
    maxLines: Int = Int.MAX_VALUE,
) {
    val hidden = LocalPrivacy.current.isHidden(field)
    var revealed by remember(field) { mutableStateOf(false) }
    val masked = hidden && !revealed
    Text(
        if (masked) MASK else text,
        modifier =
            if (hidden) {
                modifier
                    .clip(MaterialTheme.shapes.extraSmall)
                    .clickable(role = Role.Button) { revealed = !revealed }
                    .then(if (masked) Modifier.semantics { contentDescription = "Disembunyikan, ketuk untuk melihat" } else Modifier)
            } else {
                modifier
            },
        style = style,
        fontWeight = fontWeight,
        color = color,
        maxLines = maxLines,
        overflow = TextOverflow.Ellipsis,
    )
}

/** Block content (charts) replaced by a tap-to-reveal placeholder while [field] is hidden. */
@Composable
fun PrivateContent(
    field: PrivateField,
    content: @Composable () -> Unit,
) {
    val hidden = LocalPrivacy.current.isHidden(field)
    var revealed by remember(field) { mutableStateOf(false) }
    if (!hidden || revealed) {
        content()
        return
    }
    Box(
        Modifier
            .fillMaxWidth()
            .padding(top = 12.dp)
            .heightIn(min = 96.dp)
            .clip(MaterialTheme.shapes.medium)
            .background(MaterialTheme.colorScheme.surfaceContainerHigh)
            .clickable(role = Role.Button) { revealed = true },
        contentAlignment = Alignment.Center,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Icon(
                Icons.Outlined.VisibilityOff,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.size(18.dp),
            )
            Text(
                "Disembunyikan · ketuk untuk melihat",
                style = MaterialTheme.typography.labelLarge,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}
