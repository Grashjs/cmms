package com.grash.dto.imports;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;

@Data
@NoArgsConstructor
@Builder
@AllArgsConstructor
@Schema(description = "DTO for importing locations from external data sources")
public class LocationImportDTO implements SpreadsheetImportRow {

    private Integer spreadsheetRow;
    private List<CustomFieldValuePostDTO> customFields;

    @Schema(description = "Unique identifier")
    private Long id;
    
    @Schema(description = "Name")
    private String name;

    @Schema(description = "Address")
    private String address;

    @Schema(description = "Longitude coordinate")
    private Double longitude;

    @Schema(description = "Latitude coordinate")
    private Double latitude;

    @Schema(description = "Parent location name")
    private String parentLocationName;
    
    @Schema(description = "List of worker emails")
    @Builder.Default
    private Collection<String> workersEmails = new ArrayList<>();
    
    @Schema(description = "List of team names")
    @Builder.Default
    private Collection<String> teamsNames = new ArrayList<>();
    
    @Schema(description = "List of customer names")
    @Builder.Default
    private Collection<String> customersNames = new ArrayList<>();
    
    @Schema(description = "List of vendor names")
    @Builder.Default
    private Collection<String> vendorsNames = new ArrayList<>();
}
