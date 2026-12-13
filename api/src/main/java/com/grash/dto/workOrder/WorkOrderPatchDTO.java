package com.grash.dto.workOrder;

import com.grash.dto.IdDTO;
import com.grash.dto.WorkOrderBasePatchDTO;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.model.User;
import com.grash.model.enums.AssetStatus;										 
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

@Data
@NoArgsConstructor
@Schema(description = "DTO for patching an existing work order")
public class WorkOrderPatchDTO extends WorkOrderBasePatchDTO {

	@Schema(description = "Status to apply to the asset linked to the work order")
	private AssetStatus assetStatus;
	
    @Schema(description = "Whether the work order is archived")
    private boolean archived;
    private List<CustomFieldValuePostDTO> customFields = new ArrayList<>();
}
