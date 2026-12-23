package persona.feature.assistant

import androidx.test.ext.junit.runners.AndroidJUnit4
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.test.advanceUntilIdle
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.annotation.Config
import persona.core.contracts.Session
import persona.core.contracts.SessionKey
import persona.core.contracts.api.AssistantManagement
import persona.core.contracts.api.AssistantNotes
import persona.core.contracts.api.AssistantRepository
import persona.core.contracts.api.AssistantSnapshot
import persona.core.contracts.api.MemoryFile
import persona.core.contracts.api.Run
import persona.core.contracts.api.ScheduledTask
import persona.core.designsystem.AppFeedback
import persona.core.designsystem.FeedbackStyle
import persona.core.designsystem.Haptic
import persona.core.designsystem.JToastState
import java.io.IOException

/**
 * The archive/undo state machine's race and rollback guarantees (#33698). These run on a test scheduler with fakes so
 * the in-flight archive window is deterministic; the Compose/UI-level behavior is covered by the Robolectric screen tests.
 */
@RunWith(AndroidJUnit4::class)
@Config(sdk = [35])
class ConversationArchiveCoordinatorTest {
    private val key = SessionKey("hub", "a")
    private val mainKey = SessionKey("hub", "main")
    private val session = Session(machineId = "hub", sessionId = "a", title = "A", assistant = true)

    private class RecordingRepository(initial: AssistantSnapshot) : AssistantRepository {
        override val assistant = MutableStateFlow(initial)
        val begins = mutableListOf<Boolean>()
        val finished = mutableListOf<Boolean>()
        var refreshCount = 0

        override suspend fun refresh() {
            refreshCount++
            // The hub now reports the key archived: the open snapshot no longer contains it.
            assistant.value = assistant.value.copy(conversations = emptyList())
        }

        override suspend fun beginConversationArchive(
            session: SessionKey, archived: Boolean,
        ): suspend (Boolean) -> Unit {
            begins += archived
            return { succeeded -> finished += succeeded }
        }
    }

    private class RecordingManagement : AssistantManagement {
        val archives = mutableListOf<SessionKey>()
        val unarchives = mutableListOf<SessionKey>()
        var archiveError: Throwable? = null
        var unarchiveError: Throwable? = null
        var archiveGate: CompletableDeferred<Unit>? = null

        override fun forManager(manager: String?): AssistantManagement = this
        override suspend fun warm() = Unit
        override suspend fun archiveConversation(session: SessionKey) {
            archiveGate?.await()
            archiveError?.let { throw it }
            archives += session
        }
        override suspend fun unarchiveConversation(session: SessionKey) {
            unarchives += session
            unarchiveError?.let { throw it }
        }
        override suspend fun archivedConversations(): List<Session> = emptyList()
        override suspend fun endConversation(session: SessionKey) = Unit
        override suspend fun renameConversation(session: SessionKey, title: String) = Unit
        override suspend fun tasks(): List<ScheduledTask> = emptyList()
        override suspend fun saveTask(task: ScheduledTask): ScheduledTask = task
        override suspend fun deleteTask(id: String) = Unit
        override suspend fun runTask(id: String): SessionKey = SessionKey("hub", "task")
        override suspend fun freshTask(id: String): ScheduledTask = error("Unexpected")
        override suspend fun runs(): List<Run> = emptyList()
        override suspend fun notes(): AssistantNotes = AssistantNotes()
        override suspend fun setNotes(text: String) = Unit
        override suspend fun memory(): List<MemoryFile> = emptyList()
        override suspend fun saveMemory(name: String, content: String) = Unit
        override suspend fun deleteMemory(name: String) = Unit
    }

    private class Ui {
        val events = mutableListOf<String>()
        var active = false
        var hideCount = 0
        var revealCount = 0
        var commitCount = 0
        var awayCount = 0
        var backCount = 0
        /** The key [moveAway] reports as its landing target. */
        var awayTarget: SessionKey? = null
        /** Configurable "still on the automatic landing" probe; calls are recorded in [showingCalls]. */
        var showing: (SessionKey?) -> Boolean = { true }
        val showingCalls = mutableListOf<SessionKey?>()
        fun interaction() = ConversationArchiveCoordinator.Interaction(
            hide = { hideCount++; events += "hide" },
            reveal = { revealCount++; events += "reveal" },
            commit = { commitCount++; events += "commit" },
            isActive = { active },
            moveAway = { awayCount++; events += "away"; awayTarget },
            moveBack = { backCount++; events += "back" },
            isShowing = { target -> showingCalls += target; showing(target) },
        )
    }

