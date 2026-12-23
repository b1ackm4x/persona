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
        /** Move the open pane to the adjacent conversation, or to Main when there is no next one. */
        val moveAway: () -> Unit,
        /** Move the open pane back to the archived conversation (undo or failed archive). */
        val moveBack: () -> Unit,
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
            interaction.moveAway()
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
        if (handle.navigatedAway) handle.interaction.moveBack()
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
            withContext(NonCancellable) { finishUnarchive(false) }
            throw cancelled
        } catch (error: Exception) {
            finishUnarchive(false)
            handle.interaction.hide()
            presentError(error)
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
