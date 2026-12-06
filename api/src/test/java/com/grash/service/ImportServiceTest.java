package com.grash.service;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.dto.imports.*;
import com.grash.exception.ImportValidationException;
import com.grash.model.Asset;
import com.grash.model.Company;
import com.grash.model.CompanySettings;
import com.grash.model.CustomField;
import com.grash.model.CustomFieldValue;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.CustomFieldType;
import com.grash.model.enums.ImportEntity;
import com.grash.model.enums.Language;
import com.grash.repository.CustomFieldRepository;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class ImportServiceTest {
    private final AssetService assets = mock(AssetService.class);
    private final LocationService locations = mock(LocationService.class);
    private final PartService parts = mock(PartService.class);
    private final MeterService meters = mock(MeterService.class);
    private final WorkOrderService workOrders = mock(WorkOrderService.class);
    private final PreventiveMaintenanceService pm = mock(PreventiveMaintenanceService.class);
    private final CustomFieldRepository fields = mock(CustomFieldRepository.class);
    private final Company company = new Company();
    private final CompanySettings settings = new CompanySettings();
    private final ImportService service = new ImportService(assets, locations, parts, meters, workOrders, pm,
            new CustomFieldImportService(fields));

    @BeforeEach
    void setUp() {
        company.setId(8L);
        company.setCompanySettings(settings);
    }

    @ParameterizedTest
    @EnumSource(ImportEntity.class)
    void rejectsBatchBeforeMappingOrSavingWhenLastRowHasInvalidCustomValue(ImportEntity entity) {
        CustomFieldEntityType fieldType = entity == ImportEntity.PREVENTIVE_MAINTENANCE
                ? CustomFieldEntityType.WORK_ORDER : CustomFieldEntityType.valueOf(entity.name());
        when(fields.findByCompanySettingsAndEntityType(settings, fieldType))
                .thenReturn(List.of(field(1L, "Weight", CustomFieldType.NUMBER, true)));
        var good = List.of(cell(1L, "12.5"));
        var invalid = List.of(cell(1L, "heavy"));

        IllegalArgumentException failure = assertThrows(IllegalArgumentException.class, () -> {
            switch (entity) {
                case ASSET -> service.importAssets(List.of(AssetImportDTO.builder().customFields(good).build(),
                        AssetImportDTO.builder().spreadsheetRow(8).customFields(invalid).build()), company);
                case LOCATION -> service.importLocations(List.of(LocationImportDTO.builder().customFields(good).build(),
                        LocationImportDTO.builder().spreadsheetRow(8).customFields(invalid).build()), company);
                case PART -> service.importParts(List.of(PartImportDTO.builder().customFields(good).build(),
                        PartImportDTO.builder().spreadsheetRow(8).customFields(invalid).build()), company);
                case METER -> service.importMeters(List.of(MeterImportDTO.builder().customFields(good).build(),
                        MeterImportDTO.builder().spreadsheetRow(8).customFields(invalid).build()), company);
                case WORK_ORDER -> service.importWorkOrders(List.of(WorkOrderImportDTO.builder().customFields(good).build(),
                        WorkOrderImportDTO.builder().spreadsheetRow(8).customFields(invalid).build()), company);
                case PREVENTIVE_MAINTENANCE -> service.importPreventiveMaintenances(List.of(
                        PreventiveMaintenanceImportDTO.builder().customFields(good).build(),
                        PreventiveMaintenanceImportDTO.builder().spreadsheetRow(8).customFields(invalid).build()), company);
            }
        });

        assertEquals("Row 8, column \"Weight\": expected a number", failure.getMessage());
        verifyNoInteractions(assets, locations, parts, meters, workOrders, pm);
    }

    @Test
    void mergesValuesByIdWhileKeepingBlankAndUnmappedFields() {
        var change = field(1L, "Code", CustomFieldType.SHORT_TEXT, true);
        var keepBlank = field(2L, "Group", CustomFieldType.SHORT_TEXT, true);
        var keepUnmapped = field(3L, "Notes", CustomFieldType.LONG_TEXT, false);
        var add = field(4L, "Warranty", CustomFieldType.DATE, false);
        when(fields.findByCompanySettingsAndEntityType(settings, CustomFieldEntityType.ASSET))
                .thenReturn(List.of(change, keepBlank, keepUnmapped, add));
        Asset existing = new Asset();
        existing.setId(9L);
        existing.setName("Pump");
        existing.setCustomFieldValues(new ArrayList<>(List.of(stored(existing, change, "old"),
                stored(existing, keepBlank, "group A"), stored(existing, keepUnmapped, "keep me"))));
        when(assets.findByIdsAndCompany(List.of(9L), 8L)).thenReturn(List.of(existing));

        var row = AssetImportDTO.builder().id(9L).name("Pump")
                .customFields(List.of(cell(1L, "0012"), cell(2L, " "), cell(4L, "2026-03-04"))).build();
        var result = service.importAssets(List.of(row), company);

        assertEquals(1, result.getUpdated());
        assertEquals(List.of("0012", "group A", "keep me", "2026-03-04"),
                existing.getCustomFieldValues().stream().map(CustomFieldValue::getValue).toList());
        assertSame(existing, existing.getCustomFieldValues().get(3).getAsset());
        verify(assets).saveAll(List.of(existing));
    }

    @Test
    void rejectsUnavailableFieldIdsEvenWhenTheCellIsBlank() {
        var row = MeterImportDTO.builder().customFields(List.of(cell(68L, ""))).build();
        assertTrue(assertThrows(IllegalArgumentException.class, () -> service.importMeters(List.of(row), company))
                .getMessage().contains("field is not available"));
        verifyNoInteractions(meters);
    }

    @Test
    void unmatchedRecordIdStillRequiresAValueForNewRecords() {
        when(fields.findByCompanySettingsAndEntityType(settings, CustomFieldEntityType.ASSET))
                .thenReturn(List.of(field(1L, "Code", CustomFieldType.SHORT_TEXT, true)));
        var row = AssetImportDTO.builder().id(71L).name("Pump").build();
        assertEquals("Row 2, column \"Code\": a value is required for new records",
                assertThrows(IllegalArgumentException.class, () -> service.importAssets(List.of(row), company)).getMessage());
    }

    @Test
    void reportsAllDuplicateBarcodeRowsBeforeImportingAnyParts() {
        var rows = List.of(
                PartImportDTO.builder().spreadsheetRow(2).barcode("pump").build(),
                PartImportDTO.builder().spreadsheetRow(5).barcode("motor").build(),
                PartImportDTO.builder().spreadsheetRow(12).barcode("pump").build(),
                PartImportDTO.builder().spreadsheetRow(18).barcode("motor").build());

        var failure = assertThrows(ImportValidationException.class, () -> service.importParts(rows, company));

        assertEquals(List.of(2, 5, 12, 18), failure.getIssues().stream().map(ImportIssue::row).toList());
        assertEquals(12, failure.getIssues().get(0).params().get("relatedRow"));
        assertTrue(failure.getIssues().stream().allMatch(issue -> "barcode".equals(issue.field())));
        verifyNoInteractions(parts);
    }

    @Test
    void reportsCustomFieldIssuesTogetherWithOriginalSpreadsheetRows() {
        when(fields.findByCompanySettingsAndEntityType(settings, CustomFieldEntityType.ASSET))
                .thenReturn(List.of(field(1L, "Weight", CustomFieldType.NUMBER, true)));
        var rows = List.of(
                AssetImportDTO.builder().spreadsheetRow(4).customFields(List.of(cell(1L, "heavy"))).build(),
                AssetImportDTO.builder().spreadsheetRow(15).build());

        var failure = assertThrows(ImportValidationException.class, () -> service.importAssets(rows, company));

        assertEquals(List.of(4, 15), failure.getIssues().stream().map(ImportIssue::row).toList());
        assertTrue(failure.getIssues().stream().allMatch(issue -> "customField_1".equals(issue.field())));
        assertEquals("a value is required for new records", failure.getIssues().get(1).message());
        verifyNoInteractions(assets);
    }

    @Test
    void templateEscapesCustomFieldLabelsAndKeepsExampleRowsAligned() throws IOException {
        when(fields.findByCompanySettingsAndEntityType(settings, CustomFieldEntityType.ASSET))
                .thenReturn(List.of(field(2L, "Model, \"type\"", CustomFieldType.SHORT_TEXT, false)));
        byte[] template = service.getTemplate(Language.FR, ImportEntity.ASSET, company);
        String csv = new String(template, StandardCharsets.UTF_8);
        assertTrue(csv.startsWith("\uFEFF"));
        try (CSVParser parser = CSVParser.parse(csv.substring(1), CSVFormat.DEFAULT)) {
            var records = parser.getRecords();
            assertEquals("ID", records.get(0).get(0));
            assertEquals("Archivé", records.get(0).get(4));
            int column = records.get(0).size() - 1;
            assertEquals("Custom field #2: Model, \"type\"", records.get(0).get(column));
            assertTrue(records.size() > 1);
            for (var record : records.subList(1, records.size())) {
                assertEquals("", record.get(column));
            }
        }
    }

    private CustomField field(long id, String label, CustomFieldType type, boolean required) {
        CustomField field = new CustomField();
        field.setId(id);
        field.setLabel(label);
        field.setFieldType(type);
        field.setRequired(required);
        return field;
    }

    private CustomFieldValuePostDTO cell(long id, String text) {
        CustomFieldValuePostDTO cell = new CustomFieldValuePostDTO();
        cell.setId(id);
        cell.setValue(text);
        return cell;
    }

    private CustomFieldValue stored(Asset asset, CustomField field, String text) {
        CustomFieldValue value = new CustomFieldValue();
        value.setAsset(asset);
        value.setCustomField(field);
        value.setValue(text);
        return value;
    }
}
