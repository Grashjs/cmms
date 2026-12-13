package com.grash.service;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.dto.imports.ImportIssue;
import com.grash.dto.imports.SpreadsheetImportRow;
import com.grash.exception.ImportValidationException;
import com.grash.model.Company;
import com.grash.model.CustomField;
import com.grash.model.CustomFieldValue;
import com.grash.model.enums.ImportEntity;
import com.grash.repository.CustomFieldRepository;
import com.grash.utils.Sanitizer;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.net.URI;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class CustomFieldImportService {
    private final CustomFieldRepository customFieldRepository;

    public List<CustomField> getDefinitions(Company company, ImportEntity entity) {
        return customFieldRepository.findByCompanySettingsAndEntityType(company.getCompanySettings(),
                entity.customFieldEntityType());
    }

    public <T extends SpreadsheetImportRow> Map<T, List<ImportedValue>> validate(
            List<T> rows, Company company, ImportEntity entity, Set<Long> existingIds) {
        Map<Long, CustomField> definitions = getDefinitions(company, entity).stream()
                .collect(Collectors.toMap(CustomField::getId, Function.identity()));
        Map<T, List<ImportedValue>> validated = new IdentityHashMap<>();
        List<ImportIssue> issues = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            T row = rows.get(i);
            int rowNumber = row.sourceRow(i);
            Set<Long> supplied = new HashSet<>();
            Set<Long> nonblank = new HashSet<>();
            List<ImportedValue> values = new ArrayList<>();
            if (row.getCustomFields() != null) {
                for (CustomFieldValuePostDTO cell : row.getCustomFields()) {
                    Long id = cell == null ? null : cell.getId();
                    CustomField field = definitions.get(id);
                    if (field == null) {
                        issues.add(issue(rowNumber, id, "Custom field #" + id, "field is not available for this import"));
                        continue;
                    }
                    if (!supplied.add(id)) {
                        issues.add(issue(rowNumber, id, field.getLabel(), "field is mapped more than once"));
                        continue;
                    }
                    if (cell!=null && cell.getValue() != null && !cell.getValue().isBlank()) {
                        nonblank.add(id);
                        try {
                            values.add(new ImportedValue(field, normalize(field, cell.getValue(), rowNumber)));
                        } catch (ImportValidationException ex) {
                            issues.addAll(ex.getIssues());
                        }
                    }
                }
            }
            if (!existingIds.contains(row.getId())) {
                for (CustomField field : definitions.values()) {
                    if (field.isRequired() && !nonblank.contains(field.getId())) {
                        issues.add(issue(rowNumber, field.getId(), field.getLabel(), "a value is required for new records"));
                    }
                }
            }
            validated.put(row, values);
        }
        if (!issues.isEmpty()) throw new ImportValidationException(issues);
        return validated;
    }

    private String normalize(CustomField field, String rawValue, int row) {
        String value = rawValue.strip();
        try {
            return switch (field.getFieldType()) {
                case SHORT_TEXT, LONG_TEXT -> {
                    String cleaned = Sanitizer.cleanText(value);
                    if (cleaned.isBlank()) throw new IllegalArgumentException();
                    yield cleaned;
                }
                case NUMBER -> {
                    if (!Double.isFinite(new BigDecimal(value).doubleValue())) throw new IllegalArgumentException();
                    yield value;
                }
                case SINGLE_CHOICE -> {
                    if (field.getOptions() != null && field.getOptions().contains(rawValue)) yield rawValue;
                    if (field.getOptions() == null || !field.getOptions().contains(value)) {
                        throw new IllegalArgumentException();
                    }
                    yield value;
                }
                case DATE -> LocalDate.parse(value).toString();
                case DATE_TIME -> OffsetDateTime.parse(value).toInstant().toString();
                case LINK -> {
                    URI uri = URI.create(value);
                    if (uri.getHost() == null || !("https".equalsIgnoreCase(uri.getScheme())
                            || "http".equalsIgnoreCase(uri.getScheme()))) {
                        throw new IllegalArgumentException();
                    }
                    yield value;
                }
            };
        } catch (IllegalArgumentException | DateTimeParseException e) {
            String expected = switch (field.getFieldType()) {
                case SHORT_TEXT, LONG_TEXT -> "non-empty text";
                case NUMBER -> "a number";
                case SINGLE_CHOICE -> "one of the configured choices";
                case DATE -> "a date (YYYY-MM-DD)";
                case DATE_TIME -> "a date and time in ISO 8601 format with a timezone";
                case LINK -> "an HTTP or HTTPS URL";
            };
            throw new ImportValidationException(List.of(issue(row, field.getId(), field.getLabel(), "expected " + expected)));
        }
    }

    private ImportIssue issue(int row, Long id, String column, String message) {
        return new ImportIssue(row, id == null ? null : "customField_" + id, column, message);
    }

    public void merge(List<ImportedValue> imported, Collection<CustomFieldValue> existing,
                      Consumer<CustomFieldValue> setOwner) {
        if (imported.isEmpty()) return;
        Map<Long, CustomFieldValue> byId = new HashMap<>();
        existing.forEach(value -> byId.put(value.getCustomField().getId(), value));
        for (ImportedValue cell : imported) {
            CustomFieldValue value = byId.get(cell.field().getId());
            if (value == null) {
                value = new CustomFieldValue();
                value.setCustomField(cell.field());
                setOwner.accept(value);
                existing.add(value);
            }
            value.setValue(cell.value());
        }
    }

    public record ImportedValue(CustomField field, String value) {}
}
