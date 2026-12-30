package com.grash.integration;

import com.grash.dto.workOrder.WorkOrderTemplateDTO;
import com.grash.dto.workOrder.WorkOrderPostDTO;
import com.grash.dto.workOrder.WorkOrderPostDTO.TemplateCreationTask;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.PlannedPart;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.TemplateTask;
import com.grash.exception.CustomException;
import com.grash.model.*;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.Priority;
import com.grash.model.enums.RoleCode;
import com.grash.model.enums.RoleType;
import com.grash.model.enums.Status;
import com.grash.model.enums.TaskType;
import com.grash.repository.PartQuantityRepository;
import com.grash.repository.TaskRepository;
import com.grash.service.WorkOrderService;
import com.grash.service.WorkOrderTemplateService;
import com.grash.utils.Helper;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

@Transactional
class WorkOrderTemplateIntegrationTest extends AbstractIntegrationTest {
    @Autowired private EntityManager entityManager;
    @Autowired private WorkOrderTemplateService templates;
    @Autowired private WorkOrderService workOrders;
    @Autowired private TaskRepository tasks;
    @Autowired private PartQuantityRepository partQuantities;

    @Test
    void persistsCompanyTemplatesAndRequirement() {
        User admin = user("template-admin", RoleCode.ADMIN, company("Template company"));
        User technician = user("template-technician", RoleCode.TECHNICIAN, admin.getCompany());
        User otherAdmin = user("other-template-admin", RoleCode.ADMIN, company("Another company"));

        assertFalse(templates.list(technician).required());
        var created = templates.save(admin, null, definition());
        Long templateId = created.templates().get(0).id();
        assertTrue(templates.setRequired(admin, true).required());
        entityManager.flush();
        entityManager.clear();

        var listed = templates.list(technician);
        assertTrue(listed.required());
        assertEquals(templateId, listed.templates().get(0).id());
        assertEquals(definition().tasks(), listed.templates().get(0).tasks());
        assertTrue(templates.list(otherAdmin).templates().isEmpty());
        assertDoesNotThrow(() -> templates.validateSelection(technician, templateId));
        assertEquals(HttpStatus.BAD_REQUEST, assertThrows(CustomException.class,
                () -> templates.validateSelection(technician, null)).getHttpStatus());
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> templates.validateSelection(otherAdmin, templateId)).getHttpStatus());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> templates.save(technician, null, definition())).getHttpStatus());
        assertEquals(HttpStatus.CONFLICT, assertThrows(CustomException.class,
                () -> templates.delete(admin, templateId)).getHttpStatus());
    }

    @Test
    void stalePreferenceEditsDoNotOverwriteTemplateRequirement() {
        User admin = user("template-policy-admin", RoleCode.ADMIN, company("Template policy company"));
        templates.save(admin, null, definition());
        GeneralPreferences stalePreferences = admin.getCompany().getCompanySettings().getGeneralPreferences();
        Long preferencesId = stalePreferences.getId();
        assertFalse(stalePreferences.isWorkOrderTemplateRequired());
        entityManager.flush();
        entityManager.clear();

        assertTrue(templates.setRequired(admin, true).required());
        stalePreferences.setAutoAssignWorkOrders(true);
        entityManager.merge(stalePreferences);
        entityManager.flush();
        entityManager.clear();

        GeneralPreferences savedPreferences = entityManager.find(GeneralPreferences.class, preferencesId);
        assertTrue(savedPreferences.isAutoAssignWorkOrders());
        assertTrue(savedPreferences.isWorkOrderTemplateRequired());
    }

    @Test
    void removesLastTemplateWhenRequirementIsOff() {
        User admin = user("delete-template-admin", RoleCode.ADMIN, company("Delete template company"));
        var stored = templates.save(admin, null, definition()).templates().get(0);
        templates.setRequired(admin, true);
        assertFalse(templates.setRequired(admin, false).required());
        templates.delete(admin, stored.id());
        entityManager.flush();
        entityManager.clear();
        assertTrue(templates.list(admin).templates().isEmpty());
        assertEquals(HttpStatus.CONFLICT, assertThrows(CustomException.class,
                () -> templates.setRequired(admin, true)).getHttpStatus());
    }

    @Test
    void createsFreshTasksAndPartLinesForEachOrder() {
        User admin = user("apply-template-admin", RoleCode.ADMIN, company("Apply template company"));
        Part part = new Part();
        part.setName("Pump seal");
        part.setCompany(admin.getCompany());
        part.setQuantity(10);
        entityManager.persist(part);
        var plannedPart = new PlannedPart(part.getId(), 2);
        var definition = definition();
        var template = templates.save(admin, null, new WorkOrderTemplateDTO(definition.name(),
                definition.title(), definition.description(), definition.priority(), definition.tasks(),
                List.of(plannedPart))).templates().get(0);
        templates.setRequired(admin, true);
        Helper.setCurrentUser(admin);

        Asset asset = asset(admin.getCompany());
        var assignedOrder = templateOrder(template.id(), plannedPart);
        assignedOrder.setTemplateTasks(List.of(new TemplateCreationTask(
                "Inspect seal", TaskType.MULTIPLE, List.of("Dry", "Leaking"), admin.getId(), asset.getId())));
        WorkOrder first = workOrders.createByUser(assignedOrder, admin);
        WorkOrder second = workOrders.createByUser(templateOrder(template.id(), plannedPart), admin);
        entityManager.flush();
        entityManager.clear();

        var firstTask = tasks.findByWorkOrder_IdOrderByCreatedAtAsc(first.getId()).get(0);
        var secondTask = tasks.findByWorkOrder_IdOrderByCreatedAtAsc(second.getId()).get(0);
        var firstPart = partQuantities.findByWorkOrder_Id(first.getId()).iterator().next();
        var secondPart = partQuantities.findByWorkOrder_Id(second.getId()).iterator().next();
        assertEquals(Status.OPEN, first.getStatus());
        assertNull(first.getCompletedBy());
        assertNull(first.getCompletedOn());
        assertEquals(admin.getId(), firstTask.getTaskBase().getUser().getId());
        assertEquals(asset.getId(), firstTask.getTaskBase().getAsset().getId());
        assertNull(secondTask.getTaskBase().getUser());
        assertNull(secondTask.getTaskBase().getAsset());
        assertNotEquals(firstTask.getId(), secondTask.getId());
        assertNotEquals(firstTask.getTaskBase().getId(), secondTask.getTaskBase().getId());
        assertNotEquals(firstPart.getId(), secondPart.getId());
        assertEquals(2, firstPart.getQuantity());
        assertEquals(6, entityManager.find(Part.class, part.getId()).getQuantity());
    }

    @Test
    void rejectsTaskAssignmentsFromAnotherCompanyBeforeSaving() {
        User admin = user("assignment-admin", RoleCode.ADMIN, company("Assignment company"));
        Company foreignCompany = company("Foreign assignment company");
        User foreignUser = user("foreign-assignee", RoleCode.ADMIN, foreignCompany);
        Asset foreignAsset = asset(foreignCompany);
        var template = templates.save(admin, null, definition()).templates().get(0);
        Helper.setCurrentUser(admin);
        var order = new WorkOrderPostDTO();
        order.setTitle("Foreign assignment must not save");
        order.setTemplateId(template.id());
        var task = definition().tasks().get(0);
        Long workOrderCount = entityManager.createQuery("select count(wo) from WorkOrder wo", Long.class)
                .getSingleResult();

        order.setTemplateTasks(List.of(new TemplateCreationTask(
                task.label(), task.taskType(), task.options(), foreignUser.getId(), null)));
        assertEquals(HttpStatus.NOT_FOUND,
                assertThrows(CustomException.class, () -> workOrders.createByUser(order, admin)).getHttpStatus());

        order.setTemplateTasks(List.of(new TemplateCreationTask(
                task.label(), task.taskType(), task.options(), null, foreignAsset.getId())));
        assertEquals(HttpStatus.NOT_FOUND,
                assertThrows(CustomException.class, () -> workOrders.createByUser(order, admin)).getHttpStatus());
        assertEquals(workOrderCount, entityManager.createQuery("select count(wo) from WorkOrder wo", Long.class)
                .getSingleResult());
    }

    private Asset asset(Company company) {
        Asset asset = new Asset();
        asset.setName("Inspection pump");
        asset.setCompany(company);
        entityManager.persist(asset);
        return asset;
    }

    private WorkOrderPostDTO templateOrder(Long templateId, PlannedPart plannedPart) {
        var workOrder = new WorkOrderPostDTO();
        workOrder.setTitle("Pump inspection");
        workOrder.setStatus(Status.COMPLETE);
        workOrder.setTemplateId(templateId);
        var task = definition().tasks().get(0);
        workOrder.setTemplateTasks(List.of(new TemplateCreationTask(
                task.label(), task.taskType(), task.options(), null, null)));
        workOrder.setPlannedParts(List.of(plannedPart));
        return workOrder;
    }

    private WorkOrderTemplateDTO definition() {
        return new WorkOrderTemplateDTO("Inspection", "Inspect pump", "Record findings", Priority.HIGH,
                List.of(new TemplateTask("Inspect seal", TaskType.MULTIPLE, List.of("Dry", "Leaking"))), List.of());
    }

    private Company company(String name) {
        var plan = SubscriptionPlan.builder().name(name).monthlyCostPerUser(10.0)
                .yearlyCostPerUser(100.0).features(new HashSet<>()).build();
        entityManager.persist(plan);
        var subscription = Subscription.builder().usersCount(5).subscriptionPlan(plan).build();
        entityManager.persist(subscription);
        var company = new Company(name, 10, subscription);
        entityManager.persist(company);
        return company;
    }

    private User user(String username, RoleCode roleCode, Company company) {
        var role = Role.builder().name(username).code(roleCode).roleType(RoleType.ROLE_CLIENT)
                .companySettings(company.getCompanySettings())
                .createPermissions(Set.of(PermissionEntity.WORK_ORDERS)).build();
        entityManager.persist(role);
        User user = new User();
        user.setUsername(username);
        user.setEmail(username + "@example.test");
        user.setFirstName("Test");
        user.setLastName("User");
        user.setPassword("unused");
        user.setCompany(company);
        user.setRole(role);
        user.setEnabled(true);
        user.setUserSettings(new UserSettings());
        entityManager.persist(user);
        entityManager.flush();
        return user;
    }
}
