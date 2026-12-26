package com.henrikvindshoj.git_note

import android.content.Context
import android.content.res.Configuration
import android.os.ParcelFileDescriptor
import androidx.compose.ui.graphics.luminance
import androidx.compose.ui.graphics.toPixelMap
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.captureToImage
import androidx.compose.ui.test.hasSetTextAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextInputSelection
import androidx.compose.ui.text.TextRange
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.henrikvindshoj.git_note.data.GitEngine
import com.henrikvindshoj.git_note.data.TokenStore
import com.henrikvindshoj.git_note.data.WorkspaceStore
import com.henrikvindshoj.git_note.domain.RepositoryAddress
import com.henrikvindshoj.git_note.domain.Workspace
import org.eclipse.jgit.api.Git
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertSame
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.UUID

@RunWith(AndroidJUnit4::class)
class NotesDeviceTest {
    @get:Rule
    val composeRule = createAndroidComposeRule<MainActivity>()

    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    @After
    fun cleanCredentials() {
        TokenStore(context).clear()
    }

    @Test
    fun launchesWorkingCopyHome() {
        composeRule.onNodeWithText("git-note").assertIsDisplayed()
        composeRule.onNodeWithText("Working copies").assertIsDisplayed()
    }

    @Test
    fun appearanceStartsInSystemAndPersistsAcrossActivityLaunches() {
        val preferences = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        val previousAppearance = preferences.getString("appearance", null)
        val previousNightMode = nightModeCommand("cmd uimode night").substringAfterLast(':').trim()
        val scenario = composeRule.activityRule.scenario

        fun openSettings() = composeRule.onNodeWithContentDescription("Settings").performClick()

        fun assertSettingsAppearance(selection: String, dark: Boolean) {
            val row = composeRule.onNodeWithText(selection).assertIsSelected()
            val pixels = row.captureToImage().toPixelMap()
            // The trailing edge of the full-width radio row shows the dialog surface.
            val background = pixels[pixels.width - 2, pixels.height / 2].luminance()
            assertEquals("$selection dialog surface", dark, background < 0.5f)
        }

        try {
            preferences.edit().remove("appearance").commit()
            setDeviceAppearance(dark = true)
            scenario.recreate()
            openSettings()
            assertSettingsAppearance("System", dark = true)

            composeRule.onNodeWithText("Light").performClick()
            assertSettingsAppearance("Light", dark = false)
            setDeviceAppearance(dark = false)
            assertSettingsAppearance("Light", dark = false)
            setDeviceAppearance(dark = true)
            assertSettingsAppearance("Light", dark = false)
            scenario.recreate()
            openSettings()
            assertSettingsAppearance("Light", dark = false)

            setDeviceAppearance(dark = false)
            composeRule.onNodeWithText("Dark").performClick()
            assertSettingsAppearance("Dark", dark = true)
            setDeviceAppearance(dark = true)
            assertSettingsAppearance("Dark", dark = true)
            setDeviceAppearance(dark = false)
            assertSettingsAppearance("Dark", dark = true)
            scenario.recreate()
            openSettings()
            assertSettingsAppearance("Dark", dark = true)

            composeRule.onNodeWithText("System").performClick()
            assertSettingsAppearance("System", dark = false)
            setDeviceAppearance(dark = true)
            assertSettingsAppearance("System", dark = true)
            scenario.recreate()
            openSettings()
            assertSettingsAppearance("System", dark = true)
        } finally {
            preferences.edit().putString("appearance", previousAppearance).commit()
            nightModeCommand("cmd uimode night $previousNightMode")
        }
    }

