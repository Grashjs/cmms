package com.grash.dto.workOrder;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.PlannedPart;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.TemplateTask;
import com.grash.model.WorkOrder;
import com.grash.model.enums.AssetStatus;
import com.grash.model.enums.TaskType;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;

import java.util.ArrayList;
import java.util.List;

@Data
public class WorkOrderPostDTO extends WorkOrder {
    public record TemplateCreationTask(
            @NotBlank @Size(max = 255) String label,
            @NotNull TaskType taskType,
            @NotNull @Size(max = 50) List<@NotBlank @Size(max = 255) String> options,
            @Positive Long userId,
            @Positive Long assetId
    ) {
        public TemplateTask definition() {
            return new TemplateTask(label, taskType, options);
        }
    }

    @Positive
    private Long templateId;

    @Size(max = 200)
    private List<@NotNull @Valid TemplateCreationTask> templateTasks = new ArrayList<>();

    @Size(max = 200)
    private List<@NotNull @Valid PlannedPart> plannedParts = new ArrayList<>();


    @Schema(description = "The status of the asset associated with this work order")
    private AssetStatus assetStatus;

    private List<CustomFieldValuePostDTO> customFields = new ArrayList<>();
}
