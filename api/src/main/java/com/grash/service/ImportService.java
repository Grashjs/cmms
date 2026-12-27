package com.grash.service;

import com.grash.dto.imports.*;
import com.grash.exception.CustomException;
import com.grash.exception.ImportValidationException;
import com.grash.model.*;
import com.grash.model.enums.ImportEntity;
import com.grash.model.enums.Language;
import org.apache.commons.csv.CSVFormat;
import org.apache.commons.csv.CSVParser;
import org.apache.commons.csv.CSVPrinter;
import org.apache.commons.csv.CSVRecord;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;
import org.springframework.util.StreamUtils;
import lombok.RequiredArgsConstructor;

import jakarta.transaction.Transactional;

import java.io.IOException;
import java.io.InputStream;
import java.io.StringWriter;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.function.Function;

@Service
@RequiredArgsConstructor
public class ImportService {

    private static final byte[] UTF_8_BOM = "\uFEFF".getBytes(StandardCharsets.UTF_8);

    private final AssetService assetService;
    private final LocationService locationService;
    private final PartService partService;
    private final MeterService meterService;
    private final WorkOrderService workOrderService;
    private final PreventiveMaintenanceService preventiveMaintenanceService;
    private final CustomFieldImportService customFieldImportService;

    @Transactional
    public ImportResponse importWorkOrders(List<WorkOrderImportDTO> toImport, Company company) {
        List<Long> idsToCheck = toImport.stream()
                .map(WorkOrderImportDTO::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toList());

        Map<Long, WorkOrder> existingWorkOrders = new java.util.HashMap<>();
        if (!idsToCheck.isEmpty()) {
            workOrderService.findByIdsAndCompanyForUpdate(idsToCheck, company.getId())
                    .forEach(wo -> existingWorkOrders.put(wo.getId(), wo));
        }

        var customFields = customFieldImportService.validate(toImport, company, ImportEntity.WORK_ORDER,
                existingWorkOrders.keySet());
        List<WorkOrder> workOrdersToSave = new java.util.ArrayList<>();
        int created = 0;
        int updated = 0;

        for (int i = 0; i < toImport.size(); i++) {
            WorkOrderImportDTO dto = toImport.get(i);
            Long id = dto.getId();
            WorkOrder workOrder;

            if (id == null) {
                workOrder = new WorkOrder();
                created++;
            } else if (existingWorkOrders.containsKey(id)) {
                workOrder = existingWorkOrders.get(id);
                updated++;
            } else {
                workOrder = new WorkOrder();
                created++;
            }

            applyRow(dto.sourceRow(i), () -> workOrderService.importWorkOrder(workOrder, dto, company));
            customFieldImportService.merge(customFields.get(dto), workOrder.getCustomFieldValues(),
                    value -> value.setWorkOrder(workOrder));
            workOrdersToSave.add(workOrder);
        }

        if (!workOrdersToSave.isEmpty()) {
            workOrderService.saveAll(workOrdersToSave);
        }

        return ImportResponse.builder()
                .created(created)
                .updated(updated)
                .build();
    }

