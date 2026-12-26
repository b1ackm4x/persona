package persona.feature.assistant

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertDoesNotExist
import androidx.compose.ui.test.assertExists
import androidx.compose.ui.test.hasClickAction
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onNode
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.unit.dp
import androidx.test.core.app.ApplicationProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.After
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import org.robolectric.annotation.GraphicsMode
import persona.core.contracts.Session
import persona.core.contracts.SessionKey
import persona.core.designsystem.LocalHomeDrawer
import persona.core.designsystem.PersonaTheme

/**
 * Pinned section fold in the sidebar, aligned with the Directions/Recent folds and the web
 * `SidebarDirectionsSection(foldKey = "pinned-conversations")`: persisted preference, edge-triggered hold while a
 * pinned conversation is open, immediate manual collapse, and the folded status tally in both narrow and wide forms.
 */
@RunWith(AndroidJUnit4::class)
@GraphicsMode(GraphicsMode.Mode.NATIVE)
@Config(sdk = [35], qualifiers = "zh-w400dp-h1200dp-xhdpi")
class SidebarPinnedFoldUiTest {
    @get:Rule val rule = createComposeRule()

    private val context get() = ApplicationProvider.getApplicationContext<android.content.Context>()

    private val main = Session(machineId = "hub", sessionId = "main", title = "主对话", status = "idle")
    private val pinnedUnread = Session(
        machineId = "hub", sessionId = "p1", title = "周报草稿", status = "done", state = "unread",
    )
    private val pinnedIdle = Session(
        machineId = "hub", sessionId = "p2", title = "团建计划", status = "idle",
    )
    private val groups = ConversationGroups(
        main = main,
        pinned = listOf(pinnedUnread, pinnedIdle),
    )

    @Before fun clearFolds() {
        context.getSharedPreferences(SidebarFoldStore.PREFS_NAME, android.content.Context.MODE_PRIVATE)
            .edit().clear().commit()
    }

    @After fun dropFolds() = clearFolds()

    private fun render(
        active: MutableState<SessionKey?>,
        fullWindowSearch: Boolean = false,
        arranger: ConversationArranger? = null,
    ) {
        rule.setContent {
            val arrangeScope = rememberCoroutineScope()
            val activeArranger = arranger
            PersonaTheme(darkTheme = false, reduceMotion = true) {
                CompositionLocalProvider(LocalHomeDrawer provides true) {
                    if (activeArranger != null) {
                        LaunchedEffect(activeArranger) { activeArranger.start(null) }
                    }
                    Box(
                        Modifier
                            .width(if (fullWindowSearch) 900.dp else 380.dp)
                            .height(1200.dp)
                            .background(PersonaTheme.palette.background),
                    ) {
                        AssistantDrawer(
                            "", {}, groups, active = active.value, hasMain = true,
                            onEnd = null, onMain = {}, onOpen = {}, onInfo = {}, onNew = {}, onSettings = {},
                            onInbox = {}, inboxCount = 0, showTodos = false,
                            fullWindowSearch = fullWindowSearch,
                            arranger = activeArranger,
                            arrangeScope = arrangeScope,
                        )
                    }
                }
            }
        }
    }

    private fun activeState(key: SessionKey? = null) = mutableStateOf(key)

    @Test fun narrowDrawerCollapsesPersistsAndShowsTallyThenReopens() {
        render(activeState(main.key))

        rule.onNodeWithText("周报草稿").assertExists()
        rule.onNodeWithText("团建计划").assertExists()
        rule.onNodeWithTag("sidebar-pinned-folded-tally").assertDoesNotExist()

        rule.onNodeWithTag("sidebar-pinned-heading").performClick()
        rule.waitForIdle()

        rule.onNodeWithText("周报草稿").assertDoesNotExist()
        rule.onNodeWithText("团建计划").assertDoesNotExist()
        rule.onNodeWithTag("sidebar-pinned-folded-tally").assertExists()
        assertTrue(SidebarFoldStore(context).pinnedFolded)

        rule.onNodeWithTag("sidebar-pinned-heading").performClick()
        rule.waitForIdle()

        rule.onNodeWithText("周报草稿").assertExists()
        rule.onNodeWithText("团建计划").assertExists()
        rule.onAllNodesWithTag("sidebar-pinned-folded-tally").assertCountEquals(0)
        assertFalse(SidebarFoldStore(context).pinnedFolded)
    }