    private fun coordinator(
        scope: CoroutineScope,
        repo: RecordingRepository,
        management: RecordingManagement,
        toast: JToastState,
        feedback: AppFeedback? = null,
        errors: MutableList<Throwable> = mutableListOf(),
        haptics: MutableList<Haptic> = mutableListOf(),
    ) = ConversationArchiveCoordinator(
        scope = scope,
        repository = repo,
        management = management,
        haptics = { haptics += it },
        feedback = feedback,
        toast = toast,
        presentError = { errors += it },
    )

    private fun snapshotWithKey() = AssistantSnapshot(mainKey, listOf(session))

    @Test fun archiveHidesImmediatelyHapticsAndShowsUndoThenCommits() = runTest {
        val repo = RecordingRepository(snapshotWithKey())
        val management = RecordingManagement()
        val toast = JToastState()
        val haptics = mutableListOf<Haptic>()
        val ui = Ui()
        val coord = coordinator(this, repo, management, toast, haptics = haptics)

        coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        advanceUntilIdle()

        assertEquals(1, ui.hideCount)
        assertEquals(0, ui.revealCount)
        assertEquals(1, ui.commitCount)
        assertEquals(listOf(Haptic.Tap), haptics)
        assertEquals(listOf(key), management.archives)
        assertEquals(listOf(true), repo.begins)
        assertEquals(listOf(true), repo.finished)
        assertEquals("Archived", toast.current?.message)
        assertEquals("Undo", toast.current?.action?.label)
        // The notice is long-lived because it carries an action.
        assertEquals(8_000L, toast.current?.durationMillis)
    }

    @Test fun shellAcceptedActionNoticeSkipsToastFallback() = runTest {
        val repo = RecordingRepository(snapshotWithKey())
        val toast = JToastState()
        var presented = false
        val feedback = object : AppFeedback {
            override fun failure(error: Throwable, operation: Boolean): Boolean = false
            override fun notice(message: String): Boolean = false
            override fun notice(message: String, action: persona.core.designsystem.FeedbackAction, style: FeedbackStyle): Boolean {
                presented = true
                return true
            }
        }
        val coord = coordinator(this, repo, RecordingManagement(), toast, feedback = feedback)
        coord.archive(key, "Archived", "Undo", Ui().interaction())
        runCurrent()
        assertTrue(presented)
        assertEquals(null, toast.current)
    }

    @Test fun undoDuringFlightAfterSuccessfulArchiveUnarchivesAndMovesBack() = runTest {
        val gate = CompletableDeferred<Unit>()
        val management = RecordingManagement().apply { archiveGate = gate }
        val repo = RecordingRepository(snapshotWithKey())
        val ui = Ui().apply { active = true }
        val coord = coordinator(this, repo, management, JToastState())

        val handle = coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        assertEquals(listOf(true), repo.begins)
        assertTrue(ui.events.contains("away"))

        coord.undo(handle)
        runCurrent()
        // Undo restores immediately, navigates back, and stages the unarchive fence in order.
        assertEquals(1, ui.revealCount)
        assertTrue(ui.events.indexOf("reveal") < ui.events.indexOf("back"))
        assertEquals(listOf(true, false), repo.begins)
        assertTrue(management.unarchives.isEmpty())

        gate.complete(Unit)
        runCurrent()
        advanceUntilIdle()

        assertEquals(listOf(key), management.archives)
        assertEquals(listOf(key), management.unarchives)
        assertEquals(1, ui.moveBackCount())
        // The archive coroutine must not commit over the undo.
        assertEquals(0, ui.commitCount)
    }

    @Test fun undoDuringFlightAfterFailedArchiveStaysRestoredAndSilent() = runTest {
        val gate = CompletableDeferred<Unit>()
        val management = RecordingManagement().apply {
            archiveGate = gate
            archiveError = IOException("archive down")
        }
        val repo = RecordingRepository(snapshotWithKey())
        val errors = mutableListOf<Throwable>()
        val ui = Ui()
        val coord = coordinator(this, repo, management, JToastState(), errors = errors)

        val handle = coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        coord.undo(handle)
        runCurrent()

        gate.complete(Unit)
        runCurrent()
        advanceUntilIdle()

        assertTrue(management.unarchives.isEmpty())
        assertTrue(errors.isEmpty())
        assertEquals(1, ui.hideCount) // never re-hidden
        assertEquals(1, ui.revealCount)
    }

    @Test fun undoAfterSuccessWhenUnarchiveFailsReHidesAndReports() = runTest {
        val management = RecordingManagement().apply { unarchiveError = IOException("unarchive down") }
        val repo = RecordingRepository(snapshotWithKey())
        val errors = mutableListOf<Throwable>()
        val ui = Ui()
        val coord = coordinator(this, repo, management, JToastState(), errors = errors)

        val handle = coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        advanceUntilIdle()
        assertEquals(1, ui.commitCount)

        coord.undo(handle)
        runCurrent()
        advanceUntilIdle()

        assertEquals(listOf(key), management.unarchives)
        assertEquals(1, errors.size)
        // Initial hide plus the rollback hide after the failed unarchive.
        assertEquals(2, ui.hideCount)
    }

