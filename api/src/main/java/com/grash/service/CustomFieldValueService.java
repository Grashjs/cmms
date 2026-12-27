package com.grash.service;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.exception.CustomException;
import com.grash.model.*;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.CustomFieldType;
import com.grash.repository.CustomFieldRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.Collection;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class CustomFieldValueService {
    private final CustomFieldRepository customFieldRepository;

    public void setCustomFields(
            Object entity,
            Collection<CustomFieldValue> customFieldValues,
            List<CustomFieldValuePostDTO> submitted,
            Company company,
            CustomFieldEntityType entityType,
            Consumer<CustomFieldValue> entitySetter) {
        List<CustomField> customFields =
                customFieldRepository.findByCompanySettingsAndEntityType(company.getCompanySettings(),
                        entityType);
        List<CustomFieldValuePostDTO> values = validateAndNormalize(customFieldValues, submitted, customFields);

        customFieldValues.clear();

        for (CustomFieldValuePostDTO item : values) {
            CustomFieldValue value = new CustomFieldValue();
            entitySetter.accept(value);
            value.setValue(item.getValue());
            value.setCustomField(customFields.stream()
                    .filter(field -> field.getId().equals(item.getId()))
                    .findFirst()
                    .orElseThrow(() -> new CustomException("Custom field not found", HttpStatus.NOT_FOUND)));
            customFieldValues.add(value);
        }
    }

    private List<CustomFieldValuePostDTO> validateAndNormalize(
            Collection<CustomFieldValue> existing,
            List<CustomFieldValuePostDTO> submitted,
            List<CustomField> customFields) {
        Map<Long, CustomField> definitions = customFields.stream()
                .collect(Collectors.toMap(CustomField::getId, Function.identity()));
        Set<Long> submittedIds = new HashSet<>();
        Set<Long> populatedIds = new HashSet<>();
        List<CustomFieldValuePostDTO> normalized = new ArrayList<>();
        for (CustomFieldValuePostDTO customFieldValuePostDTO : submitted) {
            CustomField definition = customFieldValuePostDTO == null ? null : definitions.get(customFieldValuePostDTO.getId());
            if (definition == null) {
                throw new CustomException("Custom field not found", HttpStatus.NOT_FOUND);
            }
            if (!submittedIds.add(customFieldValuePostDTO.getId())) {
                throw new CustomException("Duplicate custom field", HttpStatus.BAD_REQUEST);
            }
            if (customFieldValuePostDTO.getValue() == null || customFieldValuePostDTO.getValue().isBlank()) continue;
            String value;
            try {
                boolean unchangedChoice = definition.getFieldType() == CustomFieldType.SINGLE_CHOICE
                        && existing.stream().anyMatch(saved ->
                        definition.getId().equals(saved.getCustomField().getId())
                                && customFieldValuePostDTO.getValue().equals(saved.getValue()));
                value = unchangedChoice ? customFieldValuePostDTO.getValue()
                        : CustomFieldValueNormalizer.normalize(definition, customFieldValuePostDTO.getValue());
            } catch (IllegalArgumentException | java.time.format.DateTimeParseException e) {
                throw new CustomException("Invalid value for " + definition.getLabel(), HttpStatus.BAD_REQUEST);
            }
            CustomFieldValuePostDTO normalizedItem = new CustomFieldValuePostDTO();
            normalizedItem.setId(customFieldValuePostDTO.getId());
            normalizedItem.setValue(value);
            normalized.add(normalizedItem);
            populatedIds.add(customFieldValuePostDTO.getId());
        }
        for (CustomField definition : definitions.values()) {
            if (definition.isRequired() && !populatedIds.contains(definition.getId())) {
                throw new CustomException("Required custom field: " + definition.getLabel(), HttpStatus.BAD_REQUEST);
            }
        }
        return normalized;
    }
}
