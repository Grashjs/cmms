package com.grash.integration;

import com.grash.controller.CustomFieldController;
import com.grash.dto.PurchaseOrderPatchDTO;
import com.grash.dto.PurchaseOrderPostDTO;
import com.grash.dto.cutomField.CustomFieldPatchDTO;
import com.grash.dto.cutomField.CustomFieldPostDTO;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.exception.CustomException;
import com.grash.mapper.CustomFieldMapper;
import com.grash.mapper.PurchaseOrderMapper;
import com.grash.model.*;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.CustomFieldType;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.PlanFeatures;
import com.grash.service.CompanySettingsService;
import com.grash.service.CustomFieldService;
import com.grash.service.PurchaseOrderService;
import com.grash.service.UserService;
import jakarta.persistence.EntityManager;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@Transactional
class PurchaseOrderCustomFieldsIntegrationTest extends AbstractIntegrationTest {
    @Autowired private EntityManager em;
    @Autowired private PurchaseOrderService orders;
    @Autowired private PurchaseOrderMapper mapper;
    @Autowired private CustomFieldService definitions;
    @Autowired private CompanySettingsService settings;
    @Autowired private CustomFieldMapper definitionMapper;
    private Company company;
    private SubscriptionPlan plan;

    @BeforeEach
    void setUp() {
        plan = SubscriptionPlan.builder().name("PO fields test").monthlyCostPerUser(10.0)
                .yearlyCostPerUser(100.0).features(new HashSet<>()).build();
        em.persist(plan);
        company = company("PO fields test");
    }

    @Test
    void savesUpdatesClearsAndKeepsOmittedValues() {
        var field = field(company, CustomFieldEntityType.PURCHASE_REQUEST, false);
        var po = orders.create(post(List.of(value(field, "0"))), company);
        em.clear();
        var loaded = orders.findById(po.getId()).orElseThrow();
        assertEquals("0", mapper.toShowDto(loaded).getCustomFieldValues().get(0).getValue());
        assertEquals("0", orders.update(po.getId(), patch(null)).getCustomFieldValues().get(0).getValue());
        assertEquals("12", orders.update(po.getId(), patch(List.of(value(field, "12"))))
                .getCustomFieldValues().get(0).getValue());
        orders.update(po.getId(), patch(List.of()));
        em.clear();
        assertTrue(orders.findById(po.getId()).orElseThrow().getCustomFieldValues().isEmpty());
    }

