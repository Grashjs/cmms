package com.grash.dto.workOrder;

import com.grash.dto.WorkOrderBasePatchDTO;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.model.enums.AssetStatus;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.ArrayList;
import java.util.List;

@Data
@NoArgsConstructor
@Schema(description = "DTO for patching an existing work order")
public class WorkOrderPatchDTO extends WorkOrderBasePatchDTO {
    @com.fasterxml.jackson.annotation.JsonIgnore
    private boolean imagePresent;
    @com.fasterxml.jackson.annotation.JsonIgnore
    private boolean filesPresent;
    private AttachmentsBase attachmentsBase;

    public record AttachmentsBase(Long imageId, List<Long> fileIds) {}

    @Override
    public void setImage(com.grash.model.File image) {
        super.setImage(image);
        imagePresent = true;
    }

    @Override
    public void setFiles(List<com.grash.model.File> files) {
        super.setFiles(files);
        filesPresent = true;
    }

    @Schema(description = "Whether the work order is archived")
    private boolean archived;
    private List<CustomFieldValuePostDTO> customFields = new ArrayList<>();
    // Not a work order field: applied to the asset by WorkOrderService.update, as on creation
    @Schema(description = "Optional new status of the work order's asset")
    private AssetStatus assetStatus;
}
