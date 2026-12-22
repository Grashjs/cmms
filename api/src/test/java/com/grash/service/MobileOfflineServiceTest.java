package com.grash.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.grash.dto.TaskShowDTO;
import com.grash.dto.offline.*;
import com.grash.exception.CustomException;
import com.grash.mapper.TaskMapper;
import com.grash.model.*;
import com.grash.model.enums.TaskType;
import com.grash.repository.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;
import java.time.*;
import java.util.*;
import java.util.stream.LongStream;
import static com.grash.dto.offline.MobileOfflineResult.Status.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class MobileOfflineServiceTest {
    @Mock MobileOfflineRepository repository;
    @Mock MobileOfflineSnapshotService snapshots;
    @Mock MobileOfflineAccessService access;
    @Mock TaskRepository tasks;
    @Mock TaskService mutations;
    @Mock TaskMapper mapper;
    @Mock CommentService comments;
    @Mock MobileOfflineFileService files;
    @Mock WorkOrderService workOrders;
    @Mock org.springframework.context.ApplicationEventPublisher events;
    @Mock com.grash.repository.CommentRepository commentRepository;
    @Mock LaborService labors;
    @Mock LaborRepository laborRepository;
    ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    MobileOfflineService service;
    User user;
    Task task;

    @BeforeEach void setup() {
        service = new MobileOfflineService(repository, snapshots, access, tasks, mutations, mapper, json, comments, commentRepository, files, workOrders, events, labors, laborRepository);
        Company company = new Company(); company.setId(52L);
        user = new User(); user.setId(34L); user.setCompany(company);
        WorkOrder wo = new WorkOrder(); wo.setId(10L); wo.setCompany(company);
        TaskBase base = new TaskBase(); base.setTaskType(TaskType.TEXT);
        task = new Task(base, wo, null, "A"); task.setVersion(3); task.setId(7L); task.setCompany(company);
    }

    MobileOfflineOperation operation() {
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, 7L, MobileOfflineOperation.Type.SET_TASK_VALUE,
                3L, "B", Instant.parse("2026-11-03T12:00:00Z"));
    }

    void eligible() {
        when(access.authorizationExpiry(eq(user), any())).thenAnswer(call ->
                Optional.of(call.<Instant>getArgument(1).plus(Duration.ofDays(30))));
    }
    void writable() {
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
        when(access.canEdit(10L, user)).thenReturn(true);
        when(tasks.findForUpdate(7L, 52L)).thenReturn(Optional.of(task));
    }
    void first(MobileOfflineOperation op) {
        when(repository.reserveOperation(eq(52L), eq(34L), eq(op.operationId()), eq(10L), anyString(), any())).thenReturn(true);
    }

    Map<UUID, MobileOfflineRepository.Receipt> ledger() {
        Map<UUID, MobileOfflineRepository.Receipt> saved = new HashMap<>();
        when(repository.reserveOperation(eq(52L), eq(34L), any(), eq(10L), anyString(), any())).thenAnswer(call -> {
            UUID id = call.getArgument(2);
            if (saved.containsKey(id)) return false;
            saved.put(id, new MobileOfflineRepository.Receipt(id, 10L, call.getArgument(4), null));
            return true;
        });
        doAnswer(call -> {
            UUID id = call.getArgument(2);
            var previous = saved.get(id);
            saved.put(id, new MobileOfflineRepository.Receipt(id, 10L, previous.payloadHash(), call.getArgument(3)));
            return null;
        }).when(repository).finishOperation(eq(52L), eq(34L), any(), anyString());
        lenient().when(repository.receipt(eq(52L), eq(34L), any())).thenAnswer(call -> Optional.ofNullable(saved.get(call.getArgument(2))));
        return saved;
    }

    void taskMutation() {
        when(mutations.applyPatch(eq(task), any(), eq(user))).thenAnswer(call -> {
            com.grash.dto.TaskPatchDTO patch = call.getArgument(1);
            assertEquals(task.getVersion(), patch.getVersion());
            if (patch.hasValue()) task.setValue(patch.getValue());
            if (patch.hasNotes()) task.setNotes(patch.getNotes());
            task.setVersion(task.getVersion() + 1);
            return task;
        });
        when(mapper.toShowDto(task)).thenAnswer(call -> {
            TaskShowDTO result = new TaskShowDTO();
            result.setId(task.getId()); result.setVersion(task.getVersion());
            result.setValue(task.getValue()); result.setNotes(task.getNotes());
            return result;
        });
    }

    MobileOfflineOperation notesOperation(UUID predecessor) {
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, 7L,
                MobileOfflineOperation.Type.SET_TASK_NOTES, 3L, null, Instant.now(), "notes B", null, predecessor);
    }

    MobileOfflineOperation commentOperation(String content) {
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.CREATE_COMMENT, null, null, Instant.now(), null, content, null);
    }

    MobileOfflineOperation commentMutation(MobileOfflineOperation.Type type, Instant updatedAt) {
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                type, null, null, Instant.now(), null,
                type == MobileOfflineOperation.Type.UPDATE_COMMENT ? "Revised" : null,
                null, null, null, null, null, null, 99L, updatedAt);
    }

    private MobileOfflineOperation workOrderCreation() {
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, null, null,
                MobileOfflineOperation.Type.CREATE_WORK_ORDER, null, null, Instant.now(),
                null, null, null, null, null, null, null, null, null, null,
                new MobileOfflineWorkOrderCreation("Pump failure", null, null, null, null,
                        null, false, null, null, List.of()));
    }

    @Test void createsAnOrderWithoutExistingTargetAndReplaysTheSameReceipt() {
        eligible();
        var operation = workOrderCreation();
        var saved = new java.util.concurrent.atomic.AtomicReference<MobileOfflineRepository.Receipt>();
        when(repository.reserveOperation(eq(52L), eq(34L), eq(operation.operationId()), isNull(), anyString(), any()))
                .thenAnswer(call -> saved.compareAndSet(null, new MobileOfflineRepository.Receipt(
                        operation.operationId(), null, call.getArgument(4), null)));
        doAnswer(call -> {
            saved.set(new MobileOfflineRepository.Receipt(operation.operationId(), 150L,
                    saved.get().payloadHash(), call.getArgument(4)));
            return null;
        }).when(repository).finishWorkOrderCreation(eq(52L), eq(34L), eq(operation.operationId()), eq(150L), anyString());
        when(repository.receipt(52L, 34L, operation.operationId())).thenAnswer(call -> Optional.of(saved.get()));
        var input = new com.grash.dto.workOrder.WorkOrderPostDTO();
        input.setTitle("Pump failure");
        var created = new WorkOrder();
        created.setId(150L);
        created.setCustomId("WO000150");
        when(access.validateWorkOrderCreation(operation.workOrderCreation(), user)).thenReturn(input);
        when(workOrders.createByUser(input, user, operation.operationId())).thenReturn(created);
        when(access.canView(150L, user)).thenReturn(true, false);

        var first = service.submit(operation, user);
        assertEquals(150L, first.createdWorkOrder().id());
        assertEquals(first, service.submit(operation, user));
        var redacted = service.submit(operation, user);
        assertEquals(APPLIED, redacted.status());
        assertNull(redacted.createdWorkOrder());
        assertEquals(MobileOfflineResult.Visibility.WORK_ORDER_UNAVAILABLE, redacted.visibility());
        verify(workOrders, times(1)).createByUser(input, user, operation.operationId());
        verify(access, never()).existsInCompany(anyLong(), any());
    }

    @Test void creationRefusalIsDurableWithoutAllocatingAnOrderId() {
        eligible();
        var operation = workOrderCreation();
        when(repository.reserveOperation(eq(52L), eq(34L), eq(operation.operationId()), isNull(), anyString(), any()))
                .thenReturn(true);
        when(access.validateWorkOrderCreation(operation.workOrderCreation(), user))
                .thenThrow(new CustomException("REQUIRED_WORK_ORDER_FIELDS", org.springframework.http.HttpStatus.BAD_REQUEST));

        assertEquals(REJECTED, service.submit(operation, user).status());
        verify(repository).finishOperation(eq(52L), eq(34L), eq(operation.operationId()), contains("REQUIRED_WORK_ORDER_FIELDS"));
        verifyNoInteractions(workOrders);
    }

    @Test void offlineCommentEditReusesItsReceiptAfterLostResponse() {
        eligible(); ledger(); timeAccessible();
        Instant updatedAt = Instant.parse("2026-11-01T10:00:00Z");
        Comment comment = new Comment(); comment.setId(99L); comment.setUser(user);
        comment.setUpdatedAt(Date.from(updatedAt));
        var edit = commentMutation(MobileOfflineOperation.Type.UPDATE_COMMENT, updatedAt);
        assertTrue(edit.isShapeValid());
        when(commentRepository.findForOfflineUpdate(99L, 52L, 10L)).thenReturn(Optional.of(comment));
        when(commentRepository.existsByIdAndCompany_IdAndWorkOrder_Id(99L, 52L, 10L)).thenReturn(true);
        var firstResult = service.submit(edit, user);
        var replay = service.submit(edit, user);
        assertEquals(APPLIED, firstResult.status());
        assertEquals(APPLIED, replay.status());
        verify(comments, times(1)).updateOffline(comment, "Revised", user);
    }

    @Test void offlineCommentDeleteRejectsAStaleVersionWithoutDeleting() {
        eligible(); ledger(); timeAccessible();
        var deletion = commentMutation(MobileOfflineOperation.Type.DELETE_COMMENT,
                Instant.parse("2026-11-01T10:00:00Z"));
        Comment comment = new Comment(); comment.setId(99L); comment.setUser(user);
        comment.setUpdatedAt(Date.from(Instant.parse("2026-11-01T11:00:00Z")));
        when(commentRepository.findForOfflineUpdate(99L, 52L, 10L)).thenReturn(Optional.of(comment));
        assertTrue(deletion.isShapeValid());
        var result = service.submit(deletion, user);
        assertEquals(CONFLICT, result.status());
        assertEquals("COMMENT_CHANGED", result.code());
        verify(commentRepository, never()).delete(any(Comment.class));
    }

    @Test void eligibilityReturnsTheAuthorizedDeadlineOnlyForAnEligibleAccount() {
        var denied = service.eligibility(user); assertNull(denied.authorizedUntil()); assertFalse(denied.eligible());
        Instant expiry = Instant.now().plus(Duration.ofDays(2));
        when(access.authorizationExpiry(eq(user), any())).thenReturn(Optional.of(expiry));
        var allowed = service.eligibility(user);
        assertTrue(allowed.enabled());
        assertTrue(allowed.eligible());
        assertEquals(expiry, allowed.authorizedUntil());
    }

    @Test void ineligibleAccountCannotMutatePrepareOrDownload() {
        assertEquals(403, assertThrows(CustomException.class, () -> service.submit(operation(), user)).getHttpStatus().value());
        assertThrows(CustomException.class, () -> service.prepare(10, UUID.randomUUID(), user));
        assertEquals("OFFLINE_NOT_AUTHORIZED", assertThrows(CustomException.class,
                () -> service.downloadFile(10, 1, user)).getMessage());
        verifyNoInteractions(repository, tasks, mutations, snapshots, files);
    }

    @Test void appliedReceiptAndMutationUseStableIdAndReplayDoesNotInvokeMutationAgain() throws Exception {
        eligible(); writable();
        var op = operation();
        Map<UUID, MobileOfflineRepository.Receipt> saved = new HashMap<>();
        when(repository.reserveOperation(eq(52L), eq(34L), eq(op.operationId()), eq(10L), anyString(), any()))
                .thenAnswer(invocation -> {
                    if (saved.containsKey(op.operationId())) return false;
                    saved.put(op.operationId(), new MobileOfflineRepository.Receipt(op.operationId(), 10L,
                            invocation.getArgument(4), null));
                    return true;
                });
        doAnswer(invocation -> {
            var old = saved.get(op.operationId());
            saved.put(op.operationId(), new MobileOfflineRepository.Receipt(old.operationId(), old.workOrderId(),
                    old.payloadHash(), invocation.getArgument(3)));
            return null;
        }).when(repository).finishOperation(eq(52L), eq(34L), eq(op.operationId()), anyString());
        when(repository.receipt(52L, 34L, op.operationId())).thenAnswer(i -> Optional.ofNullable(saved.get(op.operationId())));
        when(mutations.applyPatch(eq(task), any(), eq(user))).thenReturn(task);
        TaskShowDTO dto = new TaskShowDTO(); dto.setId(7L); dto.setVersion(4); dto.setValue("B");
        when(mapper.toShowDto(task)).thenReturn(dto);
        when(tasks.existsByIdAndCompany_IdAndWorkOrder_Id(7L, 52L, 10L)).thenReturn(true);

        var initial = service.submit(op, user);
        var replay = service.submit(op, user);
        assertEquals(APPLIED, initial.status()); assertEquals(initial, replay);
        verify(mutations, times(1)).applyPatch(eq(task), argThat(p -> p.hasValue() && !p.hasNotes() && p.getVersion() == 3), eq(user));
        var altered = new MobileOfflineOperation(op.operationId(), 52L, 34L, 10L, 7L, op.type(), 3L, "different", op.occurredAt());
        assertEquals("OPERATION_ID_REUSED", assertThrows(CustomException.class, () -> service.submit(altered, user)).getMessage());
    }

    @Test void webConflictIsDurableAndNeverCallsMutation() {
        eligible(); writable();
        var op = operation(); first(op); task.setVersion(4);
        when(mapper.toShowDto(task)).thenReturn(new TaskShowDTO());
        var result = service.submit(op, user);
        assertEquals(CONFLICT, result.status()); assertEquals("VERSION_CONFLICT", result.code());
        verify(mutations, never()).applyPatch(any(), any(), any());
        verify(repository).finishOperation(eq(52L), eq(34L), eq(op.operationId()), contains("CONFLICT"));
    }

    @Test void deletedTaskIsRejectedAndNoMatchingByLabelIsAttempted() {
        eligible();
        var op = operation(); first(op);
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
        when(access.canEdit(10L, user)).thenReturn(true);
        when(tasks.findForUpdate(7L, 52L)).thenReturn(Optional.empty());
        assertEquals("TARGET_NOT_FOUND", service.submit(op, user).code());
        verify(mutations, never()).applyPatch(any(), any(), any());
    }

    @Test void receiptLookupRemainsAvailableWhenDisabledAndRedactsRevokedTarget() throws Exception {
        UUID id = UUID.randomUUID();
        TaskShowDTO dto = new TaskShowDTO(); dto.setValue("private");
        String stored = json.writeValueAsString(new MobileOfflineResult(id, APPLIED, "APPLIED", dto, Instant.now()));
        when(repository.receipts(52L, 34L, List.of(id))).thenReturn(List.of(new MobileOfflineRepository.Receipt(id, 10L, "hash", stored)));
        var receipts = service.receipts(List.of(id), user);
        assertNull(receipts.results().get(0).task()); assertEquals(APPLIED, receipts.results().get(0).status());
        verify(access, never()).authorizationExpiry(any(), any());
    }

    @Test void receiptLookupIsBoundedAndAlwaysScopedToCurrentOwner() {
        List<UUID> ids = java.util.stream.IntStream.range(0, 100).mapToObj(i -> UUID.randomUUID()).toList();
        when(repository.receipts(52L, 34L, ids)).thenReturn(List.of());
        assertEquals(ids, service.receipts(ids, user).missingOperationIds());
        List<UUID> over = new ArrayList<>(ids); over.add(UUID.randomUUID());
        assertThrows(CustomException.class, () -> service.receipts(over, user));
        verify(repository).receipts(52L, 34L, ids);
        verify(repository, never()).receipt(anyLong(), anyLong(), any());
    }

    @Test void batchChecksVisibilityOnceAndRequiresTheCurrentTaskWorkOrder() throws Exception {
        UUID visible = UUID.randomUUID();
        UUID moved = UUID.randomUUID();
        UUID missing = UUID.randomUUID();
        TaskShowDTO first = new TaskShowDTO(); first.setId(7L);
        TaskShowDTO second = new TaskShowDTO(); second.setId(8L);
        var requested = List.of(visible, missing, moved);
        when(repository.receipts(52L, 34L, requested)).thenReturn(List.of(
                new MobileOfflineRepository.Receipt(moved, 10L, "hash", json.writeValueAsString(
                        new MobileOfflineResult(moved, APPLIED, "APPLIED", second, Instant.now()))),
                new MobileOfflineRepository.Receipt(visible, 10L, "hash", json.writeValueAsString(
                        new MobileOfflineResult(visible, APPLIED, "APPLIED", first, Instant.now())))));
        when(access.canView(10L, user)).thenReturn(true);
        var present = mock(TaskRepository.ReceiptTarget.class);
        var otherWorkOrder = mock(TaskRepository.ReceiptTarget.class);
        when(present.getTaskId()).thenReturn(7L);
        when(present.getWorkOrderId()).thenReturn(10L);
        when(otherWorkOrder.getTaskId()).thenReturn(8L);
        when(otherWorkOrder.getWorkOrderId()).thenReturn(11L);
        when(tasks.findReceiptTargets(Set.of(7L, 8L), 52L)).thenReturn(List.of(present, otherWorkOrder));

        var results = service.receipts(List.of(visible, missing, moved, visible), user);

        assertEquals(List.of(missing), results.missingOperationIds());
        assertEquals(List.of(visible, moved), results.results().stream().map(MobileOfflineResult::operationId).toList());
        assertEquals(7L, results.results().get(0).task().getId());
        assertNull(results.results().get(1).task());
        verify(access).canView(10L, user);
        verify(tasks).findReceiptTargets(Set.of(7L, 8L), 52L);
    }

    @Test void preparationsQuotaAllowsRefreshAndFailedSnapshotDoesNotReserve() {
        eligible();
        UUID device = UUID.randomUUID();
        when(repository.preparedIds(52L, 34L, device)).thenReturn(LongStream.rangeClosed(1, 25).boxed().toList());
        assertEquals("PREPARED_LIMIT_EXCEEDED", assertThrows(CustomException.class,
                () -> service.prepare(26, device, user)).getMessage());
        when(snapshots.build(10L, user)).thenThrow(new CustomException("SNAPSHOT_LIMIT_EXCEEDED", org.springframework.http.HttpStatus.PAYLOAD_TOO_LARGE));
        assertThrows(CustomException.class, () -> service.prepare(10, device, user));
        verify(repository, never()).prepare(anyLong(), anyLong(), any(), anyLong(), any());
    }

    @Test void removePreparationIsOwnerScopedAndAllowedAfterEligibilityWithdrawal() {
        UUID device = UUID.randomUUID();
        service.removePreparation(10, device, user);
        verify(repository).removePreparation(52, 34, device, 10);
        verifyNoInteractions(access, snapshots, tasks);
    }

    @Test void anotherAccountCannotSubmitTheOriginalImmutableOperation() {
        var op = operation();
        user.setId(35L);
        assertEquals("OFFLINE_CONTEXT_MISMATCH", assertThrows(CustomException.class, () -> service.submit(op, user)).getMessage());
        verifyNoInteractions(repository, access, mutations);
    }

    @Test void ownValueAndNotesChainUsesOnlyPredecessorVersionAndDetectsInterveningWebEdit() {
        eligible(); writable(); ledger(); taskMutation();
        var first = operation();
        var applied = service.submit(first, user);
        assertEquals(3L, applied.chainBaseVersion()); assertEquals(4, applied.task().getVersion());
        var next = notesOperation(first.operationId());
        var saved = service.submit(next, user);
        assertEquals(APPLIED, saved.status()); assertEquals(3L, saved.chainBaseVersion());
        assertEquals("B", saved.task().getValue()); assertEquals("notes B", saved.task().getNotes());
        task.setVersion(6); // A concurrent connected edit after our second receipt.
        var third = new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, 7L,
                first.type(), 3L, "C", Instant.now(), null, null, next.operationId());
        assertEquals(CONFLICT, service.submit(third, user).status());
        verify(mutations, times(2)).applyPatch(any(), any(), any());
    }

    @Test void unrelatedRootsTargetsAndLegacyReceiptsCannotAuthorizeAChain() throws Exception {
        eligible(); writable(); ledger();
        UUID predecessorId = UUID.randomUUID();
        var dto = new TaskShowDTO(); dto.setId(7L); dto.setVersion(4);
        var invalid = List.of(
                new MobileOfflineResult(predecessorId, APPLIED, "APPLIED", dto, Instant.now()),
                new MobileOfflineResult(predecessorId, APPLIED, "APPLIED", dto, Instant.now(), 2L, null, null),
                new MobileOfflineResult(predecessorId, CONFLICT, "VERSION_CONFLICT", dto, Instant.now(), 3L, null, null));
        for (var result : invalid) {
            when(repository.receipt(52L, 34L, predecessorId)).thenReturn(Optional.of(new MobileOfflineRepository.Receipt(predecessorId, 10L, "hash", json.writeValueAsString(result))));
            assertEquals("INVALID_PREDECESSOR", service.submit(notesOperation(predecessorId), user).code());
        }
        dto.setId(8L);
        var otherTask = new MobileOfflineResult(predecessorId, APPLIED, "APPLIED", dto, Instant.now(), 3L, null, null);
        when(repository.receipt(52L, 34L, predecessorId)).thenReturn(Optional.of(new MobileOfflineRepository.Receipt(predecessorId, 10L, "hash", json.writeValueAsString(otherTask))));
        assertEquals("INVALID_PREDECESSOR", service.submit(notesOperation(predecessorId), user).code());
        when(repository.receipt(52L, 34L, predecessorId)).thenReturn(Optional.empty());
        assertEquals("INVALID_PREDECESSOR", service.submit(notesOperation(predecessorId), user).code());
        verify(mutations, never()).applyPatch(any(), any(), any());
    }

    @Test void oldOperationKeepsItsExactShaAndCanReadAnOldReceipt() throws Exception {
        eligible(); when(access.canView(10L, user)).thenReturn(true);
        json.disable(com.fasterxml.jackson.databind.SerializationFeature.WRITE_DATES_AS_TIMESTAMPS);
        var old = new MobileOfflineOperation(UUID.fromString("00000000-0000-0000-0000-000000000001"), 52L, 34L, 10L, 7L,
                MobileOfflineOperation.Type.SET_TASK_VALUE, 3L, "B", Instant.parse("2026-11-03T12:00:00Z"));
        String legacy = "{\"operationId\":\"00000000-0000-0000-0000-000000000001\",\"status\":\"APPLIED\",\"code\":\"APPLIED\",\"task\":null,\"receivedAt\":\"2026-11-03T12:00:01Z\"}";
        String sha = "68b9ed9055d48ed6425801da74ee92f140b2f9f0c8e2e45f9b0c8efef96530dc";
        when(repository.receipt(52L, 34L, old.operationId())).thenReturn(Optional.of(new MobileOfflineRepository.Receipt(old.operationId(), 10L, sha, legacy)));
        assertEquals(APPLIED, service.submit(old, user).status());
        verify(repository).reserveOperation(eq(52L), eq(34L), eq(old.operationId()), eq(10L), eq(sha), any());
        verify(mutations, never()).applyPatch(any(), any(), any());
    }

    @Test void anOperationCannotDependOnItsOwnUnfinishedReceipt() {
        eligible(); writable(); ledger();
        UUID id = UUID.randomUUID();
        var self = new MobileOfflineOperation(id, 52L, 34L, 10L, 7L,
                MobileOfflineOperation.Type.SET_TASK_NOTES, 3L, null, Instant.now(), "notes", null, id);
        assertEquals("INVALID_PREDECESSOR", service.submit(self, user).code());
        verify(mutations, never()).applyPatch(any(), any(), any());
    }

    @Test void invalidNumbersAndOverlongNotesAreDurableRejectionsBeforeMutation() {
        eligible(); writable(); var records = ledger();
        task.getTaskBase().setTaskType(TaskType.NUMBER);
        var invalidNumber = operation();
        assertEquals("INVALID_NUMBER", service.submit(invalidNumber, user).code());
        var invalidNotes = new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, 7L,
                MobileOfflineOperation.Type.SET_TASK_NOTES, 3L, null, Instant.now(), "x".repeat(256), null, null);
        assertEquals("NOTES_TOO_LONG", service.submit(invalidNotes, user).code());
        assertTrue(records.values().stream().allMatch(receipt -> receipt.resultJson().contains("REJECTED")));
        verify(mutations, never()).applyPatch(any(), any(), any());
    }

    @Test void commentCreationNeedsViewNotTaskEditAndReplayHasNoSideEffectsOrContent() throws Exception {
        eligible(); var records = ledger();
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
        when(commentRepository.existsByIdAndCompany_IdAndWorkOrder_Id(99L, 52L, 10L)).thenReturn(true);
        var op = commentOperation("<b>new comment</b>");
        Comment created = new Comment(); created.setId(99L);
        when(comments.createOffline(argThat(request -> request.getContent().equals("new comment") && request.getFiles().isEmpty()), eq(user), eq(op.operationId())))
                .thenReturn(org.springframework.data.util.Pair.of(created, new com.grash.dto.comment.CommentShowDTO()));
        var result = service.submit(op, user);
        assertEquals(99L, result.commentId()); assertEquals(MobileOfflineResult.Visibility.VISIBLE, result.visibility());
        assertNull(result.task());
        assertEquals(result, service.submit(op, user));
        assertFalse(records.get(op.operationId()).resultJson().contains("new comment"));
        verify(comments, times(1)).createOffline(any(), eq(user), eq(op.operationId()));
        verify(access, never()).canEdit(anyLong(), any()); verifyNoInteractions(tasks, mutations);
    }

    @Test void commentWhitespaceAfterSanitizationIsRejectedDurablyButLongTextHasNoArbitraryLimit() {
        eligible(); var records = ledger();
        when(access.existsInCompany(10L, user)).thenReturn(true); when(access.canView(10L, user)).thenReturn(true);
        var empty = commentOperation("<p> </p>");
        assertEquals("INVALID_COMMENT_CONTENT", service.submit(empty, user).code());
        assertTrue(records.get(empty.operationId()).resultJson().contains("REJECTED"));
        verifyNoInteractions(comments);
        var longComment = commentOperation("x".repeat(20_000));
        Comment created = new Comment(); created.setId(99L);
        when(comments.createOffline(any(), eq(user), eq(longComment.operationId())))
                .thenReturn(org.springframework.data.util.Pair.of(created, new com.grash.dto.comment.CommentShowDTO()));
        assertEquals(APPLIED, service.submit(longComment, user).status());
    }

    @Test void commentOperationCannotCrossCompanyOrUserBeforeAnyReservation() {
        var op = commentOperation("private comment");
        user.setId(35L);
        assertEquals("OFFLINE_CONTEXT_MISMATCH", assertThrows(CustomException.class,
                () -> service.submit(op, user)).getMessage());
        user.setId(34L);
        Company anotherCompany = new Company(); anotherCompany.setId(53L); user.setCompany(anotherCompany);
        assertEquals("OFFLINE_CONTEXT_MISMATCH", assertThrows(CustomException.class,
                () -> service.submit(op, user)).getMessage());
        verifyNoInteractions(repository, comments, commentRepository, access);
    }

    @Test void commentWithoutCurrentViewAccessRecordsRejectionWithoutCreation() {
        eligible(); var records = ledger();
        when(access.existsInCompany(10L, user)).thenReturn(true);
        var op = commentOperation("no longer accessible");
        var result = service.submit(op, user);
        assertEquals(REJECTED, result.status()); assertEquals("ACCESS_REVOKED", result.code());
        assertTrue(records.get(op.operationId()).resultJson().contains("REJECTED"));
        verifyNoInteractions(comments, commentRepository);
    }

    @Test void commentReceiptAlwaysKeepsIdentityAndReportsCurrentVisibilityWithoutHistoricalContent() throws Exception {
        UUID id = UUID.randomUUID();
        var result = new MobileOfflineResult(id, APPLIED, "APPLIED", null, Instant.now(), null, 99L, MobileOfflineResult.Visibility.VISIBLE);
        when(repository.receipts(52L, 34L, List.of(id))).thenReturn(List.of(new MobileOfflineRepository.Receipt(id, 10L, "hash", json.writeValueAsString(result))));
        var inaccessible = service.receipts(List.of(id), user).results().get(0);
        assertEquals(99L, inaccessible.commentId()); assertEquals(APPLIED, inaccessible.status());
        assertEquals(MobileOfflineResult.Visibility.WORK_ORDER_UNAVAILABLE, inaccessible.visibility());
        when(access.canView(10L, user)).thenReturn(true);
        var deleted = service.receipts(List.of(id), user).results().get(0);
        assertEquals(MobileOfflineResult.Visibility.COMMENT_DELETED, deleted.visibility());
        assertEquals(99L, deleted.commentId());
        verify(access, never()).authorizationExpiry(any(), any());
        verifyNoInteractions(comments);
    }

    @Test void serializedOperationAboveTwoMiBIsRejectedBeforeReservation() {
        eligible();
        var huge = commentOperation("é".repeat(1024 * 1024));
        var error = assertThrows(CustomException.class, () -> service.submit(huge, user));
        assertEquals(413, error.getHttpStatus().value()); assertEquals("OPERATION_LIMIT_EXCEEDED", error.getMessage());
        verifyNoInteractions(repository, comments, tasks);
    }
    @Test void taskPhotosUseTransferIdsWithoutReplayingValueWorkflowsOrTheAttachment() {
        eligible(); writable(); ledger();
        UUID transfer = UUID.randomUUID();
        var photo = new com.grash.model.File(); photo.setId(123L);
        var op = new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, 7L,
                MobileOfflineOperation.Type.ADD_TASK_IMAGES, null, null, Instant.now(), null, null, null,
                List.of(transfer), null, null);
        when(files.resolve(List.of(transfer), MobileOfflineFileUpload.Target.TASK, 10, 7L, user))
                .thenReturn(new MobileOfflineFileService.Resolution(List.of(photo), null));
        when(files.visibility(any(), eq(10L), eq(user))).thenReturn(MobileOfflineResult.Visibility.VISIBLE);
        var applied = service.submit(op, user); var replay = service.submit(op, user);
        assertEquals(List.of(123L), applied.fileIds()); assertEquals(applied, replay);
        verify(files, times(1)).attachTaskImages(task, List.of(photo));
        verify(mutations, never()).applyPatch(any(), any(), any());
        verifyNoInteractions(events);
    }

    @Test void anEmptyImageResolutionIsRejectedBeforeAccessOrWorkOrderMutation() {
        eligible(); var records = ledger();
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
        when(access.canEdit(10L, user)).thenReturn(true);
        UUID transfer = UUID.randomUUID();
        var op = new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.UPDATE_WORK_ORDER_ATTACHMENTS, null, null, Instant.now(), null, null, null,
                null, List.of(), new MobileOfflineOperation.ImageChange(transfer, null));
        when(files.resolve(List.of(), MobileOfflineFileUpload.Target.WORK_ORDER, 10, null, user))
                .thenReturn(new MobileOfflineFileService.Resolution(List.of(), null));
        when(files.resolve(List.of(transfer), MobileOfflineFileUpload.Target.WORK_ORDER, 10, null, user))
                .thenReturn(new MobileOfflineFileService.Resolution(List.of(), null));

        assertEquals("FILE_NOT_FOUND", service.submit(op, user).code());
        assertTrue(records.get(op.operationId()).resultJson().contains("REJECTED"));
        verifyNoInteractions(workOrders, events);
    }

    @Test void aRefusedCommentTransferProducesADurableRefusalWithoutCreatingTheComment() {
        eligible(); var ledger = ledger();
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
        UUID transfer = UUID.randomUUID();
        var op = new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.CREATE_COMMENT, null, null, Instant.now(), null, "Field comment", null,
                List.of(transfer), null, null);
        when(files.resolve(List.of(transfer), MobileOfflineFileUpload.Target.COMMENT, 10, null, user))
                .thenReturn(new MobileOfflineFileService.Resolution(List.of(), "TRANSFER_REJECTED"));
        assertEquals("TRANSFER_REJECTED", service.submit(op, user).code());
        assertTrue(ledger.get(op.operationId()).resultJson().contains("REJECTED"));
        verifyNoInteractions(comments);
    }

    @Test void fileReferencesDoNotMakeAnEmptyCommentValidOrTriggerAttachmentMutation() {
        eligible(); var records = ledger();
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
        var op = new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.CREATE_COMMENT, null, null, Instant.now(), null, "<p> </p>", null,
                List.of(UUID.randomUUID()), null, null);
        assertEquals("INVALID_COMMENT_CONTENT", service.submit(op, user).code());
        assertTrue(records.get(op.operationId()).resultJson().contains("REJECTED"));
        verifyNoInteractions(comments, files);
    }

    MobileOfflineOperation timerStart() {
        Instant begin = Instant.parse("2026-11-05T10:00:00Z");
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.START_TIMER, null, null, begin, null, null, null, null, null, null,
                new MobileOfflineTime(UUID.randomUUID(), begin, null, 100L, 4L, null, 0L, null, null));
    }

    MobileOfflineOperation timerStop(MobileOfflineOperation start) {
        Instant end = start.time().startedAt().plusSeconds(1800);
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.STOP_TIMER, null, null, end, null, null, start.operationId(), null, null, null,
                new MobileOfflineTime(start.time().periodId(), start.time().startedAt(), end,
                        null, null, null, null, null, start));
    }

    Labor timerLabor() {
        Labor labor = new Labor(); labor.setId(100L); labor.setVersion(5); labor.setTimerRunId(UUID.randomUUID());
        return labor;
    }

    void timeAccessible() {
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
    }

    @Test void closedPeriodCompletesBothReceiptsAndLostResponseCannotLaterStartOrAddAgain() {
        eligible(); var records = ledger(); timeAccessible();
        var start = timerStart(); var stop = timerStop(start);
        when(labors.applyOfflineTime(eq(stop), eq(user), isNull(), isNull(), eq(true), any(), isNull()))
                .thenReturn(new LaborService.TimeOutcome(timerLabor(), null, false, 1800, true));
        when(laborRepository.existsByIdAndCompany_IdAndWorkOrder_Id(100L, 52L, 10L)).thenReturn(true);
        var applied = service.submit(stop, user);
        assertEquals(APPLIED, applied.status()); assertEquals("TIMER_PERIOD_RECORDED", applied.code());
        assertEquals(1800, applied.timeResult().durationAdded());
        assertTrue(applied.timeResult().closedWithoutActivation());
        assertEquals("TIMER_START_FINALIZED", applied.startReceipt().code());
        assertTrue(records.values().stream().allMatch(receipt -> receipt.resultJson() != null));
        assertEquals(applied, service.submit(stop, user));
        assertEquals(applied.startReceipt(), service.submit(start, user));
        verify(labors, times(1)).applyOfflineTime(any(), any(), any(), any(), anyBoolean(), any(), any());
        InOrder order = inOrder(repository);
        order.verify(repository).reserveOperation(eq(52L), eq(34L), eq(start.operationId()), eq(10L), anyString(), any());
        order.verify(repository).reserveOperation(eq(52L), eq(34L), eq(stop.operationId()), eq(10L), anyString(), any());
    }

    @Test void refusedFinalizationTerminalizesTheUnknownStartWithoutActivation() {
        eligible(); var records = ledger(); timeAccessible();
        var start = timerStart(); var stop = timerStop(start);
        when(labors.applyOfflineTime(eq(stop), eq(user), isNull(), isNull(), eq(true), any(), isNull()))
                .thenReturn(LaborService.TimeOutcome.conflict("LABOR_VERSION_CONFLICT"));
        var refusal = service.submit(stop, user);
        assertEquals(CONFLICT, refusal.status()); assertEquals(CONFLICT, refusal.startReceipt().status());
        assertEquals("TIMER_START_CLOSED", service.submit(start, user).code());
        assertTrue(records.values().stream().allMatch(receipt -> receipt.resultJson() != null));
        verify(labors, times(1)).applyOfflineTime(any(), any(), any(), any(), anyBoolean(), any(), any());
    }

    @Test void acceptedStartIsProvidedToItsStopAndImmutableStartCannotBeRewritten() {
        eligible(); ledger(); timeAccessible();
        var start = timerStart(); var stop = timerStop(start); var labor = timerLabor();
        when(labors.applyOfflineTime(eq(start), eq(user), isNull(), isNull(), eq(false), any(), isNull()))
                .thenReturn(new LaborService.TimeOutcome(labor, null, false, 0, false));
        var running = service.submit(start, user);
        when(labors.applyOfflineTime(eq(stop), eq(user), isNull(), eq(running), eq(false), any(), isNull()))
                .thenReturn(new LaborService.TimeOutcome(labor, null, false, 1800, false));
        var stopped = service.submit(stop, user);
        assertEquals(running, stopped.startReceipt()); assertEquals("TIMER_STOPPED", stopped.code());
        var changed = new MobileOfflineOperation(start.operationId(), 52L, 34L, 10L, null,
                start.type(), null, null, start.occurredAt(), null, null, null, null, null, null,
                new MobileOfflineTime(start.time().periodId(), start.time().startedAt(), null, 100L, 5L, null, 0L, null, null));
        assertEquals("OPERATION_ID_REUSED", assertThrows(CustomException.class,
                () -> service.submit(timerStop(changed), user)).getMessage());
        verify(labors, times(2)).applyOfflineTime(any(), any(), any(), any(), anyBoolean(), any(), any());
    }

    @Test void acceptedTimeReceiptRemainsTerminalAfterDeletionAndRevocation() throws Exception {
        var start = timerStart(); var labor = timerLabor();
        var result = new MobileOfflineResult(start.operationId(), APPLIED, "TIMER_STARTED", null, Instant.now(),
                null, null, MobileOfflineResult.Visibility.VISIBLE, null, null, null, null,
                new MobileOfflineTimeResult(start.time().periodId(), 100L, 5L, labor.getTimerRunId(), start.time().startedAt(), null, 0, false), null);
        when(repository.receipts(52L, 34L, List.of(start.operationId()))).thenReturn(List.of(
                new MobileOfflineRepository.Receipt(start.operationId(), 10L, "hash", json.writeValueAsString(result))));
        when(access.canView(10L, user)).thenReturn(true);
        var deleted = service.receipts(List.of(start.operationId()), user).results().get(0);
        assertEquals(APPLIED, deleted.status()); assertEquals(MobileOfflineResult.Visibility.LABOR_DELETED, deleted.visibility());
        when(access.canView(10L, user)).thenReturn(false);
        var hidden = service.receipts(List.of(start.operationId()), user).results().get(0);
        assertEquals(APPLIED, hidden.status()); assertNull(hidden.timeResult());
        assertEquals(MobileOfflineResult.Visibility.WORK_ORDER_UNAVAILABLE, hidden.visibility());
        verify(access, never()).authorizationExpiry(any(), any());
        verifyNoInteractions(labors);
    }

    private MobileOfflineOperation statusOperation(com.grash.model.enums.Status status, long revision, UUID predecessor,
                                                    List<UUID> dependencies, List<com.grash.dto.WorkOrderTimerRun> runs) {
        return new MobileOfflineOperation(UUID.randomUUID(), 52L, 34L, 10L, null,
                MobileOfflineOperation.Type.CHANGE_WORK_ORDER_STATUS, null, null, Instant.now().minusSeconds(60),
                null, null, predecessor, null, null, null, null,
                new MobileOfflineStatusChange(status, revision, "Done on site", null, runs, dependencies));
    }

    private void statusAccess() {
        eligible();
        when(access.existsInCompany(10L, user)).thenReturn(true);
        when(access.canView(10L, user)).thenReturn(true);
    }

    @Test void statusReceiptKeepsFieldTimeAndReplayDoesNotRepeatMutation() {
        statusAccess(); ledger();
        var op = statusOperation(com.grash.model.enums.Status.COMPLETE, 3, null, List.of(), List.of());
        WorkOrder saved = task.getWorkOrder(); saved.setStatus(com.grash.model.enums.Status.COMPLETE);
        saved.setTimerStatusRevision(4); saved.setCompletedOn(new Date());
        when(workOrders.applyOfflineStatus(eq(10L), eq(op.statusChange()), eq(3L), eq(List.of()), eq(user), eq("android"), eq(op.operationId())))
                .thenReturn(new WorkOrderService.OfflineStatusOutcome(saved, List.of(), null, false));
        var accepted = service.submit(op, user, "android");
        assertEquals(APPLIED, accepted.status());
        assertEquals(op.occurredAt(), accepted.statusResult().occurredAt());
        assertEquals(saved.getCompletedOn().toInstant(), accepted.statusResult().completedOn());
        assertEquals(accepted, service.submit(op, user, "android"));
        verify(workOrders, times(1)).applyOfflineStatus(anyLong(), any(), anyLong(), anyList(), any(), any(), any());
    }

    @Test void everyStopDependencyMustBeAppliedBeforePauseOpenOrCompletion() throws Exception {
        statusAccess(); var saved = ledger();
        for (var target : List.of(com.grash.model.enums.Status.OPEN, com.grash.model.enums.Status.ON_HOLD, com.grash.model.enums.Status.COMPLETE)) {
            UUID stop = UUID.randomUUID();
            var op = statusOperation(target, 3, null, List.of(stop), List.of());
            assertEquals("STATUS_DEPENDENCY_NOT_APPLIED", service.submit(op, user).code());
            UUID refusedId = UUID.randomUUID();
            var refused = new MobileOfflineResult(refusedId, CONFLICT, "TIMER_RUN_CHANGED", null, Instant.now());
            saved.put(refusedId, new MobileOfflineRepository.Receipt(refusedId, 10L, "test", json.writeValueAsString(refused)));
            assertEquals("STATUS_DEPENDENCY_NOT_APPLIED", service.submit(statusOperation(target, 3, null, List.of(refusedId), List.of()), user).code());
        }
        verifyNoInteractions(workOrders);
    }

    @Test void statusUsesOwnStopAndPredecessorReceiptsWithoutTrustingClientVersions() throws Exception {
        statusAccess(); var saved = ledger();
        UUID previousId = UUID.randomUUID(); UUID stopId = UUID.randomUUID(); UUID runId = UUID.randomUUID();
        var run = new com.grash.dto.WorkOrderTimerRun(100L, runId);
        var previous = new MobileOfflineResult(previousId, APPLIED, "STATUS_CHANGED", null, Instant.now(),
                null, null, MobileOfflineResult.Visibility.VISIBLE, null, null, null, null, null, null,
                new MobileOfflineStatusResult(com.grash.model.enums.Status.IN_PROGRESS, 9, 3, Instant.now(), null, List.of()));
        saved.put(previousId, new MobileOfflineRepository.Receipt(previousId, 10L, "test", json.writeValueAsString(previous)));
        var stop = new MobileOfflineResult(stopId, APPLIED, "TIMER_STOPPED", null, Instant.now(), null, null,
                MobileOfflineResult.Visibility.VISIBLE, null, null, null, null,
                new MobileOfflineTimeResult(UUID.randomUUID(), 100L, 5L, runId, Instant.now().minusSeconds(1800), Instant.now(), 1800, false), null);
        saved.put(stopId, new MobileOfflineRepository.Receipt(stopId, 10L, "test", json.writeValueAsString(stop)));
        var op = statusOperation(com.grash.model.enums.Status.ON_HOLD, 3, previousId, List.of(stopId), List.of(run));
        WorkOrder wo = task.getWorkOrder(); wo.setStatus(com.grash.model.enums.Status.ON_HOLD); wo.setTimerStatusRevision(10);
        when(workOrders.applyOfflineStatus(eq(10L), eq(op.statusChange()), eq(9L), eq(List.of()), eq(user), isNull(), eq(op.operationId())))
                .thenReturn(new WorkOrderService.OfflineStatusOutcome(wo, List.of(), null, false));
        assertEquals(APPLIED, service.submit(op, user).status());
        saved.put(stopId, new MobileOfflineRepository.Receipt(stopId, 99L, "test", json.writeValueAsString(stop)));
        assertEquals("STATUS_DEPENDENCY_NOT_APPLIED", service.submit(statusOperation(com.grash.model.enums.Status.OPEN, 3, previousId, List.of(stopId), List.of(run)), user).code());
    }

    @Test void anAcceptedStatusReceiptDoesNotExposeHistoricalDetailsAfterAccessWithdrawal() throws Exception {
        UUID id = UUID.randomUUID();
        var accepted = new MobileOfflineResult(id, APPLIED, "STATUS_CHANGED", null, Instant.now(), null, null,
                MobileOfflineResult.Visibility.VISIBLE, null, null, null, null, null, null,
                new MobileOfflineStatusResult(com.grash.model.enums.Status.COMPLETE, 4, 3, Instant.now(), Instant.now(), List.of()));
        when(repository.receipts(52, 34, List.of(id))).thenReturn(List.of(new MobileOfflineRepository.Receipt(id, 10L, "test", json.writeValueAsString(accepted))));
        var result = service.receipts(List.of(id), user).results().get(0);
        assertEquals(APPLIED, result.status()); assertNull(result.statusResult());
        assertEquals(MobileOfflineResult.Visibility.WORK_ORDER_UNAVAILABLE, result.visibility());
    }

}
