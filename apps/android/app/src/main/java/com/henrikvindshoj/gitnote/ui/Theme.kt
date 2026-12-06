package com.henrikvindshoj.gitnote.ui

import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color

internal enum class AppAppearance {
    System, Light, Dark;

    fun isDark(systemDark: Boolean): Boolean = when (this) {
        System -> systemDark
        Light -> false
        Dark -> true
    }
}

private val LightColors = lightColorScheme(
    primary = Color(0xFF5B4FE9),
    onPrimary = Color.White,
    primaryContainer = Color(0xFFE5E1FF),
    onPrimaryContainer = Color(0xFF21145F),
    background = Color(0xFFF8F8FC),
    surface = Color(0xFFFFFFFF),
    surfaceVariant = Color(0xFFF0EFF7),
)

private val DarkColors = darkColorScheme(
    primary = Color(0xFFC7BFFF),
    primaryContainer = Color(0xFF4335C8),
    onPrimaryContainer = Color(0xFFE5E1FF),
)

@Composable
fun GitNoteTheme(dark: Boolean, content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = if (dark) DarkColors else LightColors,
        content = content,
    )
}
