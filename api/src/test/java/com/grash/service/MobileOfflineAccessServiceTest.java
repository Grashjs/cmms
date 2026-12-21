package com.grash.service;

import com.grash.dto.offline.MobileOfflineWorkOrderCreation;
import com.grash.exception.CustomException;
import com.grash.model.Company;
import com.grash.model.Role;
import com.grash.model.Subscription;
import com.grash.model.SubscriptionPlan;
import com.grash.model.User;
import com.grash.model.enums.RoleType;
import com.grash.model.enums.PermissionEntity;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;

import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class MobileOfflineAccessServiceTest {
    private final Instant now = Instant.parse("2026-12-11T12:00:00Z");
    private final LicenseService licenses = mock(LicenseService.class);
    private final MobileOfflineAccessService access = new MobileOfflineAccessService(
            mock(EntityManager.class), licenses, mock(WorkOrderService.class));

    @Test void activeCompanyPlansCoverEveryEnabledClientWithoutCheckingTheServerLicense() {
        ReflectionTestUtils.setField(access, "cloudVersion", true);
        for (String plan : List.of("PROFESSIONAL", "BUSINESS")) {
            User owner = user(plan, true);
            owner.setOwnsCompany(true);
            User technician = user(plan, true);
            technician.setCompany(owner.getCompany());
            Optional<Instant> expiry = Optional.of(now.plus(Duration.ofDays(30)));
            assertEquals(expiry, access.authorizationExpiry(owner, now));
            assertEquals(expiry, access.authorizationExpiry(technician, now));
        }
        verifyNoInteractions(licenses);
    }

    @Test void cloudRejectsOtherPlansInactiveSubscriptionsAndDisabledAccounts() {
        ReflectionTestUtils.setField(access, "cloudVersion", true);
        for (String plan : List.of("FREE", "STARTER")) {
            assertTrue(access.authorizationExpiry(user(plan, true), now).isEmpty(), plan);
        }
        assertTrue(access.authorizationExpiry(user("PROFESSIONAL", false), now).isEmpty());
        User disabled = user("BUSINESS", true);
        disabled.setEnabled(false);
        assertTrue(access.authorizationExpiry(disabled, now).isEmpty());
        User administrator = user("BUSINESS", true);
        administrator.getRole().setRoleType(RoleType.ROLE_SUPER_ADMIN);
        assertTrue(access.authorizationExpiry(administrator, now).isEmpty());
        User withoutSubscription = user("BUSINESS", true);
        withoutSubscription.getCompany().setSubscription(null);
        assertTrue(access.authorizationExpiry(withoutSubscription, now).isEmpty());
    }

    @Test void businessTrialEndsAtItsRecordedDeadlineEvenBeforeTheEndJobHasRun() {
        ReflectionTestUtils.setField(access, "cloudVersion", true);
        User trial = user("BUSINESS", false);
        Subscription subscription = trial.getCompany().getSubscription();
        Instant end = now.plus(Duration.ofDays(5));
        subscription.setEndsOn(Date.from(end));
        assertEquals(Optional.of(end), access.authorizationExpiry(trial, now));
        assertTrue(access.authorizationExpiry(trial, end).isEmpty());
        subscription.setPaddleSubscriptionId("paused-subscription");
        assertTrue(access.authorizationExpiry(trial, now).isEmpty());
    }

    @Test void selfHostedBusinessDefaultRequiresAValidServerLicense() {
        User user = user("BUSINESS", false);
        assertTrue(access.authorizationExpiry(user, now).isEmpty());
        when(licenses.hasProfessionalOrBusinessLicense(now)).thenReturn(true);
        assertEquals(Optional.of(now.plus(Duration.ofDays(30))), access.authorizationExpiry(user, now));
    }

    @Test void offlineCreationRejectsAnEmptyOrOversizedTitleAfterCleaning() {
        User creator = user("BUSINESS", true);
        creator.getRole().setCreatePermissions(Set.of(PermissionEntity.WORK_ORDERS));
        for (String title : List.of("<p> </p>", "R&D" + "x".repeat(252))) {
            var input = new MobileOfflineWorkOrderCreation(title, null, null,
                    null, null, 1.0, false, null, null, List.of());
            assertEquals("INVALID_OFFLINE_REQUEST", assertThrows(CustomException.class,
                    () -> access.validateWorkOrderCreation(input, creator)).getMessage());
        }
    }

    private User user(String plan, boolean activated) {
        Company company = new Company();
        company.setSubscription(Subscription.builder().activated(activated)
                .startsOn(Date.from(now.minus(Duration.ofDays(10))))
                .subscriptionPlan(SubscriptionPlan.builder().code(plan).build()).build());
        Role role = new Role();
        role.setRoleType(RoleType.ROLE_CLIENT);
        User user = new User();
        user.setCompany(company);
        user.setRole(role);
        user.setEnabled(true);
        return user;
    }
}