    @Test fun undoFailureWhileStillOnArchivedSessionMovesAwayAgainRefreshesAndCommits() = runTest {
        val management = RecordingManagement().apply { unarchiveError = IOException("unarchive down") }
        val repo = RecordingRepository(snapshotWithKey())
        val errors = mutableListOf<Throwable>()
        val ui = Ui().apply {
            active = true
            awayTarget = SessionKey("hub", "b")
        }
        val coord = coordinator(this, repo, management, JToastState(), errors = errors)

        val handle = coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        advanceUntilIdle()
        assertEquals(1, ui.commitCount)

        coord.undo(handle)
        runCurrent()
        advanceUntilIdle()

        assertEquals(listOf(key), management.unarchives)
        assertEquals(1, errors.size)
        // Initial hide plus the failure re-hide; initial moveAway plus the failure re-moveAway after undo moved back.
        assertEquals(2, ui.hideCount)
        assertEquals(2, ui.awayCount)
        // The archive committed once and the undo-failure convergence commits again: no mask leaks.
        assertEquals(2, ui.commitCount)
        // The failure path re-reads the hub so the repository cannot stay on the rolled-back archived=false row.
        assertEquals(2, repo.refreshCount)
        assertTrue(ui.events.indexOf("back") < ui.events.lastIndexOf("away"))
    }

    @Test fun inFlightUndoWithSuccessfulArchiveButFailedUnarchiveRefreshesHidesAndCommits() = runTest {
        val gate = CompletableDeferred<Unit>()
        val management = RecordingManagement().apply {
            archiveGate = gate
            unarchiveError = IOException("unarchive down")
        }
        val repo = RecordingRepository(snapshotWithKey())
        val errors = mutableListOf<Throwable>()
        val ui = Ui().apply { active = true }
        val coord = coordinator(this, repo, management, JToastState(), errors = errors)

        val handle = coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        coord.undo(handle)
        runCurrent()
        // Undo is parked waiting for the in-flight archive; the unarchive call has not happened yet.
        assertTrue(management.unarchives.isEmpty())

        gate.complete(Unit)
        runCurrent()
        advanceUntilIdle()

        assertEquals(listOf(key), management.archives)
        assertEquals(listOf(key), management.unarchives)
        assertEquals(1, errors.size)
        // The archive never committed because undo took ownership; the failure convergence commits exactly once.
        assertEquals(2, ui.hideCount)
        assertEquals(2, ui.awayCount)
        assertEquals(1, ui.commitCount)
        assertEquals(1, repo.refreshCount)
    }

    @Test fun failedSlowArchiveRollbackSkipsMoveBackWhenUserAlreadyMovedElsewhere() = runTest {
        val management = RecordingManagement().apply { archiveError = IOException("archive down") }
        val repo = RecordingRepository(snapshotWithKey())
        val errors = mutableListOf<Throwable>()
        val ui = Ui().apply {
            active = true
            awayTarget = SessionKey("hub", "b")
            showing = { false } // the user manually opened another conversation during the slow archive
        }
        val coord = coordinator(this, repo, management, JToastState(), errors = errors)

        coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        advanceUntilIdle()

        assertEquals(1, errors.size)
        assertEquals(1, ui.revealCount)
        assertEquals(0, ui.backCount)
        assertEquals(listOf(SessionKey("hub", "b")), ui.showingCalls)
    }

    @Test fun failedSlowArchiveRollbackMovesBackWhenPaneStillOnAutomaticTarget() = runTest {
        val management = RecordingManagement().apply { archiveError = IOException("archive down") }
        val repo = RecordingRepository(snapshotWithKey())
        val errors = mutableListOf<Throwable>()
        val ui = Ui().apply {
            active = true
            awayTarget = SessionKey("hub", "b")
        }
        val coord = coordinator(this, repo, management, JToastState(), errors = errors)

        coord.archive(key, "Archived", "Undo", ui.interaction())
        runCurrent()
        advanceUntilIdle()

        assertEquals(1, errors.size)
        assertEquals(1, ui.revealCount)
        assertEquals(1, ui.backCount)
        assertEquals(listOf(SessionKey("hub", "b")), ui.showingCalls)
    }

