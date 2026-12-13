package com.grash.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.grash.dto.GeneralPreferencesPatchDTO;
import com.grash.mapper.GeneralPreferencesMapper;
import com.grash.model.Company;
import com.grash.model.GeneralPreferences;
import com.grash.model.User;
import com.grash.model.enums.Language;
import com.grash.repository.GeneralPreferencesRepository;
import com.grash.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mapstruct.factory.Mappers;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
class GeneralPreferencesServiceTest {
    @Mock
    private GeneralPreferencesRepository generalPreferencesRepository;
    @Mock
    private UserRepository userRepository;
    @Mock
    private CacheService cacheService;
    @Spy
    private GeneralPreferencesMapper mapper = Mappers.getMapper(GeneralPreferencesMapper.class);
    @InjectMocks
    private GeneralPreferencesService service;

    @Test
    void partialPatchPreservesOmittedPreferencesAndAppliesFalseAndZero() throws Exception {
        Company company = new Company();
        company.setId(1L);
        GeneralPreferences preferences = company.getCompanySettings().getGeneralPreferences();
        preferences.setTimeZone("Europe/Paris");
        preferences.setLanguage(Language.FR);
        preferences.setAutoAssignWorkOrders(true);
        preferences.setAutoAssignRequests(true);
        preferences.setDaysBeforePrevMaintNotification(7);
        User user = new User();
        user.setLanguage(Language.FR);

        when(generalPreferencesRepository.existsById(2L)).thenReturn(true);
        when(generalPreferencesRepository.findById(2L)).thenReturn(Optional.of(preferences));
        GeneralPreferencesPatchDTO patch = new ObjectMapper().readValue(
                "{\"daysBeforePrevMaintNotification\":0,\"autoAssignRequests\":false}",
                GeneralPreferencesPatchDTO.class);

        service.update(2L, patch, user);

        verify(generalPreferencesRepository).save(preferences);
        assertEquals(0, preferences.getDaysBeforePrevMaintNotification());
        assertFalse(preferences.isAutoAssignRequests());
        assertTrue(preferences.isAutoAssignWorkOrders());
        assertEquals("Europe/Paris", preferences.getTimeZone());
        assertEquals(Language.FR, preferences.getLanguage());
        assertEquals(Language.FR, user.getLanguage());
        verifyNoInteractions(userRepository);
    }
}
