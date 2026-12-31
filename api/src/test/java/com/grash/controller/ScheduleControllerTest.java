package com.grash.controller;

import com.grash.model.PreventiveMaintenance;
import com.grash.model.Role;
import com.grash.model.Schedule;
import com.grash.model.User;
import com.grash.model.UserSettings;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.RoleType;
import com.grash.service.ScheduleService;
import com.grash.service.UserService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.Optional;

import static com.grash.utils.Helper.setCurrentUser;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@WebMvcTest(ScheduleController.class)
@AutoConfigureMockMvc(addFilters = false)
class ScheduleControllerTest extends AbstractControllerTest {

    private static final String PATCH_BODY = "{\"frequency\":1,\"recurrenceType\":\"DAILY\"," +
            "\"recurrenceBasedOn\":\"SCHEDULED_DATE\",\"daysOfWeek\":[]}";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private ScheduleService scheduleService;
    @MockitoBean
    private UserService userService;

    private User user;
    private Schedule schedule;

    @BeforeEach
    void setUp() {
        user = new User();
        user.setId(1L);
        user.setEmail("john@test.com");
        user.setEnabled(true);
        user.setUserSettings(new UserSettings());
        user.setSuperAccountRelations(new ArrayList<>());

        PreventiveMaintenance pm = new PreventiveMaintenance();
        pm.setId(10L);
        schedule = new Schedule();
        schedule.setId(1L);
        schedule.setPreventiveMaintenance(pm);
    }

    private void loginWithEditPermission(boolean canEdit) {
        Role role = Role.builder()
                .id(1L)
                .roleType(RoleType.ROLE_CLIENT)
                .name("Client Role")
                .viewPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.PREVENTIVE_MAINTENANCES)))
                .editOtherPermissions(canEdit ?
                        new HashSet<>(Collections.singletonList(PermissionEntity.PREVENTIVE_MAINTENANCES)) :
                        new HashSet<>())
                .build();
        user.setRole(role);
        setCurrentUser(user);
        when(userService.whoami(any())).thenReturn(user);
    }

    @Test
    void patch_reschedulesWithoutPausingStaleSchedule() throws Exception {
        loginWithEditPermission(true);
        when(scheduleService.findById(1L)).thenReturn(Optional.of(schedule));
        when(scheduleService.update(eq(1L), any())).thenReturn(schedule);

        mockMvc.perform(patch("/schedules/1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(PATCH_BODY))
                .andExpect(status().isOk());

        verify(scheduleService).reScheduleWorkOrder(schedule, false);
        verify(scheduleService, never()).reScheduleWorkOrder(any(Schedule.class));
    }

    @Test
    void patch_withoutEditPermission_isForbiddenAndNotRescheduled() throws Exception {
        loginWithEditPermission(false);
        schedule.getPreventiveMaintenance().setCreatedBy(99L);
        when(scheduleService.findById(1L)).thenReturn(Optional.of(schedule));

        mockMvc.perform(patch("/schedules/1")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(PATCH_BODY))
                .andExpect(status().isForbidden());

        verify(scheduleService, never()).update(anyLong(), any());
        verify(scheduleService, never()).reScheduleWorkOrder(any(Schedule.class), anyBoolean());
    }
}
