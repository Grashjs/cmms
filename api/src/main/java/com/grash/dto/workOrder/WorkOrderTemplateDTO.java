package com.grash.dto.workOrder;

import com.grash.model.enums.Priority;
import com.grash.model.enums.TaskType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;

import java.util.List;

public record WorkOrderTemplateDTO(
        @NotBlank @Size(max = 80) String name,
        @NotBlank @Size(max = 255) String title,
        @Size(max = 10000) String description,
        @NotNull Priority priority,
        @NotNull @Size(max = 200) List<@NotNull @Valid TemplateTask> tasks,
        @NotNull @Size(max = 200) List<@NotNull @Valid PlannedPart> parts
) {
    public record TemplateTask(
            @NotBlank @Size(max = 255) String label,
            @NotNull TaskType taskType,
            @NotNull @Size(max = 50) List<@NotBlank @Size(max = 255) String> options
    ) {}

    public record PlannedPart(@NotNull @Positive Long partId, @Positive double quantity) {}

    public record PartView(Long partId, String partName, double quantity) {}

    public record TemplateView(Long id, String name, String title, String description, Priority priority,
                               List<TemplateTask> tasks, List<PartView> parts) {}

    public record TemplateList(boolean required, List<TemplateView> templates) {}

    public record Requirement(@NotNull Boolean required) {}
}