    @Test
    fun systemAppearanceChangesPreserveCleanAndEditedNotes() {
        val store = WorkspaceStore(context)
        val previousWorkspaces = store.load()
        val preferences = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
        val previousAppearance = preferences.getString("appearance", null)
        val previousNightMode = nightModeCommand("cmd uimode night").substringAfterLast(':').trim()
        val scenario = composeRule.activityRule.scenario
        val id = UUID.randomUUID().toString()
        val workspace = Workspace(id, "tests", "Appearance test", store.directory(id), "main")
        val note = File(workspace.directory, "Appearance.md")
        val original = "Note with [link](https://example.com) and `code`.\n".toByteArray()
        val engine = GitEngine()

        try {
            Git.init().setDirectory(workspace.directory).setInitialBranch("main").call().use { git ->
                note.writeBytes(original)
                git.add().addFilepattern(note.name).call()
                git.commit().setAuthor("git-note Test", "test@example.com")
                    .setCommitter("git-note Test", "test@example.com").setMessage("Add note").call()
            }
            store.save(previousWorkspaces + workspace)
            preferences.edit().remove("appearance").commit()
            setDeviceAppearance(dark = false)
            scenario.recreate()
            val activity = composeRule.activity
            // Recreation retains the ViewModel, so load the fixture via Working copies.
            composeRule.onNodeWithContentDescription("Refresh").performClick()
            composeRule.waitUntil(timeoutMillis = 5_000) {
                composeRule.onAllNodes(hasText(workspace.name)).fetchSemanticsNodes().isNotEmpty()
            }
            composeRule.onNodeWithText(workspace.name).performClick()
            composeRule.waitUntil(timeoutMillis = 5_000) {
                composeRule.onAllNodes(hasText(note.name)).fetchSemanticsNodes().isNotEmpty()
            }
            composeRule.onNodeWithText(note.name).performClick()

            val editor = composeRule.onNode(hasSetTextAction())
            val save = composeRule.onNodeWithContentDescription("Save")
            fun assertAppearance(dark: Boolean) {
                scenario.onActivity { assertSame(activity, it) }
                composeRule.onNodeWithText(note.name).assertIsDisplayed()
                editor.assertIsDisplayed()
                val pixels = editor.captureToImage().toPixelMap()
                val background = pixels[pixels.width / 2, pixels.height / 2].luminance()
                assertEquals(dark, background < 0.5f)
            }
            fun switchAppearance(dark: Boolean) {
                setDeviceAppearance(dark)
                assertAppearance(dark)
            }

            composeRule.waitUntil(timeoutMillis = 5_000) {
                composeRule.onAllNodes(hasSetTextAction()).fetchSemanticsNodes().isNotEmpty()
            }
            assertAppearance(dark = false)
            for (dark in listOf(true, false)) {
                switchAppearance(dark)
                save.assertIsNotEnabled()
                assertArrayEquals(original, note.readBytes())
                assertFalse(engine.isDirty(workspace))
                composeRule.onNodeWithContentDescription("Bold").assertIsDisplayed()
                composeRule.onNodeWithContentDescription("View raw Markdown").performClick()
                composeRule.onNode(hasText(original.decodeToString().trimEnd(), substring = true) and !hasSetTextAction())
                    .assertIsDisplayed()
                composeRule.onNodeWithText("Done").performClick()
            }

            editor.performTextInputSelection(TextRange(0))
            editor.performTextInput("Edited ")
            val edited = "Edited Note with [link](https://example.com) and `code`."
            for (dark in listOf(true, false)) {
                switchAppearance(dark)
                composeRule.onNode(hasSetTextAction() and hasText("Edited Note with link and code.", substring = true))
                    .assertIsDisplayed()
                save.assertIsEnabled()
                assertArrayEquals(original, note.readBytes())
            }
            save.performClick()
            composeRule.waitUntil(timeoutMillis = 5_000) { note.readText().trimEnd() == edited }
            assertTrue(engine.isDirty(workspace))
        } finally {
            store.save(previousWorkspaces)
            workspace.directory.deleteRecursively()
            preferences.edit().putString("appearance", previousAppearance).commit()
            nightModeCommand("cmd uimode night $previousNightMode")
        }
    }

    private fun setDeviceAppearance(dark: Boolean) {
        nightModeCommand(if (dark) "cmd uimode night yes" else "cmd uimode night no")
        val expectedMode = if (dark) Configuration.UI_MODE_NIGHT_YES else Configuration.UI_MODE_NIGHT_NO
        composeRule.waitUntil(timeoutMillis = 5_000) {
            var mode = 0
            composeRule.activityRule.scenario.onActivity {
                mode = it.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
            }
            mode == expectedMode
        }
    }

    private fun nightModeCommand(command: String): String {
        val automation = InstrumentationRegistry.getInstrumentation().uiAutomation
        return ParcelFileDescriptor.AutoCloseInputStream(automation.executeShellCommand(command))
            .bufferedReader().use { it.readText() }
    }

    @Test
    fun tokenRoundTripsThroughAndroidKeystore() {
        val store = TokenStore(context)
        store.clear()
        store.save("github_pat_test-value")
        assertEquals("github_pat_test-value", store.read())
        store.clear()
        assertEquals(null, store.read())
    }

    @Test
    fun clonesPublicRepositoryAndDetectsMarkdownChange() {
        val address = RepositoryAddress("henrikvindshoj", "git-note-test-repo")
        val destination = File(context.cacheDir, "android-integration-clone")
        destination.deleteRecursively()
        try {
            val engine = GitEngine()
            val workspace = engine.clone(address, destination, null)
            assertTrue(File(destination, ".git").isDirectory)
            assertTrue(engine.list(workspace, query = "").any { !it.isDirectory })
            assertEquals("Already up to date.", engine.sync(workspace, null, "", "", "").message)

            val created = engine.createNote(workspace, "Android/Emulator-test")
            engine.save(workspace, created, "# Android emulator\n\ngit-note is working.")
            assertTrue(engine.isDirty(workspace))
            assertTrue(engine.changes(workspace).any { it.relativePath == "Android/Emulator-test.md" })
        } finally {
            destination.deleteRecursively()
        }
    }
}
