package persona.feature.assistant

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import persona.core.contracts.Session
import persona.core.contracts.SessionKey
import persona.core.contracts.api.AssistantManagement
import persona.core.contracts.api.AssistantRepository
import persona.core.contracts.api.AssistantSnapshot
import persona.core.designsystem.AppFeedback
import persona.core.designsystem.FeedbackAction
import persona.core.designsystem.FeedbackNotice
import persona.core.designsystem.FeedbackStyle
import persona.core.designsystem.Haptic
import persona.core.designsystem.JToastState
import persona.core.designsystem.UndoToastMillis

/**
 * The archive/undo state machine shared by every Android archive entry point (#33698).
 *
 * The row hides and the tap haptic fire before the hub call, and an Undo notice is shown immediately. Undo is race
 * proof: it restores the row and selection at once and, when the archive is still in flight, waits for it to settle
 * before deciding whether an unarchive call is needed. The repository's own archive fencing orders the matching
 * `beginConversationArchive` intents, so an undo that lands while the archive POST is pending replaces that intent.
 *
 * The class is free of Android `Resources` and Compose state: the host supplies the words, the masks and the navigation,
 * which lets the state machine run in a plain coroutine test.
 */
internal class ConversationArchiveCoordinator(
    private val scope: CoroutineScope,
    private val repository: AssistantRepository,
    private val management: AssistantManagement?,
    private val haptics: (Haptic) -> Unit,
    private val feedback: AppFeedback?,
    private val toast: JToastState,
    private val presentError: (Exception) -> Unit,
) {
    /** The view-mask and navigation effects one archive gesture asks its host to perform. */
    internal class Interaction(
        /** Add the optimistic hidden mask and cancel any restoring mask. */
        val hide: () -> Unit,
        /** Remove the optimistic hidden mask immediately (undo or a failed archive). */
        val reveal: () -> Unit,
        /** Release the optimistic mask once the hub snapshot has converged on the archive. */
        val commit: () -> Unit,
        /** Whether the archived conversation is the one currently open. */
        val isActive: () -> Boolean,
        /**
         * Move the open pane to the adjacent conversation, or to Main / the blank new-chat page when there is no next
         * one. Returns the automatic landing key (null when the host opens the blank new-chat page).
         */
        val moveAway: () -> SessionKey?,
        /** Move the open pane back to the archived conversation (undo or failed archive). */
        val moveBack: () -> Unit,
        /**
         * Whether the pane is still on the automatic [moveAway] landing [Handle.movedTo]. A user who navigated away
         * manually must not be pulled back by a late failure rollback. Defaults to `true` for simple fakes.
         */
        val isShowing: (SessionKey?) -> Boolean = { true },
    )

    internal class Handle(
        val key: SessionKey,
        val interaction: Interaction,
    ) {
        /** Completes once the archive's `beginConversationArchive(key, true)` has registered its fence. */
        val beginRegistered = CompletableDeferred<Unit>()
        /** `true` once the archive hub call and its finisher settled successfully; `false` on failure/cancellation. */
        val archiveSettled = CompletableDeferred<Boolean>()

        @Volatile var undoRequested: Boolean = false
        @Volatile var undoStarted: Boolean = false
        @Volatile var navigatedAway: Boolean = false
        /** The key [Interaction.moveAway] landed on, used to detect whether the user later navigated elsewhere. */
        @Volatile var movedTo: SessionKey? = null
    }

    /** Start one optimistic archive. Returns the handle the Undo action closes over. */
    fun archive(
        key: SessionKey,
        archivedWord: String,
        undoWord: String,
        interaction: Interaction,
    ): Handle {
        val handle = Handle(key, interaction)
        interaction.hide()
        haptics(Haptic.Tap)
        if (interaction.isActive()) {
            handle.navigatedAway = true
            handle.movedTo = interaction.moveAway()
        }
        showUndoNotice(handle, archivedWord, undoWord)
        scope.launch { runArchive(handle) }
        return handle
    }

    /** Undo the archive represented by [handle]; safe to invoke twice, the second call is a no-op. */
    fun undo(handle: Handle) {
        if (handle.undoStarted) return
        handle.undoStarted = true
        handle.undoRequested = true
        // Restore the row and, when the archive moved the open pane, bring the conversation back immediately.
        handle.interaction.reveal()
        if (handle.navigatedAway) handle.interaction.moveBack()
        scope.launch { runUndo(handle) }
    }

    private fun showUndoNotice(handle: Handle, archivedWord: String, undoWord: String) {
        val action = FeedbackAction(undoWord) { undo(handle) }
        // The shell's feedback gate owns presentation when it accepts the styled action notice. Otherwise the page's own
        // toast host renders it; an action keeps the notice for at least [UndoToastMillis].
        val presentedByShell = feedback?.notice(archivedWord, action, FeedbackStyle.Success) == true
        if (!presentedByShell) {
            toast.show(FeedbackNotice(
                message = archivedWord,
                action = action,
                style = FeedbackStyle.Success,
                durationMillis = UndoToastMillis,
            ))
        }
    }

    private suspend fun runArchive(handle: Handle) {
        val api = management
        if (api == null) {
            // No hub write is possible: settle the waits and roll the optimistic mask back. The production caller guards
            // this, but keeping the state machine sound on its own avoids a stuck row if it is ever reused.
            handle.beginRegistered.complete(Unit)
            handle.archiveSettled.complete(false)
            if (!handle.undoRequested) rollbackAfterFailure(handle, null)
            return
        }
        var finishArchive: suspend (Boolean) -> Unit = {}
        try {
            finishArchive = repository.beginConversationArchive(handle.key, archived = true)
            handle.beginRegistered.complete(Unit)
            api.archiveConversation(handle.key)
            finishArchive(true)
            handle.archiveSettled.complete(true)
        } catch (cancelled: CancellationException) {
            withContext(NonCancellable) { finishArchive(false) }
            handle.archiveSettled.complete(false)
            if (!handle.undoRequested) rollbackAfterFailure(handle, null)
            throw cancelled
        } catch (error: Exception) {
            finishArchive(false)
            handle.archiveSettled.complete(false)
            if (!handle.undoRequested) rollbackAfterFailure(handle, error)
            return
        }
        // Undo took ownership of the row and the fence; the archive coroutine must not commit or refresh the mask.
        if (handle.undoRequested) return
        assistantAttempt { repository.refresh() }
        awaitArchivedConvergence(handle.key)
        if (!handle.undoRequested) handle.interaction.commit()
    }

    private fun rollbackAfterFailure(handle: Handle, error: Exception?) {
        handle.interaction.reveal()
        // A late archive failure must not yank the pane back if the user already opened another conversation.
        if (handle.navigatedAway && handle.interaction.isShowing(handle.movedTo)) {
            handle.interaction.moveBack()
        }
        if (error != null) presentError(error)
    }

    private suspend fun awaitArchivedConvergence(key: SessionKey) {
        val converged: (persona.core.contracts.api.AssistantSnapshot) -> Boolean = { snapshot ->
            snapshot.conversations.none { it.key == key && !it.archived }
        }
        if (converged(repository.assistant.value)) return
        repository.assistant.first(converged)
    }

    private suspend fun runUndo(handle: Handle) {
        val api = management ?: return
        // Let the archive's optimistic fence register first so this unarchive intent supersedes it in order.
        handle.beginRegistered.await()
        var finishUnarchive: suspend (Boolean) -> Unit = {}
        try {
            finishUnarchive = repository.beginConversationArchive(handle.key, archived = false)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // The row is already revealed by the immediate undo; without a fence there is nothing to roll back.
            return
        }
        val archiveSucceeded = handle.archiveSettled.await()
        if (!archiveSucceeded) {
            // The archive never landed on the hub, so the conversation is still open: keep the optimistic restore and
            // settle the replacement fence quietly. The task requires no error toast in this race.
            finishUnarchive(true)
            assistantAttempt { repository.refresh() }
            return
        }
        try {
            api.unarchiveConversation(handle.key)
            finishUnarchive(true)
            assistantAttempt { repository.refresh() }
        } catch (cancelled: CancellationException) {
            withContext(NonCancellable) {
                finishUnarchive(false)
                assistantAttempt { repository.refresh() }
            }
            throw cancelled
        } catch (error: Exception) {
            finishUnarchive(false)
            // The hub still has the conversation archived: re-apply the mask and move off it, then re-converge the
            // repository so a failed rollback fence cannot leave a local archived=false drift or a leaked mask.
            handle.interaction.hide()
            if (handle.navigatedAway && handle.interaction.isActive()) {
                handle.movedTo = handle.interaction.moveAway()
            }
            presentError(error)
            assistantAttempt { repository.refresh() }
            awaitArchivedConvergence(handle.key)
            handle.interaction.commit()
        }
    }
}

