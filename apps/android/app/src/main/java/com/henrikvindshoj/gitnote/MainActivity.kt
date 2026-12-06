package com.henrikvindshoj.gitnote

import android.content.res.Configuration
import android.content.res.Resources
import android.graphics.Color
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.henrikvindshoj.gitnote.ui.AppAppearance
import com.henrikvindshoj.gitnote.ui.GitNoteApp
import com.henrikvindshoj.gitnote.ui.GitNoteTheme

class MainActivity : ComponentActivity() {
    private val viewModel: AppViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val preferences = getSharedPreferences("settings", MODE_PRIVATE)
        val savedAppearance = preferences.getString("appearance", null)
        var appearance by mutableStateOf(
            AppAppearance.entries.firstOrNull { it.name == savedAppearance } ?: AppAppearance.System,
        )
        val detectDark: (Resources) -> Boolean = { resources ->
            appearance.isDark(
                resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK ==
                    Configuration.UI_MODE_NIGHT_YES,
            )
        }
        val statusBarStyle = SystemBarStyle.auto(Color.TRANSPARENT, Color.TRANSPARENT, detectDark)
        val navigationBarStyle = SystemBarStyle.auto(0xE6FFFFFF.toInt(), 0x801B1B1B.toInt(), detectDark)
        enableEdgeToEdge(statusBarStyle, navigationBarStyle)
        setContent {
            // uiMode updates in place, keeping the open screen and its editor state.
            val dark = appearance.isDark(isSystemInDarkTheme())
            SideEffect { enableEdgeToEdge(statusBarStyle, navigationBarStyle) }
            GitNoteTheme(dark) {
                GitNoteApp(viewModel, appearance) { selection ->
                    appearance = selection
                    preferences.edit().putString("appearance", selection.name).apply()
                }
            }
        }
    }
}
