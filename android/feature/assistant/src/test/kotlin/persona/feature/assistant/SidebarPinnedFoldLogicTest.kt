package persona.feature.assistant

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import persona.core.contracts.Session
import persona.core.contracts.SessionKey
import persona.core.contracts.api.LeaderCounts

/**
 * Pure logic behind the Pinned section fold: resolving the active pinned id and the collapsed-state tally
 * (aligned with [SidebarDirectionsFoldLogicTest] and Web `SidebarDirectionsSection(foldKey = "pinned-conversations")`).
 */
class SidebarPinnedFoldLogicTest {

    private fun pinned(
        id: String,
        status: String = "idle",
        state: String? = null,
        backgroundWaiting: Boolean = false,
    ) = Session(
        machineId = "hub",
        sessionId = id,
        title = "Pinned $id",
        status = status,
        state = state,
        backgroundWaiting = backgroundWaiting,
    )

    private val main = pinned("main")
    private val groups = ConversationGroups(
        main = main,
        pinned = listOf(pinned("p1"), pinned("p2")),
    )

    @Test fun activePinnedIdReturnsOnlySelectedPinnedConversation() {
        assertEquals("p1", activePinnedId(groups, SessionKey("hub", "p1"), shadeConversations = true))
        assertEquals("p2", activePinnedId(groups, SessionKey("hub", "p2"), shadeConversations = true))
    }

    @Test fun activePinnedIdIgnoresNonPinnedActiveConversation() {
        assertNull(activePinnedId(groups, main.key, shadeConversations = true))
        assertNull(activePinnedId(groups, SessionKey("hub", "recent-1"), shadeConversations = true))
        assertNull(activePinnedId(groups, null, shadeConversations = true))
    }

    @Test fun activePinnedIdNullWhenConversationShadingOff() {
        // A place root shades its row instead of the open conversation, so the section follows the stored preference.
        assertNull(activePinnedId(groups, SessionKey("hub", "p1"), shadeConversations = false))
    }

    @Test fun pinnedFoldedCountsFollowPriorityAndLeaderCounts() {
        val entries = listOf(
            // Own NeedsYou wins over working/unread.
            pinned("p1", status = "blocked", state = "needs_you"),
            // LeaderCounts.running counts as working even when the conversation is idle.
            pinned("p2", status = "idle"),
            // Own working.
            pinned("p3", status = "working", state = "working"),
            // Unread conversation.
            pinned("p4", status = "done", state = "unread"),
            // Idle conversation contributes nothing.
            pinned("p5", status = "idle"),
        )
        val counts = mapOf(
            "p2" to LeaderCounts(running = true, needsYou = 0),
        )
        val tally = directionFoldedCounts(entries, counts, externalDirectionIds = emptySet())
        assertEquals(1, tally.needsYou)
        assertEquals(0, tally.backgroundWaiting)
        assertEquals(2, tally.working)
        assertEquals(1, tally.unread)
        assertTrue(tally.hasAny)

        val empty = directionFoldedCounts(listOf(pinned("idle")), emptyMap())
        assertFalse(empty.hasAny)
    }
}