/**
 * The next open conversation to show after archiving [archivedKey]: the row immediately after it in the canonical open
 * order, else [mainKey] (the caller opens Main when that is null too). The archived key itself is never returned.
 */
internal fun nextArchiveTargetKey(
    orderedKeys: List<SessionKey>,
    archivedKey: SessionKey,
    mainKey: SessionKey?,
): SessionKey? {
    val index = orderedKeys.indexOf(archivedKey)
    if (index >= 0 && index + 1 < orderedKeys.size) return orderedKeys[index + 1]
    return mainKey?.takeIf { it != archivedKey }
}

/** The canonical open order the archive navigation uses: live, non-archived, non-deleted conversations. */
internal fun archiveOrderedKeys(conversations: List<Session>): List<SessionKey> =
    conversations.filter { !it.archived && !it.deleted }.map { it.key }

/**
 * The sidebar's real visual order for archive navigation (#33698 P0-2): Directions, Pinned, browser-style sidebar
 * groups, then Others/Recent. The raw hub array is neither sorted nor filtered, so routing through
 * [orthogonalConversationGroups] matches what the user actually sees.
 *
 * [archivedKey] itself is retained in the result so [nextArchiveTargetKey] can locate its position and pick the row
 * after it; every other key in [excludedKeys] (other optimistic masks and tombstones) is dropped. The main session,
 * the built-in background supervisor and synthetic external-direction rows are never navigation targets.
 */