    @Transactional
    public ImportResponse importAssets(List<AssetImportDTO> toImport, Company company) {
        checkDuplicateBarcodes(toImport, AssetImportDTO::getBarCode, "barCode");
        var sourceRows = sourceRows(toImport);

        List<Long> idsToCheck = toImport.stream()
                .map(AssetImportDTO::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toList());

        Map<Long, Asset> existingAssets = new java.util.HashMap<>();
        if (!idsToCheck.isEmpty()) {
            assetService.findByIdsAndCompany(idsToCheck, company.getId())
                    .forEach(asset -> existingAssets.put(asset.getId(), asset));
        }

        var customFields = customFieldImportService.validate(toImport, company, ImportEntity.ASSET,
                existingAssets.keySet());
        Map<String, Asset> assetsByName = new java.util.HashMap<>();
        List<Asset> assetsToSave = new java.util.ArrayList<>();
        int created = 0;
        int updated = 0;

        for (AssetImportDTO dto : AssetService.orderAssets(toImport)) {
            Long id = dto.getId();
            Asset asset;

            if (id == null) {
                asset = new Asset();
                created++;
            } else if (existingAssets.containsKey(id)) {
                asset = existingAssets.get(id);
                updated++;
            } else {
                asset = new Asset();
                created++;
            }

            applyRow(sourceRows.get(dto), () ->
                    assetService.setAssetFieldsFromImportDto(asset, dto, company, assetsByName));
            customFieldImportService.merge(customFields.get(dto), asset.getCustomFieldValues(), value -> value.setAsset(asset));
            assetsToSave.add(asset);
            assetsByName.put(asset.getName(), asset);
        }

        if (!assetsToSave.isEmpty()) {
            assetService.saveAll(assetsToSave);
        }

        return ImportResponse.builder()
                .created(created)
                .updated(updated)
                .build();
    }

    @Transactional
    public ImportResponse importLocations(List<LocationImportDTO> toImport, Company company) {
        var sourceRows = sourceRows(toImport);
        List<Long> idsToCheck = toImport.stream()
                .map(LocationImportDTO::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toList());

        Map<Long, Location> existingLocations = new java.util.HashMap<>();
        if (!idsToCheck.isEmpty()) {
            locationService.findByIdsAndCompany(idsToCheck, company.getId())
                    .forEach(location -> existingLocations.put(location.getId(), location));
        }

        var customFields = customFieldImportService.validate(toImport, company, ImportEntity.LOCATION,
                existingLocations.keySet());
        Map<String, Location> locationsByName = new java.util.HashMap<>();
        List<Location> locationsToSave = new java.util.ArrayList<>();
        int created = 0;
        int updated = 0;

        for (LocationImportDTO dto : LocationService.orderLocations(toImport)) {
            Long id = dto.getId();
            Location location;

            if (id == null) {
                location = new Location();
                created++;
            } else if (existingLocations.containsKey(id)) {
                location = existingLocations.get(id);
                updated++;
            } else {
                location = new Location();
                created++;
            }

            applyRow(sourceRows.get(dto), () ->
                    locationService.setLocationFieldsFromImportDto(location, dto, company, locationsByName));
            customFieldImportService.merge(customFields.get(dto), location.getCustomFieldValues(),
                    value -> value.setLocation(location));
            locationsToSave.add(location);
            locationsByName.put(location.getName(), location);
        }

        if (!locationsToSave.isEmpty()) {
            locationService.saveAll(locationsToSave);
        }

        return ImportResponse.builder()
                .created(created)
                .updated(updated)
                .build();
    }

    @Transactional
    public ImportResponse importMeters(List<MeterImportDTO> toImport, Company company) {
        List<Long> idsToCheck = toImport.stream()
                .map(MeterImportDTO::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toList());

        Map<Long, Meter> existingMeters = new java.util.HashMap<>();
        if (!idsToCheck.isEmpty()) {
            meterService.findByIdsAndCompany(idsToCheck, company.getId())
                    .forEach(meter -> existingMeters.put(meter.getId(), meter));
        }

        var customFields = customFieldImportService.validate(toImport, company, ImportEntity.METER,
                existingMeters.keySet());
        List<Meter> metersToSave = new java.util.ArrayList<>();
        int created = 0;
        int updated = 0;

        for (int i = 0; i < toImport.size(); i++) {
            MeterImportDTO dto = toImport.get(i);
            Long id = dto.getId();
            Meter meter;

            if (id == null) {
                meter = new Meter();
                created++;
            } else if (existingMeters.containsKey(id)) {
                meter = existingMeters.get(id);
                updated++;
            } else {
                meter = new Meter();
                created++;
            }

            applyRow(dto.sourceRow(i), () -> meterService.importMeter(meter, dto, company));
            customFieldImportService.merge(customFields.get(dto), meter.getCustomFieldValues(), value -> value.setMeter(meter));
            metersToSave.add(meter);
        }

        if (!metersToSave.isEmpty()) {
            meterService.saveAll(metersToSave);
        }

        return ImportResponse.builder()
                .created(created)
                .updated(updated)
                .build();
    }

