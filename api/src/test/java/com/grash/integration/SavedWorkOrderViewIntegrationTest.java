package com.grash.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.grash.exception.CustomException;
import com.grash.model.Company;
import com.grash.model.Role;
import com.grash.model.Subscription;
import com.grash.model.SubscriptionPlan;
import com.grash.model.User;
import com.grash.model.UserSettings;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.RoleCode;
import com.grash.model.enums.RoleType;
import com.grash.service.SavedWorkOrderViewService;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

@Transactional
class SavedWorkOrderViewIntegrationTest extends AbstractIntegrationTest {
    @Autowired private EntityManager em;
    @Autowired private ObjectMapper mapper;
    @Autowired private SavedWorkOrderViewService service;

    @Test
    void persistsPersonalViewsAndRestrictsAccessToOwnerAndCompany() throws Exception {
        var company = company("Saved Views");
        var owner = user(company, "view-owner", true);
        var coworker = user(company, "view-coworker", true);
        var denied = user(company, "view-denied", false);
        var otherCompany = company("Other Company");
        var config = mapper.readTree("""
                {"version":1,"filterFields":[{"field":"archived","operation":"eq","value":false}],
                 "sorting":[],"columnOrder":[],"columnSizing":{},"columnVisibility":{},"pinnedColumns":[]}
                """);

        var created = service.create(owner, "  My open orders  ", config);
        em.flush();
        em.clear();
        assertEquals("My open orders", service.list(owner).get(0).name());
        assertEquals(config, service.list(owner).get(0).configuration());
        assertTrue(service.list(coworker).isEmpty());
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> service.rename(coworker, created.id(), "Changed")).getHttpStatus());
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> service.delete(coworker, created.id())).getHttpStatus());

        owner.setCompany(otherCompany);
        assertTrue(service.list(owner).isEmpty());
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> service.delete(owner, created.id())).getHttpStatus());
        owner.setCompany(company);
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> service.list(denied)).getHttpStatus());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> service.create(owner, " ", config)).getHttpStatus());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> service.create(owner, "Invalid", mapper.createObjectNode())).getHttpStatus());
        var malformed = (ObjectNode) config.deepCopy();
        malformed.putArray("sorting").addNull();
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> service.create(owner, "Malformed sorting", malformed)).getHttpStatus());
        var badVersion = (ObjectNode) config.deepCopy();
        badVersion.put("version", new java.math.BigInteger("18446744073709551617"));
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> service.create(owner, "Unknown version", badVersion)).getHttpStatus());

        service.rename(owner, created.id(), "Renamed");
        em.flush();
        em.clear();
        assertEquals("Renamed", service.list(owner).get(0).name());
        assertEquals(config, service.list(owner).get(0).configuration());
        service.delete(owner, created.id());
        em.flush();
        assertTrue(service.list(owner).isEmpty());
    }

    private Company company(String name) {
        var plan = SubscriptionPlan.builder().name(name).monthlyCostPerUser(10.0).yearlyCostPerUser(100.0)
                .features(new HashSet<>()).build();
        em.persist(plan);
        var subscription = Subscription.builder().usersCount(5).subscriptionPlan(plan).build();
        em.persist(subscription);
        var company = new Company(name, 10, subscription);
        em.persist(company);
        return company;
    }

    private User user(Company company, String username, boolean canView) {
        var role = Role.builder().name(username).code(RoleCode.ADMIN).roleType(RoleType.ROLE_CLIENT)
                .companySettings(company.getCompanySettings()).viewPermissions(new HashSet<>(
                        canView ? Set.of(PermissionEntity.WORK_ORDERS) : Set.of())).build();
        em.persist(role);
        var user = new User();
        user.setUsername(username);
        user.setEmail(username + "@example.test");
        user.setFirstName("Test");
        user.setLastName("User");
        user.setPassword("unused");
        user.setCompany(company);
        user.setRole(role);
        user.setEnabled(true);
        user.setUserSettings(new UserSettings());
        em.persist(user);
        return user;
    }
}