    @Test fun persistedFoldSurvivesANewStoreLikeAColdStart() {
        SidebarFoldStore(context).setPinnedFolded(true)
        render(activeState(main.key))

        rule.onNodeWithText("周报草稿").assertDoesNotExist()
        rule.onNodeWithText("团建计划").assertDoesNotExist()
        rule.onNodeWithTag("sidebar-pinned-folded-tally").assertExists()
    }

    @Test fun activePinnedConversationTemporarilyRevealsWithoutWritingPreference() {
        SidebarFoldStore(context).setPinnedFolded(true)
        val active = activeState(SessionKey("hub", "p1"))
        render(active)

        // Opening a pinned chat reveals the section visually even though it starts folded.
        rule.onNodeWithText("周报草稿").assertExists()
        rule.onNodeWithTag("sidebar-pinned-folded-tally").assertDoesNotExist()
        assertTrue("The temporary hold must not overwrite the stored preference", SidebarFoldStore(context).pinnedFolded)

        // Navigating to main restores the persisted folded state.
        rule.runOnIdle { active.value = main.key }
        rule.waitForIdle()
        rule.onNodeWithText("周报草稿").assertDoesNotExist()
        rule.onNodeWithTag("sidebar-pinned-folded-tally").assertExists()

        // Coming back to a pinned conversation reveals it again.
        rule.runOnIdle { active.value = SessionKey("hub", "p2") }
        rule.waitForIdle()
        rule.onNodeWithText("团建计划").assertExists()
        assertTrue(SidebarFoldStore(context).pinnedFolded)
    }

    @Test fun tappingHeadingWhileInsideAPinnedChatCollapsesImmediatelyAndPersists() {
        val active = activeState(SessionKey("hub", "p1"))
        render(active)

        rule.onNodeWithText("周报草稿").assertExists()
        rule.onNodeWithTag("sidebar-pinned-heading").performClick()
        rule.waitForIdle()

        rule.onNodeWithText("周报草稿").assertDoesNotExist()
        rule.onNodeWithTag("sidebar-pinned-folded-tally").assertExists()
        assertTrue(SidebarFoldStore(context).pinnedFolded)

        // Tapping again reopens and saves the open choice.
        rule.onNodeWithTag("sidebar-pinned-heading").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("周报草稿").assertExists()
        assertFalse(SidebarFoldStore(context).pinnedFolded)
    }

    @Test fun wideWindowHeaderFoldsAndShowsTally() {
        render(activeState(main.key), fullWindowSearch = true)

        rule.onNodeWithText("周报草稿").assertExists()
        rule.onNodeWithTag("sidebar-pinned-heading").performClick()
        rule.waitForIdle()

        rule.onNodeWithText("周报草稿").assertDoesNotExist()
        rule.onNodeWithTag("sidebar-pinned-folded-tally", useUnmergedTree = true).assertExists()
        assertTrue(SidebarFoldStore(context).pinnedFolded)

        rule.onNodeWithTag("sidebar-pinned-heading").performClick()
        rule.waitForIdle()
        rule.onNodeWithText("周报草稿").assertExists()
        assertFalse(SidebarFoldStore(context).pinnedFolded)
    }

    @Test fun arrangeModeKeepsPinnedExpandedWithoutAToggleEvenWhenStoredFolded() {
        SidebarFoldStore(context).setPinnedFolded(true)
        val arranger = ConversationArranger(prepare = { {} }, write = { it })
        render(activeState(main.key), arranger = arranger)
        rule.waitForIdle()
        rule.onNodeWithTag("conversation-arrange-done").assertExists()

        // Arrange mode force-opens the section and never offers the fold control.
        rule.onNodeWithText("周报草稿").assertExists()
        rule.onNodeWithText("团建计划").assertExists()
        rule.onNode(hasText("置顶") and hasClickAction()).assertDoesNotExist()
        rule.onAllNodesWithTag("sidebar-pinned-folded-tally").assertCountEquals(0)
    }
}