    @Transactional
    public ImportResponse importParts(List<PartImportDTO> toImport, Company company) {
        checkDuplicateBarcodes(toImport, PartImportDTO::getBarcode, "barcode");

        List<Long> idsToCheck = toImport.stream()
                .map(PartImportDTO::getId)
                .filter(Objects::nonNull)
                .collect(java.util.stream.Collectors.toList());

        Map<Long, Part> existingParts = new java.util.HashMap<>();
        if (!idsToCheck.isEmpty()) {
            partService.findByIdsAndCompany(idsToCheck, company.getId())
                    .forEach(part -> existingParts.put(part.getId(), part));
        }

        var customFields = customFieldImportService.validate(toImport, company, ImportEntity.PART,
                existingParts.keySet());
        List<Part> partsToSave = new java.util.ArrayList<>();
        int created = 0;
        int updated = 0;

        for (int i = 0; i < toImport.size(); i++) {
            PartImportDTO dto = toImport.get(i);
            Long id = dto.getId();
            Part part;

            if (id == null) {
                part = new Part();
                created++;
            } else if (existingParts.containsKey(id)) {
                part = existingParts.get(id);
                updated++;
            } else {
                part = new Part();
                created++;
            }

            applyRow(dto.sourceRow(i), () -> partService.importPart(part, dto, company));
            customFieldImportService.merge(customFields.get(dto), part.getCustomFieldValues(), value -> value.setPart(part));
            partsToSave.add(part);
        }

        if (!partsToSave.isEmpty()) {
            partService.saveAll(partsToSave);
        }

        return ImportResponse.builder()
                .created(created)
                .updated(updated)
                .build();
    }

    @Transactional
    public ImportResponse importPreventiveMaintenances(List<PreventiveMaintenanceImportDTO> toImport, Company company) {
        List<Long> idsToCheck = toImport.stream().map(PreventiveMaintenanceImportDTO::getId)
                .filter(Objects::nonNull).distinct().toList();
        Map<Long, PreventiveMaintenance> existing = new HashMap<>();
        if (!idsToCheck.isEmpty()) {
            preventiveMaintenanceService.findByIdsAndCompany(idsToCheck, company.getId())
                    .forEach(pm -> existing.put(pm.getId(), pm));
        }
        var customFields = customFieldImportService.validate(toImport, company, ImportEntity.PREVENTIVE_MAINTENANCE,
                existing.keySet());
        int created = 0;
        int updated = 0;
        for (int i = 0; i < toImport.size(); i++) {
            PreventiveMaintenanceImportDTO dto = toImport.get(i);
            PreventiveMaintenance current = existing.get(dto.getId());
            PreventiveMaintenance pm = current == null ? new PreventiveMaintenance() : current;
            if (current == null) created++;
            else updated++;

            int row = dto.sourceRow(i);
            applyRow(row, () -> preventiveMaintenanceService.populateImportFields(pm, dto, company, row));
            customFieldImportService.merge(customFields.get(dto), pm.getCustomFieldValues(),
                    value -> value.setPreventiveMaintenance(pm));
            applyRow(row, () -> preventiveMaintenanceService.saveImported(pm));
        }
        return ImportResponse.builder()
                .created(created)
                .updated(updated)
                .build();
    }

    private static <T extends SpreadsheetImportRow> Map<T, Integer> sourceRows(List<T> rows) {
        Map<T, Integer> sourceRows = new IdentityHashMap<>();
        for (int i = 0; i < rows.size(); i++) sourceRows.put(rows.get(i), rows.get(i).sourceRow(i));
        return sourceRows;
    }

