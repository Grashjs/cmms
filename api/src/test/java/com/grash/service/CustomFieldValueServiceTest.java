package com.grash.service;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.model.Company;
import com.grash.model.CompanySettings;
import com.grash.model.CustomField;
import com.grash.model.CustomFieldValue;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.CustomFieldType;
import com.grash.repository.CustomFieldRepository;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class CustomFieldValueServiceTest {
    @Test
    void existingCallersKeepTheirCurrentValueHandling() {
        var repository = mock(CustomFieldRepository.class);
        var company = mock(Company.class);
        var settings = mock(CompanySettings.class);
        var field = new CustomField();
        field.setId(7L);
        field.setFieldType(CustomFieldType.NUMBER);
        when(company.getCompanySettings()).thenReturn(settings);
        when(repository.findByCompanySettingsAndEntityType(settings, CustomFieldEntityType.CUSTOMER))
                .thenReturn(List.of(field));
    var submitted = new CustomFieldValuePostDTO();
        submitted.setId(field.getId());
        submitted.setValue("not a number");
        var values = new ArrayList<CustomFieldValue>();

        new CustomFieldValueService(repository).setCustomFields(new Object(), values, List.of(submitted),
                company, CustomFieldEntityType.CUSTOMER, value -> {});

        assertEquals("not a number", values.get(0).getValue());
    }
}