    @Test fun undoIsReentrant() = runTest {
        val management = RecordingManagement()
        val repo = RecordingRepository(snapshotWithKey())
        val coord = coordinator(this, repo, management, JToastState())
        val handle = coord.archive(key, "Archived", "Undo", Ui().interaction())
        runCurrent()
        advanceUntilIdle()

        coord.undo(handle)
        coord.undo(handle)
        runCurrent()
        advanceUntilIdle()

        assertEquals(1, management.unarchives.size)
    }

    @Test fun nextArchiveTargetPicksNextSiblingThenMain() {
        val ordered = listOf(mainKey, key, SessionKey("hub", "b"))
        assertEquals(SessionKey("hub", "b"), nextArchiveTargetKey(ordered, key, mainKey))
        // Last sibling falls back to Main.
        assertEquals(mainKey, nextArchiveTargetKey(listOf(key, SessionKey("hub", "b")), SessionKey("hub", "b"), mainKey))
        // No main either: null lets the host open the new-chat page.
        assertEquals(null, nextArchiveTargetKey(listOf(key), key, null))
        // The archived key is never its own target and a missing key falls back to Main.
        assertEquals(mainKey, nextArchiveTargetKey(listOf(key), key, mainKey))
        assertEquals(mainKey, nextArchiveTargetKey(listOf(SessionKey("hub", "x")), key, mainKey))
    }

    @Test fun archiveOrderedKeysDropsArchivedAndDeleted() {
        val open = Session(machineId = "hub", sessionId = "a")
        val archived = Session(machineId = "hub", sessionId = "b", archived = true)
        val deleted = Session(machineId = "hub", sessionId = "c", deleted = true)
        assertEquals(listOf(SessionKey("hub", "a")), archiveOrderedKeys(listOf(open, archived, deleted)))
    }

    @Test fun archiveVisibleOrderKeysUsesSidebarOrderAndSkipsMasksAndNonTargets() {
        val main = Session(machineId = "hub", sessionId = "main", title = "Main", assistant = true)
        val background = Session(machineId = "hub", sessionId = "bg", title = "Supervisor", assistant = true)
        val direction = Session(machineId = "hub", sessionId = "d", title = "Direction", assistant = true)
        val pinned = Session(machineId = "hub", sessionId = "p", title = "Pinned", assistant = true)
        // Deliberately shuffled raw hub order; updated times are newest-first within Recent.
        val newest = Session(machineId = "hub", sessionId = "b", title = "B", assistant = true, updatedAt = "2026-12-22T09:00:00Z")
        val archivedNow = Session(machineId = "hub", sessionId = "a", title = "A", assistant = true, updatedAt = "2026-12-21T09:00:00Z")
        val oldest = Session(machineId = "hub", sessionId = "c", title = "C", assistant = true, updatedAt = "2026-12-20T09:00:00Z")
        val deleted = Session(machineId = "hub", sessionId = "del", title = "Deleted", assistant = true, deleted = true)
        val external = persona.core.contracts.ExternalDirection(sessionId = "ext")
        val snapshot = AssistantSnapshot(
            mainSession = SessionKey("hub", "main"),
            conversations = listOf(oldest, archivedNow, newest, pinned, direction, main, background, deleted),
            leaders = listOf("d", "ext"),
            externalDirections = mapOf("ext" to external),
            conversationPins = listOf(persona.core.contracts.api.ConversationPin(conversationId = "p")),
            backgroundSupervisor = "bg",
        )
        val words = ConversationWords(untitled = "Untitled", handoff = "Handoff", handoffNamed = "Handoff")
        val aKey = SessionKey("hub", "a")
        val bKey = SessionKey("hub", "b")

        // The host passes the current mask set, which already contains the key being archived (hide runs first) and
        // the previous fast-archived B. The function keeps A to locate its position but drops every other mask.
        val ordered = archiveVisibleOrderKeys(
            snapshot = snapshot,
            words = words,
            archivedKey = aKey,
            excludedKeys = setOf(aKey, bKey),
        )

        assertEquals(
            listOf(
                SessionKey("hub", "d"), // Directions (external `ext` row skipped)
                SessionKey("hub", "p"), // Pinned
                aKey, // Recent, updated desc: A then C (B masked out)
                SessionKey("hub", "c"),
            ),
            ordered,
        )
        // The next row after the archived A is C, never the previously archived B.
        assertEquals(SessionKey("hub", "c"), nextArchiveTargetKey(ordered, aKey, SessionKey("hub", "main")))
        // Non-targets never appear.
        listOf(SessionKey("hub", "main"), SessionKey("hub", "bg"), SessionKey("", "ext"), bKey, SessionKey("hub", "del"))
            .forEach { assertFalse(it in ordered) }
    }

    private fun Ui.moveBackCount(): Int = events.count { it == "back" }
}