    private static <T extends SpreadsheetImportRow> void checkDuplicateBarcodes(
            List<T> rows, Function<T, String> barcode, String field) {
        Map<String, List<Integer>> grouped = new LinkedHashMap<>();
        for (int i = 0; i < rows.size(); i++) {
            T row = rows.get(i);
            String value = barcode.apply(row);
            if (value != null && !value.isEmpty()) {
                grouped.computeIfAbsent(value, ignored -> new ArrayList<>()).add(row.sourceRow(i));
            }
        }
        List<ImportIssue> issues = new ArrayList<>();
        grouped.forEach((value, duplicates) -> {
            if (duplicates.size() < 2) return;
            for (int i = 0; i < duplicates.size(); i++) {
                int relatedRow = duplicates.get(i == 0 ? 1 : 0);
                issues.add(new ImportIssue(duplicates.get(i), null, field, "Barcode",
                        "Use a unique barcode. This barcode also appears on row " + relatedRow + ".",
                        "duplicate_barcode", Map.of("relatedRow", relatedRow)));
            }
        });
        if (!issues.isEmpty()) {
            issues.sort(Comparator.comparing(ImportIssue::row));
            throw new ImportValidationException(issues);
        }
    }

    private static void applyRow(int row, Runnable action) {
        try {
            action.run();
        } catch (CustomException ex) {
            throw new ImportValidationException(List.of(new ImportIssue(row, null, null, ex.getMessage())));
        }
    }

    public byte[] getTemplate(Language language, ImportEntity importEntity, Company company) throws IOException {
        String path =
                "import-templates/" + language.name().toLowerCase() + "/" + importEntity.name().toLowerCase() + ".csv";
        String fallbackPath = "import-templates/en/" + importEntity.name().toLowerCase() + ".csv";

        byte[] template = readFileWithFallback(path, fallbackPath);
        int bomLength = template.length >= UTF_8_BOM.length
                && Arrays.equals(template, 0, UTF_8_BOM.length, UTF_8_BOM, 0, UTF_8_BOM.length)
                ? UTF_8_BOM.length : 0;
        List<CustomField> fields = customFieldImportService.getDefinitions(company, importEntity).stream()
                .sorted(Comparator.comparing(CustomField::getOrder).thenComparing(CustomField::getId)).toList();
        if (fields.isEmpty()) {
            if (bomLength != 0) return template;
            byte[] withBom = Arrays.copyOf(UTF_8_BOM, UTF_8_BOM.length + template.length);
            System.arraycopy(template, 0, withBom, UTF_8_BOM.length, template.length);
            return withBom;
        }

        StringWriter output = new StringWriter();
        // Write the BOM outside the CSV records so it isn't part of the first header.
        output.write('\uFEFF');
        String csv = new String(template, bomLength, template.length - bomLength, StandardCharsets.UTF_8);
        try (CSVParser parser = CSVParser.parse(csv, CSVFormat.DEFAULT);
             CSVPrinter printer = new CSVPrinter(output, CSVFormat.DEFAULT)) {
            boolean header = true;
            int headerSize = 0;
            for (CSVRecord record : parser) {
                if (header) headerSize = record.size();
                for (int i = 0; i < headerSize; i++) printer.print(i < record.size() ? record.get(i) : "");
                for (CustomField field : fields) {
                    printer.print(header ? "Custom field #" + field.getId() + ": " + field.getLabel() : "");
                }
                printer.println();
                header = false;
            }
        }
        return output.toString().getBytes(StandardCharsets.UTF_8);
    }

    private byte[] readFileWithFallback(String path, String fallbackPath) throws IOException {
        ClassPathResource resource = new ClassPathResource(path);

        if (!resource.exists()) {
            resource = new ClassPathResource(fallbackPath);
        }

        try (InputStream input = resource.getInputStream()) {
            return StreamUtils.copyToByteArray(input);
        }
    }

}

