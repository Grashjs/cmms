package com.grash.service;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.exception.CustomException;
import com.grash.model.Company;
import com.grash.model.CompanySettings;
import com.grash.model.CustomField;
import com.grash.model.CustomFieldValue;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.CustomFieldType;
import com.grash.repository.CustomFieldRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.util.ArrayList;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class CustomFieldValueServiceTest {
    @Mock private CustomFieldRepository repository;
    @Mock private Company company;
    @Mock private CompanySettings settings;
    @InjectMocks private CustomFieldValueService service;
    private final CustomField field = new CustomField();

    @BeforeEach
    void setUp() {
        field.setId(7L);
        field.setLabel("Customer number");
        field.setFieldType(CustomFieldType.NUMBER);
        when(company.getCompanySettings()).thenReturn(settings);
        when(repository.findByCompanySettingsAndEntityType(settings, CustomFieldEntityType.CUSTOMER))
                .thenReturn(List.of(field));
    }

    @Test
    void rejectsInvalidCustomerNumberWithoutClearingExistingValues() {
        var existing = new CustomFieldValue();
        existing.setCustomField(field);
        existing.setValue("12");
        var values = new ArrayList<>(List.of(existing));

        CustomException exception = assertThrows(CustomException.class, () ->
                service.setCustomFields(new Object(), values, List.of(submittedValue("not a number")),
                        company, CustomFieldEntityType.CUSTOMER, value -> {}));

        assertEquals(HttpStatus.BAD_REQUEST, exception.getHttpStatus());
        assertEquals(List.of(existing), values);
    }

    @Test
    void normalizesCustomerNumberBeforeSaving() {
        var values = new ArrayList<CustomFieldValue>();

        service.setCustomFields(new Object(), values, List.of(submittedValue(" 12 ")),
                company, CustomFieldEntityType.CUSTOMER, value -> {});

        assertEquals(1, values.size());
        assertEquals("12", values.get(0).getValue());
    }

    private CustomFieldValuePostDTO submittedValue(String value) {
        var submitted = new CustomFieldValuePostDTO();
        submitted.setId(field.getId());
        submitted.setValue(value);
        return submitted;
    }
}
