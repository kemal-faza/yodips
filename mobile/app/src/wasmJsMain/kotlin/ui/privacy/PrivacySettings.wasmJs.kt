package ac.undip.sso.ui.privacy

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember

@Composable
actual fun rememberPrivacySettings(): PrivacySettings =
    remember { PrivacySettings(read = ::jsReadFlag, write = ::jsWriteFlag) }

@JsFun("(key) => { try { return localStorage.getItem('yodips_' + key) === '1'; } catch (e) { return false; } }")
private external fun jsReadFlag(key: String): Boolean

@JsFun("(key, value) => { try { localStorage.setItem('yodips_' + key, value ? '1' : '0'); } catch (e) {} }")
private external fun jsWriteFlag(key: String, value: Boolean)
