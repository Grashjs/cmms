package com.grash.dto.offline;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.model.enums.Priority;
import com.grash.model.enums.TaskType;

import java.time.Instant;
import java.util.List;

public record MobileOfflineWorkOrderCreation(String title, String description, Priority priority, Instant dueDate,
                                              Instant estimatedStartDate, Double estimatedDuration, boolean requiredSignature,
                                              Long assetId, Long locationId, List<CustomFieldValuePostDTO> customFields,
                                              @JsonInclude(JsonInclude.Include.NON_NULL) List<SimpleTask> tasks,
                                              @JsonInclude(JsonInclude.Include.NON_NULL) Completion completion) {
    public record SimpleTask(String label, TaskType taskType, List<String> options) {}
    public record Reference(long id, String name) {}
    public record Completion(Reference primaryUser, List<Reference> assignedTo, Reference team,
                             Reference category, Reference image, List<Reference> files) {}

    public MobileOfflineWorkOrderCreation(String title, String description, Priority priority, Instant dueDate,
                                          Instant estimatedStartDate, Double estimatedDuration, boolean requiredSignature,
                                          Long assetId, Long locationId, List<CustomFieldValuePostDTO> customFields,
                                          List<SimpleTask> tasks) {
        this(title, description, priority, dueDate, estimatedStartDate, estimatedDuration, requiredSignature,
                assetId, locationId, customFields, tasks, null);
    }

    public MobileOfflineWorkOrderCreation(String title, String description, Priority priority, Instant dueDate,
                                          Instant estimatedStartDate, Double estimatedDuration, boolean requiredSignature,
                                          Long assetId, Long locationId, List<CustomFieldValuePostDTO> customFields) {
        this(title, description, priority, dueDate, estimatedStartDate, estimatedDuration, requiredSignature,
                assetId, locationId, customFields, null);
    }
}