    @Test
    void checksRequiredAndLegacyOrders() {
        var legacy = new PurchaseOrder();
        legacy.setCompany(company);
        legacy.setName("Existing purchase order");
        em.persist(legacy);
        em.flush();
        assertTrue(mapper.toShowDto(legacy).getCustomFieldValues().isEmpty());
        var required = field(company, CustomFieldEntityType.PURCHASE_REQUEST, true);
        var po = orders.create(post(List.of(value(required, "0"))), company);
        assertEquals("0", po.getCustomFieldValues().get(0).getValue());
        assertTrue(orders.update(legacy.getId(), patch(null)).getCustomFieldValues().isEmpty());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> orders.update(po.getId(), patch(List.of()))).getHttpStatus());
    }

    @Test
    void rejectsForeignDefinitions() {
        var foreign = field(company("Other company"), CustomFieldEntityType.PURCHASE_REQUEST, false);
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> orders.create(post(List.of(value(foreign, "0"))), company)).getHttpStatus());
    }

    @Test
    void rejectsDefinitionsOfAnotherType() {
        var notForPo = field(company, CustomFieldEntityType.WORK_ORDER, false);
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> orders.create(post(List.of(value(notForPo, "0"))), company)).getHttpStatus());
    }

    @Test
    void rejectsDuplicateAndInvalidValuesWithoutChangingSavedOrder() {
        var definition = field(company, CustomFieldEntityType.PURCHASE_REQUEST, false);
        var order = orders.create(post(List.of(value(definition, "12"))), company);
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> orders.update(order.getId(), patch(List.of(value(definition, "13"),
                        value(definition, "14"))))).getHttpStatus());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> orders.update(order.getId(), patch(List.of(value(definition, "not a number")))))
                .getHttpStatus());
        assertEquals("12", orders.findById(order.getId()).orElseThrow()
                .getCustomFieldValues().get(0).getValue());
    }

    @Test
    void settingsViewAloneCannotManagePurchaseOrderDefinitions() {
        plan.getFeatures().add(PlanFeatures.PURCHASE_ORDER);
        var definition = field(company, CustomFieldEntityType.PURCHASE_REQUEST, false);
        var users = mock(UserService.class);
        var request = mock(HttpServletRequest.class);
        var controller = new CustomFieldController(definitions, settings, users, definitionMapper);
        var user = new User();
        user.setId(42L);
        user.setCompany(company);
        user.setRole(Role.builder().viewPermissions(Set.of(PermissionEntity.SETTINGS))
                .createPermissions(Set.of()).editOtherPermissions(Set.of()).deleteOtherPermissions(Set.of()).build());
        when(users.whoami(request)).thenReturn(user);

        var posted = new CustomFieldPostDTO();
        posted.setEntityType(CustomFieldEntityType.PURCHASE_REQUEST);
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> controller.create(posted, request)).getHttpStatus());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> controller.patch(new CustomFieldPatchDTO(), definition.getId(), request)).getHttpStatus());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> controller.delete(definition.getId(), request)).getHttpStatus());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> controller.reorder(List.of(definition.getId()), request)).getHttpStatus());
    }

    @Test
    void rejectsRequiredChoiceDefinitionWithoutUsableOptions() {
        var posted = new CustomFieldPostDTO();
        posted.setLabel("Cost Center");
        posted.setFieldType(CustomFieldType.SINGLE_CHOICE);
        posted.setRequired(true);
        for (var entityType : List.of(CustomFieldEntityType.PURCHASE_REQUEST, CustomFieldEntityType.WORK_ORDER)) {
            posted.setEntityType(entityType);
            for (var options : List.of(List.<String>of(), List.of(" ", "\t"))) {
                posted.setOptions(options);
                assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                        () -> definitions.create(posted, company.getCompanySettings())).getHttpStatus());
            }
        }
    }

    @Test
    void rejectsRemovingLastOptionFromRequiredChoiceDefinition() {
        var field = choiceField();
        var updated = new CustomFieldPatchDTO();
        updated.setLabel(field.getLabel());
        updated.setFieldType(CustomFieldType.SINGLE_CHOICE);
        updated.setRequired(true);
        updated.setOptions(List.of());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> definitions.update(field.getId(), updated)).getHttpStatus());
    }

    @Test
    void preservesOnlyTheExistingRetiredChoiceOnUpdate() {
        var field = choiceField();
        var order = orders.create(post(List.of(value(field, "Retired"))), company);
        field.setOptions(List.of("Current"));
        em.flush();

        var unrelatedEdit = patch(List.of(value(field, "Retired")));
        unrelatedEdit.setName("New name");
        var saved = orders.update(order.getId(), unrelatedEdit);
        assertEquals("New name", saved.getName());
        assertEquals("Retired", saved.getCustomFieldValues().get(0).getValue());
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> orders.update(order.getId(), patch(List.of(value(field, "Unknown"))))).getHttpStatus());
    }

    private CustomField choiceField() {
        var definition = field(company, CustomFieldEntityType.PURCHASE_REQUEST, true);
        definition.setFieldType(CustomFieldType.SINGLE_CHOICE);
        definition.setOptions(new java.util.ArrayList<>(List.of("Retired", "Current")));
        em.flush();
        return definition;
    }

    private Company company(String name) {
        var subscription = Subscription.builder().usersCount(5).subscriptionPlan(plan).build();
        em.persist(subscription);
        var result = new Company(name, 10, subscription);
        em.persist(result);
        return result;
    }

    private CustomField field(Company owner, CustomFieldEntityType type, boolean required) {
        var definition = new CustomField();
        definition.setLabel("Budget Code");
        definition.setEntityType(type);
        definition.setFieldType(CustomFieldType.NUMBER);
        definition.setRequired(required);
        definition.setCompanySettings(owner.getCompanySettings());
        em.persist(definition);
        em.flush();
        return definition;
    }

    private CustomFieldValuePostDTO value(CustomField field, String value) {
        var submitted = new CustomFieldValuePostDTO();
        submitted.setId(field.getId());
        submitted.setValue(value);
        return submitted;
    }

    private PurchaseOrderPostDTO post(List<CustomFieldValuePostDTO> values) {
        var result = new PurchaseOrderPostDTO();
        result.setName("Purchase order");
        result.setCustomFields(values);
        return result;
    }

    private PurchaseOrderPatchDTO patch(List<CustomFieldValuePostDTO> values) {
        var result = new PurchaseOrderPatchDTO();
        result.setName("Purchase order");
        result.setCustomFields(values);
        return result;
    }
}