internal fun archiveVisibleOrderKeys(
    snapshot: AssistantSnapshot,
    words: ConversationWords,
    archivedKey: SessionKey,
    excludedKeys: Set<SessionKey> = emptySet(),
    conversationTreeEnabled: Boolean = false,
): List<SessionKey> {
    val background = snapshot.backgroundSupervisor?.takeIf(String::isNotBlank)
    val hiddenOthers = excludedKeys - archivedKey
    val cleaned = snapshot.copy(
        conversations = snapshot.conversations.filter {
            !it.deleted && !it.archived && it.key !in hiddenOthers
        },
    )
    val groups = orthogonalConversationGroups(
        cleaned,
        query = "",
        words = words,
        activeTag = null,
        conversationTreeEnabled = conversationTreeEnabled,
    )
    val externalIds = groups.externalDirections.keys
    val ordered = ArrayList<SessionKey>()
    val seen = HashSet<SessionKey>()
    fun add(session: Session) {
        if (session.key == snapshot.mainSession) return
        if (background != null && session.sessionId == background) return
        if (session.sessionId in externalIds) return
        if (seen.add(session.key)) ordered += session.key
    }
    groups.directions.forEach(::add)
    groups.pinned.forEach(::add)
    groups.sidebarGroups.forEach { section -> section.items.forEach(::add) }
    groups.others.forEach(::add)
    return ordered
}
