package com.grash.service;

import com.grash.advancedsearch.FilterField;
import com.grash.advancedsearch.SearchCriteria;
import com.grash.dto.CalendarEvent;
import com.grash.dto.DateRange;
import com.grash.dto.WorkOrderChangeStatusDTO;
import com.grash.dto.WorkOrderTimerRun;
import com.grash.dto.WorkOrderBaseMiniDTO;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.dto.license.LicenseEntitlement;
import com.grash.dto.workOrder.WorkOrderPatchDTO;
import com.grash.dto.workOrder.WorkOrderPostDTO;
import com.grash.dto.imports.WorkOrderImportDTO;
import com.grash.exception.CustomException;
import com.grash.factory.MailServiceFactory;
import com.grash.mapper.PreventiveMaintenanceMapper;
import com.grash.mapper.WorkOrderMapper;
import com.grash.model.*;
import com.grash.model.Currency;
import com.grash.model.enums.*;
import com.grash.model.enums.webhook.WOField;
import com.grash.model.enums.webhook.WebhookEvent;
import com.grash.repository.FileRepository;
import com.grash.repository.WorkOrderRepository;
import com.grash.utils.Consts;
import com.grash.utils.PdfReportUtils;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.*;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.MessageSource;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.util.Pair;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;
import java.lang.reflect.Method;
import java.util.*;
import java.util.concurrent.TimeUnit;

import com.grash.dto.ReportConfig;
import com.grash.dto.workOrder.WorkOrderSendReportDTO;
import com.grash.factory.StorageServiceFactory;
import com.grash.service.StorageService;
import com.grash.service.BrandingService;
import com.grash.service.WorkOrderHistoryService;
import org.springframework.data.jpa.domain.Specification;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class WorkOrderServiceTest {

    @InjectMocks
    private WorkOrderService workOrderService;

    @Mock
    private WorkOrderRepository workOrderRepository;
    @Mock
    private TeamService teamService;
    @Mock
    private AssetService assetService;
    @Mock
    private LaborService laborService;
    @Mock
    private AdditionalCostService additionalCostService;
    @Mock
    private PartQuantityService partQuantityService;
    @Mock
    private NotificationService notificationService;
    @Mock
    private WorkOrderMapper workOrderMapper;
    @Mock
    private EntityManager em;
    @Mock
    private MailServiceFactory mailServiceFactory;
    @Mock
    private MailService mailService;
    @Mock
    private WorkflowService workflowService;
    @Mock
    private MessageSource messageSource;
    @Mock
    private CustomSequenceService customSequenceService;
    @Mock
    private LicenseService licenseService;
    @Mock
    private UserService userService;
    @Mock
    private CompanyService companyService;
    @Mock
    private WebhookDispatchService webhookDispatchService;
    @Mock
    private CustomFieldValueService customFieldValueService;
    @Mock
    private ReviewEligibilityService reviewEligibilityService;
    @Mock
    private IntercomService intercomService;
    @Mock
    private TaskService taskService;
    @Mock
    private RelationService relationService;
    @Mock
    private CommentService commentService;
    @Mock
    private ScheduleService scheduleService;
    @Mock
    private PreventiveMaintenanceService preventiveMaintenanceService;
    @Mock
    private PreventiveMaintenanceMapper preventiveMaintenanceMapper;
    @Mock
    private CustomerService customerService;
    @Mock
    private LocationService locationService;
    @Mock
    private WorkOrderCategoryService workOrderCategoryService;
    @Mock
    private StorageServiceFactory storageServiceFactory;
    @Mock
    private StorageService storageService;
    @Mock
    private org.thymeleaf.spring6.SpringTemplateEngine thymeleafTemplateEngine;
    @Mock
    private BrandingService brandingService;
    @Mock
    private LocationFilterService locationFilterService;
    @Mock
    private WorkOrderHistoryService workOrderHistoryService;
    @Mock
    private org.springframework.core.env.Environment environment;
    @Mock
    private FileRepository fileRepository;

    private Company company;
    private User user;
    private Role role;
    private Subscription subscription;
    private SubscriptionPlan subscriptionPlan;
    private CompanySettings companySettings;
    private GeneralPreferences generalPreferences;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(workOrderService, "frontendUrl", "http://localhost:3000");
        ReflectionTestUtils.setField(workOrderService, "laborService", laborService);
        ReflectionTestUtils.setField(workOrderService, "webhookDispatchService", webhookDispatchService);
        ReflectionTestUtils.setField(workOrderService, "workflowService", workflowService);
        ReflectionTestUtils.setField(workOrderService, "additionalCostService", additionalCostService);
        ReflectionTestUtils.setField(workOrderService, "partQuantityService", partQuantityService);
        ReflectionTestUtils.setField(workOrderService, "taskService", taskService);
        ReflectionTestUtils.setField(workOrderService, "relationService", relationService);
        ReflectionTestUtils.setField(workOrderService, "commentService", commentService);
        ReflectionTestUtils.setField(workOrderService, "scheduleService", scheduleService);
        ReflectionTestUtils.setField(workOrderService, "preventiveMaintenanceService", preventiveMaintenanceService);
        ReflectionTestUtils.setField(workOrderService, "preventiveMaintenanceMapper", preventiveMaintenanceMapper);
        ReflectionTestUtils.setField(workOrderService, "customerService", customerService);
        ReflectionTestUtils.setField(workOrderService, "locationService", locationService);
        ReflectionTestUtils.setField(workOrderService, "workOrderCategoryService", workOrderCategoryService);
        ReflectionTestUtils.setField(workOrderService, "storageServiceFactory", storageServiceFactory);
        ReflectionTestUtils.setField(workOrderService, "thymeleafTemplateEngine", thymeleafTemplateEngine);
        ReflectionTestUtils.setField(workOrderService, "brandingService", brandingService);
        ReflectionTestUtils.setField(workOrderService, "workOrderHistoryService", workOrderHistoryService);
        ReflectionTestUtils.setField(workOrderService, "environment", environment);
        ReflectionTestUtils.setField(workOrderService, "fileService", new FileService(
                fileRepository, storageServiceFactory, null, licenseService, null, null));

        subscriptionPlan = SubscriptionPlan.builder()
                .id(1L)
                .name("Pro")
                .features(new HashSet<>(Arrays.asList(PlanFeatures.SIGNATURE, PlanFeatures.WEBHOOK)))
                .build();
        subscription = Subscription.builder()
                .id(1L)
                .subscriptionPlan(subscriptionPlan)
                .build();
        companySettings = new CompanySettings();
        companySettings.setId(1L);
        generalPreferences = new GeneralPreferences(companySettings);
        Currency currency = new Currency();
        currency.setId(1L);
        currency.setCode("$");
        currency.setName("USD");
        generalPreferences.setCurrency(currency);
        companySettings.setGeneralPreferences(generalPreferences);
        company = new Company("TestCo", 10, subscription);
        company.setId(1L);
        company.setCompanySettings(companySettings);

        role = Role.builder()
                .id(1L)
                .name("Admin")
                .roleType(RoleType.ROLE_CLIENT)
                .code(RoleCode.ADMIN)
                .createPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.WORK_ORDERS)))
                .viewPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.WORK_ORDERS)))
                .viewOtherPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.WORK_ORDERS)))
                .editOtherPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.WORK_ORDERS)))
                .deleteOtherPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.WORK_ORDERS)))
                .build();

        user = new User();
        user.setId(1L);
        user.setFirstName("John");
        user.setLastName("Doe");
        user.setEmail("john@test.com");
        user.setRole(role);
        user.setCompany(company);
        user.setEnabled(true);
        user.setSuperAccountRelations(new ArrayList<>());
        user.setUserSettings(new UserSettings());
    }

    // ─── Helper methods ───────────────────────────────────────────────

    private WorkOrder buildWorkOrder(Long id) {
        WorkOrder wo = new WorkOrder();
        wo.setId(id);
        wo.setTitle("Test WO");
        wo.setDescription("desc");
        wo.setPriority(Priority.NONE);
        wo.setEstimatedDuration(1.0);
        wo.setStatus(Status.OPEN);
        wo.setCompany(company);
        wo.setCreatedBy(user.getId());
        wo.setAssignedTo(new ArrayList<>());
        wo.setCustomers(new ArrayList<>());
        wo.setFiles(new ArrayList<>());
        return wo;
    }

    private Asset buildAsset(Long id) {
        Asset a = new Asset();
        a.setId(id);
        a.setName("Asset");
        a.setCompany(company);
        return a;
    }

    private User buildUser(Long id) {
        User u = new User();
        u.setId(id);
        u.setFirstName("U" + id);
        u.setLastName("L" + id);
        u.setEmail("u" + id + "@test.com");
        u.setRole(role);
        u.setCompany(company);
        u.setEnabled(true);
        u.setUserSettings(new UserSettings());
        return u;
    }

    private WorkOrderCategory buildCategory(Long id, String name) {
        WorkOrderCategory cat = new WorkOrderCategory();
        cat.setId(id);
        cat.setName(name);
        return cat;
    }

    private Location buildLocation(Long id) {
        Location loc = new Location();
        loc.setId(id);
        loc.setName("Loc");
        loc.setCompany(company);
        return loc;
    }

    private Team buildTeam(Long id) {
        Team team = new Team();
        team.setId(id);
        team.setName("Team");
        team.setCompany(company);
        team.setUsers(new ArrayList<>());
        return team;
    }

    private Customer buildCustomer(Long id) {
        Customer c = new Customer();
        c.setId(id);
        c.setName("Cust" + id);
        c.setCompany(company);
        c.setEmail("cust" + id + "@test.com");
        return c;
    }

    private Collection<WOField> detectChangedFields(WorkOrder original, WorkOrder updated) {
        return workOrderService.detectChangedFieldsFromEntity(original, updated);
    }

    private Collection<WOField> detectPatchDTO(WorkOrder original, WorkOrderPatchDTO patch) {
        return workOrderService.detectPatchDTOChangedFields(original, patch);
    }

    @Nested
    class DetectPatchDTOChangedFields {

        private WorkOrder original;

        @BeforeEach
        void initOriginal() {
            original = buildWorkOrder(1L);
            original.setAsset(buildAsset(10L));
            original.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            original.setCategory(buildCategory(30L, "Cat"));
            original.setDescription("original desc");
            original.setDueDate(new Date(1000));
            original.setEstimatedDuration(2.0);
            original.setLocation(buildLocation(40L));
            original.setPriority(Priority.LOW);
            original.setTitle("original title");
            original.setTeam(buildTeam(50L));
            original.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
        }

        @Test
        void assetChanged() {
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setAsset(buildAsset(99L));
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            patch.setCategory(buildCategory(30L, "Cat"));
            patch.setDescription("original desc");
            patch.setDueDate(new Date(1000));
            patch.setEstimatedDuration(2.0);
            patch.setLocation(buildLocation(40L));
            patch.setPriority(Priority.LOW);
            patch.setTitle("original title");
            patch.setTeam(buildTeam(50L));
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertTrue(result.contains(WOField.ASSET));
        }

        @Test
        void assetUnchanged() {
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setAsset(buildAsset(10L));
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            patch.setCategory(buildCategory(30L, "Cat"));
            patch.setDescription("original desc");
            patch.setDueDate(new Date(1000));
            patch.setEstimatedDuration(2.0);
            patch.setLocation(buildLocation(40L));
            patch.setPriority(Priority.LOW);
            patch.setTitle("original title");
            patch.setTeam(buildTeam(50L));
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertFalse(result.contains(WOField.ASSET));
        }

        @Test
        void assetNullOnPatch() {
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setAsset(null);
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            patch.setCategory(buildCategory(30L, "Cat"));
            patch.setDescription("original desc");
            patch.setDueDate(new Date(1000));
            patch.setEstimatedDuration(2.0);
            patch.setLocation(buildLocation(40L));
            patch.setPriority(Priority.LOW);
            patch.setTitle("original title");
            patch.setTeam(buildTeam(50L));
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertTrue(result.contains(WOField.ASSET));
        }

        @Test
        void assetNullOnBothSides() {
            original.setAsset(null);
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setAsset(null);
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            patch.setCategory(buildCategory(30L, "Cat"));
            patch.setDescription("original desc");
            patch.setDueDate(new Date(1000));
            patch.setEstimatedDuration(2.0);
            patch.setLocation(buildLocation(40L));
            patch.setPriority(Priority.LOW);
            patch.setTitle("original title");
            patch.setTeam(buildTeam(50L));
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertFalse(result.contains(WOField.ASSET));
        }

        @Test
        void assigneesChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L), buildUser(21L))));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertTrue(result.contains(WOField.ASSIGNEES));
        }

        @Test
        void assigneesUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertFalse(result.contains(WOField.ASSIGNEES));
        }

        @Test
        void assigneesNullOnPatchNullOnOriginal() {
            original.setAssignedTo(null);
            WorkOrderPatchDTO patch = basePatch();
            patch.setAssignedTo(null);
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertFalse(result.contains(WOField.ASSIGNEES));
        }

        @Test
        void assigneesNullOnOneSide() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setAssignedTo(null);
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertTrue(result.contains(WOField.ASSIGNEES));
        }

        @Test
        void categoryChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setCategory(buildCategory(99L, "New"));
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertTrue(result.contains(WOField.CATEGORY));
        }

        @Test
        void categoryUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setCategory(buildCategory(30L, "Cat"));
            assertFalse(detectPatchDTO(original, patch).contains(WOField.CATEGORY));
        }

        @Test
        void categoryNullOnOneSide() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setCategory(null);
            assertTrue(detectPatchDTO(original, patch).contains(WOField.CATEGORY));
        }

        @Test
        void descriptionChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setDescription("new desc");
            assertTrue(detectPatchDTO(original, patch).contains(WOField.DESCRIPTION));
        }

        @Test
        void descriptionUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setDescription("original desc");
            assertFalse(detectPatchDTO(original, patch).contains(WOField.DESCRIPTION));
        }

        @Test
        void descriptionNullOnOneSide() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setDescription(null);
            assertTrue(detectPatchDTO(original, patch).contains(WOField.DESCRIPTION));
        }

        @Test
        void dueDateChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setDueDate(new Date(2000));
            assertTrue(detectPatchDTO(original, patch).contains(WOField.DUE_DATE));
        }

        @Test
        void dueDateUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setDueDate(new Date(1000));
            assertFalse(detectPatchDTO(original, patch).contains(WOField.DUE_DATE));
        }

        @Test
        void estimatedDurationChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setEstimatedDuration(5.0);
            assertTrue(detectPatchDTO(original, patch).contains(WOField.ESTIMATED_DURATION));
        }

        @Test
        void estimatedDurationUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setEstimatedDuration(2.0);
            assertFalse(detectPatchDTO(original, patch).contains(WOField.ESTIMATED_DURATION));
        }

        @Test
        void locationChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setLocation(buildLocation(99L));
            assertTrue(detectPatchDTO(original, patch).contains(WOField.LOCATION));
        }

        @Test
        void locationUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setLocation(buildLocation(40L));
            assertFalse(detectPatchDTO(original, patch).contains(WOField.LOCATION));
        }

        @Test
        void locationNullOnBothSides() {
            original.setLocation(null);
            WorkOrderPatchDTO patch = basePatch();
            patch.setLocation(null);
            assertFalse(detectPatchDTO(original, patch).contains(WOField.LOCATION));
        }

        @Test
        void priorityChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setPriority(Priority.HIGH);
            assertTrue(detectPatchDTO(original, patch).contains(WOField.PRIORITY));
        }

        @Test
        void priorityUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setPriority(Priority.LOW);
            assertFalse(detectPatchDTO(original, patch).contains(WOField.PRIORITY));
        }

        @Test
        void titleChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setTitle("new title");
            assertTrue(detectPatchDTO(original, patch).contains(WOField.TITLE));
        }

        @Test
        void titleUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setTitle("original title");
            assertFalse(detectPatchDTO(original, patch).contains(WOField.TITLE));
        }

        @Test
        void teamChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setTeam(buildTeam(99L));
            assertTrue(detectPatchDTO(original, patch).contains(WOField.TEAM));
        }

        @Test
        void teamUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setTeam(buildTeam(50L));
            assertFalse(detectPatchDTO(original, patch).contains(WOField.TEAM));
        }

        @Test
        void teamNullOnBothSides() {
            original.setTeam(null);
            WorkOrderPatchDTO patch = basePatch();
            patch.setTeam(null);
            assertFalse(detectPatchDTO(original, patch).contains(WOField.TEAM));
        }

        @Test
        void customersChanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L), buildCustomer(61L))));
            assertTrue(detectPatchDTO(original, patch).contains(WOField.CUSTOMERS));
        }

        @Test
        void customersUnchanged() {
            WorkOrderPatchDTO patch = basePatch();
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            assertFalse(detectPatchDTO(original, patch).contains(WOField.CUSTOMERS));
        }

        @Test
        void customersDifferentOrderSameElements() {
            Customer c1 = buildCustomer(60L);
            Customer c2 = buildCustomer(61L);
            original.setCustomers(new ArrayList<>(List.of(c1, c2)));
            WorkOrderPatchDTO patch = basePatch();
            patch.setCustomers(new ArrayList<>(List.of(c2, c1)));
            assertFalse(detectPatchDTO(original, patch).contains(WOField.CUSTOMERS));
        }

        @Test
        void multipleFieldsChanged() {
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setTitle("new title");
            patch.setDescription("new desc");
            patch.setPriority(Priority.HIGH);
            patch.setAsset(null);
            patch.setCategory(null);
            patch.setDueDate(null);
            patch.setEstimatedDuration(0);
            patch.setLocation(null);
            patch.setTeam(null);
            patch.setAssignedTo(new ArrayList<>());
            patch.setCustomers(new ArrayList<>());
            Collection<WOField> result = detectPatchDTO(original, patch);
            assertTrue(result.contains(WOField.TITLE));
            assertTrue(result.contains(WOField.DESCRIPTION));
            assertTrue(result.contains(WOField.PRIORITY));
            assertTrue(result.contains(WOField.ASSET));
            assertTrue(result.contains(WOField.CATEGORY));
            assertTrue(result.contains(WOField.DUE_DATE));
            assertTrue(result.contains(WOField.LOCATION));
            assertTrue(result.contains(WOField.TEAM));
            assertTrue(result.contains(WOField.CUSTOMERS));
        }

        private WorkOrderPatchDTO basePatch() {
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setAsset(buildAsset(10L));
            patch.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            patch.setCategory(buildCategory(30L, "Cat"));
            patch.setDescription("original desc");
            patch.setDueDate(new Date(1000));
            patch.setEstimatedDuration(2.0);
            patch.setLocation(buildLocation(40L));
            patch.setPriority(Priority.LOW);
            patch.setTitle("original title");
            patch.setTeam(buildTeam(50L));
            patch.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            return patch;
        }
    }

    @Nested
    class DetectChangedFieldsFromEntity {

        @Test
        void assetChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAsset(buildAsset(10L));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAsset(buildAsset(99L));
            assertTrue(detectChangedFields(original, updated).contains(WOField.ASSET));
        }

        @Test
        void assetUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAsset(buildAsset(10L));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAsset(buildAsset(10L));
            assertFalse(detectChangedFields(original, updated).contains(WOField.ASSET));
        }

        @Test
        void assetNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAsset(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAsset(buildAsset(10L));
            assertTrue(detectChangedFields(original, updated).contains(WOField.ASSET));
        }

        @Test
        void assetNullOnBothSides() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAsset(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAsset(null);
            assertFalse(detectChangedFields(original, updated).contains(WOField.ASSET));
        }

        @Test
        void assigneesChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAssignedTo(new ArrayList<>(List.of(buildUser(20L), buildUser(21L))));
            assertTrue(detectChangedFields(original, updated).contains(WOField.ASSIGNEES));
        }

        @Test
        void assigneesUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            assertFalse(detectChangedFields(original, updated).contains(WOField.ASSIGNEES));
        }

        @Test
        void categoryChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCategory(buildCategory(30L, "A"));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCategory(buildCategory(31L, "B"));
            assertTrue(detectChangedFields(original, updated).contains(WOField.CATEGORY));
        }

        @Test
        void categoryNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCategory(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCategory(buildCategory(30L, "A"));
            assertTrue(detectChangedFields(original, updated).contains(WOField.CATEGORY));
        }

        @Test
        void descriptionChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setDescription("old");
            WorkOrder updated = buildWorkOrder(1L);
            updated.setDescription("new");
            assertTrue(detectChangedFields(original, updated).contains(WOField.DESCRIPTION));
        }

        @Test
        void dueDateChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setDueDate(new Date(1000));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setDueDate(new Date(2000));
            assertTrue(detectChangedFields(original, updated).contains(WOField.DUE_DATE));
        }

        @Test
        void estimatedDurationChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setEstimatedDuration(1.0);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setEstimatedDuration(2.0);
            assertTrue(detectChangedFields(original, updated).contains(WOField.ESTIMATED_DURATION));
        }

        @Test
        void locationChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setLocation(buildLocation(40L));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setLocation(buildLocation(41L));
            assertTrue(detectChangedFields(original, updated).contains(WOField.LOCATION));
        }

        @Test
        void priorityChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setPriority(Priority.LOW);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setPriority(Priority.HIGH);
            assertTrue(detectChangedFields(original, updated).contains(WOField.PRIORITY));
        }

        @Test
        void titleChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTitle("old");
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTitle("new");
            assertTrue(detectChangedFields(original, updated).contains(WOField.TITLE));
        }

        @Test
        void teamChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTeam(buildTeam(50L));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTeam(buildTeam(51L));
            assertTrue(detectChangedFields(original, updated).contains(WOField.TEAM));
        }

        @Test
        void statusChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setStatus(Status.OPEN);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setStatus(Status.COMPLETE);
            assertTrue(detectChangedFields(original, updated).contains(WOField.STATUS));
        }

        @Test
        void statusUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setStatus(Status.OPEN);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setStatus(Status.OPEN);
            assertFalse(detectChangedFields(original, updated).contains(WOField.STATUS));
        }

        @Test
        void customersChanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCustomers(new ArrayList<>(List.of(buildCustomer(61L))));
            assertTrue(detectChangedFields(original, updated).contains(WOField.CUSTOMERS));
        }

        @Test
        void customersNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCustomers(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCustomers(new ArrayList<>());
            assertTrue(detectChangedFields(original, updated).contains(WOField.CUSTOMERS));
        }

        @Test
        void categoryUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCategory(buildCategory(30L, "Cat"));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCategory(buildCategory(30L, "Cat"));
            assertFalse(detectChangedFields(original, updated).contains(WOField.CATEGORY));
        }

        @Test
        void categoryNullOnBothSides() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCategory(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCategory(null);
            assertFalse(detectChangedFields(original, updated).contains(WOField.CATEGORY));
        }

        @Test
        void descriptionUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setDescription("same");
            WorkOrder updated = buildWorkOrder(1L);
            updated.setDescription("same");
            assertFalse(detectChangedFields(original, updated).contains(WOField.DESCRIPTION));
        }

        @Test
        void descriptionNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setDescription(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setDescription("new");
            assertTrue(detectChangedFields(original, updated).contains(WOField.DESCRIPTION));
        }

        @Test
        void dueDateUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setDueDate(new Date(1000));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setDueDate(new Date(1000));
            assertFalse(detectChangedFields(original, updated).contains(WOField.DUE_DATE));
        }

        @Test
        void dueDateNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setDueDate(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setDueDate(new Date(1000));
            assertTrue(detectChangedFields(original, updated).contains(WOField.DUE_DATE));
        }

        @Test
        void estimatedDurationUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setEstimatedDuration(2.0);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setEstimatedDuration(2.0);
            assertFalse(detectChangedFields(original, updated).contains(WOField.ESTIMATED_DURATION));
        }

        @Test
        void estimatedDurationNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setEstimatedDuration(0);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setEstimatedDuration(2.0);
            assertTrue(detectChangedFields(original, updated).contains(WOField.ESTIMATED_DURATION));
        }

        @Test
        void locationUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setLocation(buildLocation(40L));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setLocation(buildLocation(40L));
            assertFalse(detectChangedFields(original, updated).contains(WOField.LOCATION));
        }

        @Test
        void locationNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setLocation(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setLocation(buildLocation(40L));
            assertTrue(detectChangedFields(original, updated).contains(WOField.LOCATION));
        }

        @Test
        void locationNullOnBothSides() {
            WorkOrder original = buildWorkOrder(1L);
            original.setLocation(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setLocation(null);
            assertFalse(detectChangedFields(original, updated).contains(WOField.LOCATION));
        }

        @Test
        void priorityUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setPriority(Priority.LOW);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setPriority(Priority.LOW);
            assertFalse(detectChangedFields(original, updated).contains(WOField.PRIORITY));
        }

        @Test
        void titleUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTitle("same");
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTitle("same");
            assertFalse(detectChangedFields(original, updated).contains(WOField.TITLE));
        }

        @Test
        void titleNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTitle(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTitle("new");
            assertTrue(detectChangedFields(original, updated).contains(WOField.TITLE));
        }

        @Test
        void teamUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTeam(buildTeam(50L));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTeam(buildTeam(50L));
            assertFalse(detectChangedFields(original, updated).contains(WOField.TEAM));
        }

        @Test
        void teamNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTeam(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTeam(buildTeam(50L));
            assertTrue(detectChangedFields(original, updated).contains(WOField.TEAM));
        }

        @Test
        void teamNullOnBothSides() {
            WorkOrder original = buildWorkOrder(1L);
            original.setTeam(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setTeam(null);
            assertFalse(detectChangedFields(original, updated).contains(WOField.TEAM));
        }

        @Test
        void customersUnchanged() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            assertFalse(detectChangedFields(original, updated).contains(WOField.CUSTOMERS));
        }

        @Test
        void customersNullOnBothSides() {
            WorkOrder original = buildWorkOrder(1L);
            original.setCustomers(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCustomers(null);
            assertFalse(detectChangedFields(original, updated).contains(WOField.CUSTOMERS));
        }

        @Test
        void customersDifferentOrderSameElements() {
            Customer c1 = buildCustomer(60L);
            Customer c2 = buildCustomer(61L);
            WorkOrder original = buildWorkOrder(1L);
            original.setCustomers(new ArrayList<>(List.of(c1, c2)));
            WorkOrder updated = buildWorkOrder(1L);
            updated.setCustomers(new ArrayList<>(List.of(c2, c1)));
            assertFalse(detectChangedFields(original, updated).contains(WOField.CUSTOMERS));
        }

        @Test
        void assigneesNullOnOneSide() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAssignedTo(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            assertTrue(detectChangedFields(original, updated).contains(WOField.ASSIGNEES));
        }

        @Test
        void assigneesNullOnBothSides() {
            WorkOrder original = buildWorkOrder(1L);
            original.setAssignedTo(null);
            WorkOrder updated = buildWorkOrder(1L);
            updated.setAssignedTo(null);
            assertFalse(detectChangedFields(original, updated).contains(WOField.ASSIGNEES));
        }
    }

    @Nested
    class CollectionsMatch {

        private final java.util.function.Function<User, Long> idExtractor = User::getId;

        @Test
        void bothNull() {
            assertTrue(workOrderService.collectionsMatch(null, null, idExtractor));
        }

        @Test
        void firstNullSecondEmpty() {
            assertFalse(workOrderService.collectionsMatch(null, new ArrayList<>(), idExtractor));
        }

        @Test
        void firstEmptySecondNull() {
            assertFalse(workOrderService.collectionsMatch(new ArrayList<>(), null, idExtractor));
        }

        @Test
        void sameElementsDifferentOrder() {
            User u1 = buildUser(1L);
            User u2 = buildUser(2L);
            List<User> a = List.of(u1, u2);
            List<User> b = List.of(u2, u1);
            assertTrue(workOrderService.collectionsMatch(a, b, idExtractor));
        }

        @Test
        void differentSizes() {
            List<User> a = List.of(buildUser(1L));
            List<User> b = List.of(buildUser(1L), buildUser(2L));
            assertFalse(workOrderService.collectionsMatch(a, b, idExtractor));
        }

        @Test
        void sameSizeDifferentElements() {
            List<User> a = List.of(buildUser(1L));
            List<User> b = List.of(buildUser(2L));
            assertFalse(workOrderService.collectionsMatch(a, b, idExtractor));
        }

        @Test
        void singleElementMatch() {
            List<User> a = List.of(buildUser(1L));
            List<User> b = List.of(buildUser(1L));
            assertTrue(workOrderService.collectionsMatch(a, b, idExtractor));
        }
    }

    @Nested
    class CheckUsageBasedLimit {

        @Test
        void underLimit_noException() {
            when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(false);
            when(workOrderRepository.hasMoreActiveThan(eq(1L),
                    eq((long) (Consts.usageBasedFreeLimits.get(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS) - 1)))).thenReturn(false);
            assertDoesNotThrow(() -> workOrderService.checkUsageBasedLimit(company));
        }

        @Test
        void atLimit_throwsForbidden() {
            when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(false);
            when(workOrderRepository.hasMoreActiveThan(eq(1L),
                    eq((long) (Consts.usageBasedFreeLimits.get(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS) - 1)))).thenReturn(true);
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.checkUsageBasedLimit(company));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void entitlementPresent_bypassesLimit() {
            when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            assertDoesNotThrow(() -> workOrderService.checkUsageBasedLimit(company));
            verify(workOrderRepository, never()).hasMoreActiveThan(anyLong(), anyLong());
        }
    }

    @Nested
    class ChangeStatus {

        private WorkOrder wo;
        private WorkOrderChangeStatusDTO dto;

        @BeforeEach
        void init() {
            wo = buildWorkOrder(1L);
            wo.setAsset(buildAsset(10L));
            wo.getAsset().setStatus(AssetStatus.DOWN);
            wo.setStatus(Status.OPEN);
            wo.setFirstTimeToReact(null);

            dto = new WorkOrderChangeStatusDTO();
            dto.setBaseRevision(0L); dto.setActiveTimerRuns(List.of()); dto.setFeedback("Completed on site");
            dto.setStatus(Status.IN_PROGRESS);
            lenient().when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
        }

        private void stubBasic() {
            lenient().when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            lenient().when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            lenient().doNothing().when(em).refresh(any());
            lenient().when(laborService.findRunningByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(licenseService.hasEntitlement(LicenseEntitlement.SIGNATURE_CAPTURE)).thenReturn(true);
            lenient().when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
        }

        @Test
        void staleConnectedStatusGuardDoesNotOverwriteTheAcceptedStatus() {
            wo.setTimerStatusRevision(2);
            var failure = assertThrows(CustomException.class, () -> workOrderService.changeStatus(dto, 1L, user, "web"));
            assertEquals("STATUS_REVISION_CONFLICT", failure.getMessage());
            assertEquals(Status.OPEN, wo.getStatus());
            verify(workOrderRepository, never()).saveAndFlush(any());
        }

        @Test
        void partialConnectedStatusGuardDoesNotUseLegacyBehavior() {
            dto.setStatus(Status.ON_HOLD);
            dto.setActiveTimerRuns(null);

            var failure = assertThrows(CustomException.class, () -> workOrderService.changeStatus(dto, 1L, user, "web"));
            assertEquals("STATUS_TIMER_RUNS_REQUIRED", failure.getMessage());
            assertEquals(Status.OPEN, wo.getStatus());
            verify(workOrderRepository, never()).saveAndFlush(any());
        }

        @Test
        void unknownRunningGenerationIsNotStoppedByAnOldPauseRequest() {
            stubBasic(); dto.setStatus(Status.ON_HOLD);
            Labor running = new Labor(); running.setId(71L); running.setLogged(true);
            running.setStatus(com.grash.model.enums.TimeStatus.RUNNING); running.setTimerRunId(UUID.randomUUID());
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(List.of(running));
            assertEquals("STATUS_TIMER_RUNS_CHANGED", assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "web")).getMessage());
            verify(laborService, never()).stopUnderWorkOrderLock(any());
        }

        @Test
        void pauseReusesItsLockedWorkOrderAndInspectedRunningTimers() {
            stubBasic();
            dto.setStatus(Status.ON_HOLD);
            Labor running = new Labor(); running.setId(71L); running.setLogged(true);
            running.setStatus(com.grash.model.enums.TimeStatus.RUNNING);
            running.setTimerRunId(UUID.randomUUID());
            dto.setActiveTimerRuns(List.of(new WorkOrderTimerRun(71L, running.getTimerRunId())));
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(List.of(running));

            workOrderService.changeStatus(dto, 1L, user, "web");

            verify(workOrderRepository).findForUpdate(1L, company.getId());
            verify(workOrderRepository, never()).findById(1L);
            verify(laborService).findRunningByWorkOrder(1L);
            verify(laborService).stopUnderWorkOrderLock(running);
        }

        @Test
        void currentClosureRequirementsUseTheExistingNonemptyTaskPredicate() {
            stubBasic(); dto.setStatus(Status.COMPLETE);
            var fields = company.getCompanySettings().getWorkOrderConfiguration().getWorkOrderFieldConfigurations();
            fields.stream().filter(field -> field.getFieldName().equals("completeTasks"))
                    .forEach(field -> field.setFieldType(com.grash.model.enums.FieldType.REQUIRED));
            var presence = mock(com.grash.repository.WorkOrderRepository.ClosurePresence.class);
            when(workOrderRepository.closurePresence(1L)).thenReturn(presence);
            when(presence.getHasUnansweredTasks()).thenReturn(true);
            assertEquals("required_tasks_on_completion", assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "web")).getMessage());
            verify(workOrderRepository, never()).saveAndFlush(any());
        }

        @Test
        void offlineDuplicateCompletionWithNewIdentityRequiresReview() {
            stubBasic(); wo.setStatus(Status.COMPLETE);
            var change = new com.grash.dto.offline.MobileOfflineStatusChange(Status.COMPLETE, 0L, "Done", null, List.of(), List.of());
            var outcome = workOrderService.applyOfflineStatus(1L, change, 0, List.of(), user, "android", UUID.randomUUID());
            assertTrue(outcome.conflict()); assertEquals("ALREADY_COMPLETED", outcome.error());
            verify(workOrderRepository, never()).saveAndFlush(any());
            verifyNoInteractions(scheduleService);
        }

        @Test
        void offlineCompletionSchedulesMaintenanceAndDefersExternalEffects() {
            stubBasic(); wo.setAsset(null);
            Schedule schedule = new Schedule(); schedule.setId(42L);
            PreventiveMaintenance pm = new PreventiveMaintenance(); pm.setId(7L); pm.setSchedule(schedule); wo.setParentPreventiveMaintenance(pm);
            when(workOrderRepository.findByParentPreventiveMaintenance_Id(eq(7L), any()))
                    .thenReturn(new PageImpl<>(List.of(wo)));
            var change = new com.grash.dto.offline.MobileOfflineStatusChange(Status.COMPLETE, 0L, "Done", null, List.of(), List.of());
            org.springframework.transaction.support.TransactionSynchronizationManager.initSynchronization();
            try {
                var outcome = workOrderService.applyOfflineStatus(1L, change, 0, List.of(), user, "android", UUID.randomUUID());
                assertNull(outcome.error()); assertEquals(Status.COMPLETE, outcome.workOrder().getStatus());
                verify(scheduleService).scheduleNextWorkOrderJobForOfflineCompletion(eq(42L), any());
                verifyNoInteractions(notificationService);
                verify(webhookDispatchService, never()).dispatchWebhook(any(), any(), any(), any(), any(), any(), any(), any(), any(), any());
                for (var callback : org.springframework.transaction.support.TransactionSynchronizationManager.getSynchronizations())
                    assertDoesNotThrow(callback::afterCommit);
                verifyNoMoreInteractions(scheduleService);
                verify(scheduleService, never()).scheduleNextWorkOrderJobAfterCompletion(anyLong(), any());
                verify(notificationService).createMultiple(anyList(), eq(true), any());
                verify(webhookDispatchService).dispatchWebhook(any(), eq(com.grash.model.enums.webhook.WebhookEvent.WORK_ORDER_CHANGE), any(), any(), any(), any(), any(), any(), any(), any());
            } finally {
                org.springframework.transaction.support.TransactionSynchronizationManager.clearSynchronization();
            }
        }

        @Test
        void reaffirmedPauseAdvancesTheExplicitDecisionRevision() {
            wo.setStatus(Status.ON_HOLD);
            wo.setTimerStatusRevision(4);
            dto.setBaseRevision(4L);
            dto.setStatus(Status.ON_HOLD);
            stubBasic();

            workOrderService.changeStatus(dto, 1L, user, "web");

            assertEquals(Status.ON_HOLD, wo.getStatus());
            assertEquals(5, wo.getTimerStatusRevision());
            assertNull(wo.getFirstTimeToReact());
            verify(workOrderRepository).saveAndFlush(argThat(saved -> saved.getTimerStatusRevision() == 5));
        }

        @Test
        void signatureWithoutLicense_throwsForbidden() {
            dto.setSignature("sig");
            when(licenseService.hasEntitlement(LicenseEntitlement.SIGNATURE_CAPTURE)).thenReturn(false);
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "ios"));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void signatureWithLicenseAndPlanFeature_proceeds() {
            stubBasic();
            dto.setSignature("data:image/png;base64,c2ln");
            assertDoesNotThrow(() -> workOrderService.changeStatus(dto, 1L, user, "ios"));
        }

        @Test
        void signatureWithEntitlementButPlanLacksFeature_throwsForbidden() {
            stubBasic();
            dto.setSignature("data:image/png;base64,c2ln");
            SubscriptionPlan planWithoutSignature = SubscriptionPlan.builder()
                    .id(2L)
                    .name("Basic")
                    .features(new HashSet<>(Collections.singletonList(PlanFeatures.WEBHOOK)))
                    .build();
            Subscription subscriptionWithoutSignature = Subscription.builder()
                    .id(2L)
                    .subscriptionPlan(planWithoutSignature)
                    .build();
            company.setSubscription(subscriptionWithoutSignature);
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "ios"));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void invalidSignatureFormat_throwsBadRequest() {
            stubBasic();
            dto.setStatus(Status.COMPLETE);
            dto.setSignature("signed=true");
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "ios"));
            assertEquals(HttpStatus.BAD_REQUEST, ex.getHttpStatus());
        }

        @Test
        void completeWithRequiredSignatureAndNoSignature_throwsBadRequest() {
            wo.setStatus(Status.IN_PROGRESS);
            wo.setRequiredSignature(true);
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "ios"));
            assertEquals(HttpStatus.BAD_REQUEST, ex.getHttpStatus());
        }

        @Test
        void completeWithRequiredSignatureAndBlankSignature_throwsBadRequest() {
            wo.setStatus(Status.IN_PROGRESS);
            wo.setRequiredSignature(true);
            dto.setStatus(Status.COMPLETE);
            dto.setSignature("   ");
            stubBasic();
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.changeStatus(dto, 1L, user, "ios"));
            assertEquals(HttpStatus.BAD_REQUEST, ex.getHttpStatus());
        }

        @Test
        void completeWithRequiredSignatureAndValidSignature_proceeds() {
            wo.setStatus(Status.IN_PROGRESS);
            wo.setRequiredSignature(true);
            dto.setStatus(Status.COMPLETE);
            dto.setSignature("data:image/png;base64,c2ln");
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());

            assertDoesNotThrow(() -> workOrderService.changeStatus(dto, 1L, user, "ios"));
        }

        @Test
        void completeWithoutRequiredSignatureAndNoSignature_proceeds() {
            wo.setStatus(Status.IN_PROGRESS);
            wo.setRequiredSignature(false);
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());

            assertDoesNotThrow(() -> workOrderService.changeStatus(dto, 1L, user, "ios"));
        }

        @Test
        void nonCompleteStatusWithRequiredSignatureAndNoSignature_proceeds() {
            wo.setStatus(Status.OPEN);
            wo.setRequiredSignature(true);
            dto.setStatus(Status.IN_PROGRESS);
            stubBasic();

            assertDoesNotThrow(() -> workOrderService.changeStatus(dto, 1L, user, "ios"));
        }

        @Test
        void transitionToComplete_setsCompletedByAndCompletedOn() {
            wo.setStatus(Status.OPEN);
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(assetService).stopDownTime(eq(10L), any());
        }

        @Test
        void transitionToComplete_skipsDownTimeIfOtherIncompleteWOSharesAsset() {
            wo.setStatus(Status.OPEN);
            dto.setStatus(Status.COMPLETE);
            WorkOrder otherWO = buildWorkOrder(2L);
            otherWO.setAsset(buildAsset(10L));
            otherWO.setStatus(Status.IN_PROGRESS);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(List.of(wo, otherWO));
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(assetService, never()).stopDownTime(anyLong(), any());
        }

        @Test
        void transitionToComplete_assetNotDown_doesNotStopDownTime() {
            wo.setStatus(Status.OPEN);
            wo.getAsset().setStatus(AssetStatus.OPERATIONAL);
            dto.setStatus(Status.COMPLETE);
            stubBasic();

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(assetService, never()).stopDownTime(anyLong(), any());
        }

        @Test
        void transitionToComplete_assetInNonDownStatus_keepsStatus() {
            wo.setStatus(Status.OPEN);
            wo.getAsset().setStatus(AssetStatus.STANDBY);
            dto.setStatus(Status.COMPLETE);
            stubBasic();

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(assetService, never()).stopDownTime(anyLong(), any());
            assertEquals(AssetStatus.STANDBY, wo.getAsset().getStatus());
        }

        @Test
        void laborAutoStop_skippedWhenInProgress() {
            dto.setStatus(Status.IN_PROGRESS);
            stubBasic();
            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(laborService, never()).stopUnderWorkOrderLock(any());
        }

        @Test
        void requesterNotification_fallbackToContactEmailWhenRequesterIdNull() {
            wo.setStatus(Status.OPEN);
            dto.setStatus(Status.COMPLETE);
            Request req = new Request();
            req.setCreatedBy(null);
            req.setContact("fallback@test.com");
            wo.setParentRequest(req);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(mailServiceFactory.getMailService()).thenReturn(mailService);
            generalPreferences.setWoUpdateForRequesters(true);

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(mailService).sendMessageUsingThymeleafTemplate(
                    eq(new String[]{"fallback@test.com"}),
                    any(), anyMap(), any(), any(), any());
        }

        @Test
        void reviewEligibilityIncrement_firesOnFirstCompleteFromIosPlatform() {
            wo.setStatus(Status.OPEN);
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(reviewEligibilityService.getOrCreate(any())).thenReturn(new UserAppStats());

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(reviewEligibilityService).incrementWorkOrder(any());
        }

        @Test
        void reviewEligibilityIncrement_firesOnAndroidPlatform() {
            wo.setStatus(Status.OPEN);
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(reviewEligibilityService.getOrCreate(any())).thenReturn(new UserAppStats());

            workOrderService.changeStatus(dto, 1L, user, "android");
            verify(reviewEligibilityService).incrementWorkOrder(any());
        }

        @Test
        void reviewEligibility_notIncrementedOnWebPlatform() {
            wo.setStatus(Status.OPEN);
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());

            workOrderService.changeStatus(dto, 1L, user, "web");
            verify(reviewEligibilityService, never()).incrementWorkOrder(any());
        }

        @Test
        void reviewEligibility_notIncrementedOnSecondCompleteTransition() {
            wo.setStatus(Status.COMPLETE);
            wo.setCompletedBy(user);
            wo.setCompletedOn(new Date());
            dto.setStatus(Status.COMPLETE);
            stubBasic();
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });

            workOrderService.changeStatus(dto, 1L, user, "ios");
            verify(reviewEligibilityService, never()).incrementWorkOrder(any());
        }

        @Test
        void statusChange_firesWorkOrderStatusChangeWebhook() {
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            doNothing().when(em).refresh(any());
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(Collections.emptyList());
            doNothing().when(assetService).stopDownTime(anyLong(), any());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());

            dto.setStatus(Status.COMPLETE);
            workOrderService.changeStatus(dto, 1L, user, "ios");

            verify(webhookDispatchService).dispatchWebhook(
                    eq(company), eq(WebhookEvent.WORK_ORDER_STATUS_CHANGE),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }

        @Test
        void statusUnchanged_doesNotFireWorkOrderStatusChangeWebhook() {
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            doNothing().when(em).refresh(any());
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(Collections.emptyList());

            dto.setStatus(Status.OPEN);
            workOrderService.changeStatus(dto, 1L, user, "ios");

            verify(webhookDispatchService, never()).dispatchWebhook(
                    eq(company), eq(WebhookEvent.WORK_ORDER_STATUS_CHANGE),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }
    }

    @Nested
    class GetSearchCriteria {

        @Test
        void clientRoleWithSuperAccountRelations_addsCompanyInFilter() {
            User childUser1 = buildUser(10L);
            Company childCompany = new Company("ChildCo", 5, subscription);
            childCompany.setId(2L);
            childUser1.setCompany(childCompany);

            SuperAccountRelation rel = SuperAccountRelation.builder()
                    .superUser(user)
                    .childUser(childUser1)
                    .build();
            user.setSuperAccountRelations(new ArrayList<>(List.of(rel)));

            SearchCriteria criteria = new SearchCriteria();
            SearchCriteria result = workOrderService.getSearchCriteria(user, criteria);

            Optional<FilterField> companyFilter = result.getFilterFields().stream()
                    .filter(f -> "company".equals(f.getField()))
                    .findFirst();
            assertTrue(companyFilter.isPresent());
            assertEquals("inm", companyFilter.get().getOperation());
        }

        @Test
        void clientRoleWithoutSuperAccountRelations_filtersByCompany() {
            user.setSuperAccountRelations(new ArrayList<>());
            SearchCriteria criteria = new SearchCriteria();
            SearchCriteria result = workOrderService.getSearchCriteria(user, criteria);

            Optional<FilterField> companyFilter = result.getFilterFields().stream()
                    .filter(f -> "company".equals(f.getField()))
                    .findFirst();
            assertTrue(companyFilter.isPresent());
            assertEquals("eq", companyFilter.get().getOperation());
        }

        @Test
        void canViewOthersTrue_noCreatorFilter() {
            user.setSuperAccountRelations(new ArrayList<>());
            SearchCriteria criteria = new SearchCriteria();
            workOrderService.getSearchCriteria(user, criteria);

            boolean hasCreatedByFilter = criteria.getFilterFields().stream()
                    .anyMatch(f -> "createdBy".equals(f.getField()));
            assertFalse(hasCreatedByFilter);
        }

        @Test
        void canViewOthersFalse_addsCreatorFilter() {
            user.setSuperAccountRelations(new ArrayList<>());
            role.getViewOtherPermissions().clear();
            when(teamService.findByUser(1L)).thenReturn(Collections.emptyList());
            SearchCriteria criteria = new SearchCriteria();
            workOrderService.getSearchCriteria(user, criteria);

            boolean hasCreatedByFilter = criteria.getFilterFields().stream()
                    .anyMatch(f -> "createdBy".equals(f.getField()));
            assertTrue(hasCreatedByFilter);
        }

        @Test
        void clientWithoutViewPermissionAndNotRequesterIsForbidden() {
            role.getViewPermissions().remove(PermissionEntity.WORK_ORDERS);
            role.setCode(RoleCode.USER_CREATED);
            SearchCriteria criteria = new SearchCriteria();

            CustomException exception = assertThrows(CustomException.class,
                    () -> workOrderService.getSearchCriteria(user, criteria));

            assertEquals(HttpStatus.FORBIDDEN, exception.getHttpStatus());
        }

        @Test
        void requesterRole_addsParentRequestCreatedByFilter() {
            user.setSuperAccountRelations(new ArrayList<>());
            role.getViewPermissions().clear();
            role.setCode(RoleCode.REQUESTER);
            SearchCriteria criteria = new SearchCriteria();
            workOrderService.getSearchCriteria(user, criteria);

            boolean hasParentRequestFilter = criteria.getFilterFields().stream()
                    .anyMatch(f -> "parentRequest.createdBy".equals(f.getField()));
            assertTrue(hasParentRequestFilter);
        }

        @Test
        void assignedToUserFilter_alwaysStrippedAtTheEnd() {
            user.setSuperAccountRelations(new ArrayList<>());
            SearchCriteria criteria = new SearchCriteria();
            criteria.getFilterFields().add(FilterField.builder()
                    .field("assignedToUser")
                    .value(1L)
                    .operation("eq")
                    .values(new ArrayList<>())
                    .build());
            workOrderService.getSearchCriteria(user, criteria);

            boolean hasAssignedToUser = criteria.getFilterFields().stream()
                    .anyMatch(f -> "assignedToUser".equals(f.getField()));
            assertFalse(hasAssignedToUser);
        }

        @Test
        void canViewOthersTrueWithAssignedToUser_addsAssignedToAndStripsAssignedToUser() {
            user.setSuperAccountRelations(new ArrayList<>());
            when(teamService.findByUser(1L)).thenReturn(Collections.emptyList());
            SearchCriteria criteria = new SearchCriteria();
            criteria.getFilterFields().add(FilterField.builder()
                    .field("assignedToUser")
                    .value(1L)
                    .operation("eq")
                    .values(new ArrayList<>())
                    .build());
            workOrderService.getSearchCriteria(user, criteria);

            boolean hasAssignedToFilter = criteria.getFilterFields().stream()
                    .anyMatch(f -> "assignedTo".equals(f.getField()));
            assertTrue(hasAssignedToFilter);
            boolean hasAssignedToUserFilter = criteria.getFilterFields().stream()
                    .anyMatch(f -> "assignedToUser".equals(f.getField()));
            assertFalse(hasAssignedToUserFilter);
        }

        @Test
        void nonClientRole_returnsUnmodifiedCriteria() {
            role.setRoleType(RoleType.ROLE_SUPER_ADMIN);
            SearchCriteria criteria = new SearchCriteria();
            List<FilterField> originalFilters = new ArrayList<>(criteria.getFilterFields());
            SearchCriteria result = workOrderService.getSearchCriteria(user, criteria);
            assertEquals(originalFilters.size(), result.getFilterFields().size());
            assertTrue(result.getFilterFields().isEmpty());
        }
    }

    @Nested
    class PatchNotification {

        private WorkOrder wo;

        @BeforeEach
        void init() {
            wo = buildWorkOrder(1L);
            wo.setStatus(Status.OPEN);
        }

        private void stubPatch(WorkOrder woAfterPatch, boolean disableNotif, Status newStatus) {
            woAfterPatch.setStatus(newStatus);
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(workOrderRepository.existsById(1L)).thenReturn(true);
            when(workOrderMapper.updateWorkOrder(any(), any())).thenReturn(woAfterPatch);
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            doNothing().when(em).refresh(any());
            generalPreferences.setDisableClosedWorkOrdersNotif(disableNotif);
            lenient().when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
        }

        @Test
        void notificationSkipped_onlyWhenDisableNotifTrueAndStatusComplete() {
            WorkOrder woAfter = buildWorkOrder(1L);
            stubPatch(woAfter, true, Status.COMPLETE);
            woAfter.setAssignedTo(new ArrayList<>());
            woAfter.setCustomers(new ArrayList<>());

            workOrderService.patch(1L, new WorkOrderPatchDTO(), user);
            verify(notificationService, never()).createMultiple(anyList(), anyBoolean(), any());
        }

        @Test
        void notificationSent_whenDisableNotifTrueButStatusNotComplete() {
            WorkOrder woAfter = buildWorkOrder(1L);
            stubPatch(woAfter, true, Status.IN_PROGRESS);
            woAfter.setAssignedTo(new ArrayList<>());
            woAfter.setCustomers(new ArrayList<>());

            workOrderService.patch(1L, new WorkOrderPatchDTO(), user);
            verify(notificationService).createMultiple(anyList(), anyBoolean(), any());
        }

        @Test
        void notificationSent_whenDisableNotifFalseAndStatusComplete() {
            WorkOrder woAfter = buildWorkOrder(1L);
            stubPatch(woAfter, false, Status.COMPLETE);
            woAfter.setAssignedTo(new ArrayList<>());
            woAfter.setCustomers(new ArrayList<>());

            workOrderService.patch(1L, new WorkOrderPatchDTO(), user);
            verify(notificationService).createMultiple(anyList(), anyBoolean(), any());
        }

        @Test
        void notificationSent_whenDisableNotifFalseAndStatusNotComplete() {
            WorkOrder woAfter = buildWorkOrder(1L);
            stubPatch(woAfter, false, Status.IN_PROGRESS);
            woAfter.setAssignedTo(new ArrayList<>());
            woAfter.setCustomers(new ArrayList<>());

            workOrderService.patch(1L, new WorkOrderPatchDTO(), user);
            verify(notificationService).createMultiple(anyList(), anyBoolean(), any());
        }
    }

    @Nested
    class UpdateCategoryWebhook {

        private WorkOrder wo;

        @BeforeEach
        void init() {
            wo = buildWorkOrder(1L);
            wo.setCategory(null);
        }

        private void stubUpdate(WorkOrderCategory prevCat, WorkOrderCategory newCat) {
            wo.setCategory(prevCat);
            when(workOrderRepository.existsById(1L)).thenReturn(true);
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            WorkOrder patched = buildWorkOrder(1L);
            patched.setCategory(newCat);
            when(workOrderMapper.updateWorkOrder(any(), any())).thenReturn(patched);
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            doNothing().when(em).refresh(any());
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
        }

        @Test
        void firesOnNullToValue() {
            stubUpdate(null, buildCategory(10L, "New"));
            workOrderService.update(1L, new WorkOrderPatchDTO(), user);
            verify(webhookDispatchService, times(1)).dispatchWebhook(
                    eq(company), eq(com.grash.model.enums.webhook.WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }

        @Test
        void firesOnValueToNull() {
            stubUpdate(buildCategory(10L, "Old"), null);
            workOrderService.update(1L, new WorkOrderPatchDTO(), user);
            verify(webhookDispatchService, times(1)).dispatchWebhook(
                    eq(company), eq(com.grash.model.enums.webhook.WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }

        @Test
        void firesOnValueToDifferentValue() {
            stubUpdate(buildCategory(10L, "Old"), buildCategory(11L, "New"));
            workOrderService.update(1L, new WorkOrderPatchDTO(), user);
            verify(webhookDispatchService, times(1)).dispatchWebhook(
                    eq(company), eq(com.grash.model.enums.webhook.WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }

        @Test
        void doesNotFireOnUnchangedCategory() {
            WorkOrderCategory cat = buildCategory(10L, "Same");
            stubUpdate(cat, cat);
            workOrderService.update(1L, new WorkOrderPatchDTO(), user);
            verify(webhookDispatchService, never()).dispatchWebhook(
                    eq(company), eq(com.grash.model.enums.webhook.WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }
    }

    @Nested
    class Create {

        private void stubCreateBase(WorkOrder mapped) {
            when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            when(workOrderMapper.fromPostDto(any())).thenReturn(mapped);
            when(customSequenceService.getNextWorkOrderSequence(any())).thenReturn(1L);
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(em).refresh(any());
            doNothing().when(notificationService).createMultiple(anyList(), anyBoolean(), any());
            lenient().when(messageSource.getMessage(anyString(), any(), any())).thenReturn("msg");
            lenient().when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            lenient().when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
        }

        @Test
        void assetStatusUpdatedOnCreate() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("New WO");
            postDto.setAsset(buildAsset(10L));
            postDto.setAssetStatus(AssetStatus.DOWN);

            Asset asset = buildAsset(10L);
            WorkOrder mapped = buildWorkOrder(1L);
            mapped.setAsset(asset);
            stubCreateBase(mapped);

            when(assetService.findById(10L)).thenReturn(Optional.of(asset));

            workOrderService.create(postDto, company);

            verify(assetService).save(argThat(a -> a.getStatus() == AssetStatus.DOWN));
        }

        @Test
        void customFieldsSetOnCreate() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("New WO");

            CustomFieldValuePostDTO cf = new CustomFieldValuePostDTO();
            cf.setId(1L);
            cf.setValue("val");
            postDto.setCustomFields(List.of(cf));

            WorkOrder mapped = buildWorkOrder(1L);
            mapped.setCustomFieldValues(new ArrayList<>());
            stubCreateBase(mapped);

            workOrderService.create(postDto, company);

            verify(customFieldValueService).setCustomFields(
                    any(), anyList(), eq(postDto.getCustomFields()),
                    eq(company), eq(CustomFieldEntityType.WORK_ORDER), any());
        }

        @Test
        void customFieldsEmpty_skipsSetWOCustomFields() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("New WO");
            postDto.setCustomFields(new ArrayList<>());

            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateBase(mapped);

            workOrderService.create(postDto, company);

            verify(customFieldValueService, never()).setCustomFields(
                    any(), anyList(), anyList(), any(), any(), any());
        }

        @Test
        void dispatchesNewWorkOrderWebhook() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("New WO");

            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateBase(mapped);

            workOrderService.create(postDto, company);

            verify(webhookDispatchService).dispatchWebhook(
                    eq(company), eq(WebhookEvent.NEW_WORK_ORDER),
                    anyMap(), eq("newWorkOrder"), any(), isNull(), isNull(), isNull(), isNull(), isNull());
        }

        @Test
        void generatesCustomIdFromSequence() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("New WO");

            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateBase(mapped);

            workOrderService.create(postDto, company);

            verify(workOrderRepository).saveAndFlush(argThat(wo -> "WO000001".equals(wo.getCustomId())));
        }

        @Test
        void createdAsComplete_setsCompletedOnAndCompletedBy() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("Copied WO");

            WorkOrder mapped = buildWorkOrder(1L);
            mapped.setStatus(Status.COMPLETE);
            stubCreateBase(mapped);

            WorkOrder created = workOrderService.create(postDto, company, user);

            assertNotNull(created.getCompletedOn());
            assertEquals(user, created.getCompletedBy());
        }

        @Test
        void createdAsOpen_clearsCompletionData() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("Copied WO");

            WorkOrder mapped = buildWorkOrder(1L);
            mapped.setStatus(Status.OPEN);
            mapped.setCompletedOn(new Date());
            mapped.setCompletedBy(user);
            stubCreateBase(mapped);

            WorkOrder created = workOrderService.create(postDto, company, user);

            assertNull(created.getCompletedOn());
            assertNull(created.getCompletedBy());
        }

        @Test
        void clientCannotLinkPreventiveMaintenanceOrFirstReaction() {
            WorkOrderPostDTO postDto = new WorkOrderPostDTO();
            postDto.setTitle("Copied WO");

            WorkOrder mapped = buildWorkOrder(1L);
            PreventiveMaintenance pm = new PreventiveMaintenance();
            pm.setId(5L);
            mapped.setParentPreventiveMaintenance(pm);
            mapped.setFirstTimeToReact(new Date());
            stubCreateBase(mapped);

            WorkOrder created = workOrderService.create(postDto, company);

            assertNull(created.getParentPreventiveMaintenance());
            assertNull(created.getFirstTimeToReact());
        }

        @Test
        void isCompliant_completeWithoutCompletedOn_doesNotThrow() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setStatus(Status.COMPLETE);
            wo.setDueDate(new Date());
            wo.setCompletedOn(null);

            assertFalse(assertDoesNotThrow(wo::isCompliant));
        }
    }

    @Nested
    class DeleteByIdAndUser {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findById(1L)).thenReturn(Optional.empty());
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.deleteByIdAndUser(1L, user));
            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }

        @Test
        void creatorCanDelete() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(userService.findByCompany(anyLong())).thenReturn(Collections.emptyList());
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("deleted");
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            assertDoesNotThrow(() -> workOrderService.deleteByIdAndUser(1L, user));
            verify(workOrderRepository).deleteById(1L);
        }

        @Test
        void deleteOtherPermission_allowsDelete() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(userService.findByCompany(anyLong())).thenReturn(Collections.emptyList());
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("deleted");
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            assertDoesNotThrow(() -> workOrderService.deleteByIdAndUser(1L, user));
            verify(workOrderRepository).deleteById(1L);
        }

        @Test
        void noPermission_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            role.getDeleteOtherPermissions().clear();
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.deleteByIdAndUser(1L, user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
            verify(workOrderRepository, never()).deleteById(anyLong());
        }

        @Test
        void sendsDeletionEmailToSettingsAdmins() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("deleted");

            User admin = buildUser(2L);
            admin.getRole().getViewPermissions().add(PermissionEntity.SETTINGS);
            admin.getUserSettings().setEmailNotified(true);
            admin.setEnabled(true);
            when(userService.findByCompany(anyLong())).thenReturn(List.of(admin));
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            workOrderService.deleteByIdAndUser(1L, user);

            verify(mailService).sendMessageUsingThymeleafTemplate(
                    eq(new String[]{admin.getEmail()}),
                    eq("deleted"), anyMap(), eq("deleted-work-order.html"), any(), isNull());
        }

        @Test
        void dispatchesDeleteWebhook() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(userService.findByCompany(anyLong())).thenReturn(Collections.emptyList());
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("deleted");
            when(mailServiceFactory.getMailService()).thenReturn(mailService);
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());

            workOrderService.deleteByIdAndUser(1L, user);

            verify(webhookDispatchService).dispatchWebhook(
                    eq(company), eq(WebhookEvent.WORK_ORDER_DELETE),
                    anyMap(), eq("deleteWorkOrder"), any(), isNull(), isNull(), isNull(), isNull(), isNull());
        }
    }

    @Nested
    class CreateByUser {

        private WorkOrderPostDTO basePostDto() {
            WorkOrderPostDTO dto = new WorkOrderPostDTO();
            dto.setTitle("New WO");
            return dto;
        }

        private void stubCreateForUser(WorkOrder mapped) {
            when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            when(workOrderMapper.fromPostDto(any())).thenReturn(mapped);
            when(customSequenceService.getNextWorkOrderSequence(any())).thenReturn(1L);
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                return saved;
            });
            doNothing().when(em).refresh(any());
            doNothing().when(notificationService).createMultiple(anyList(), anyBoolean(), any());
            lenient().when(messageSource.getMessage(anyString(), any(), any())).thenReturn("msg");
            lenient().when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            lenient().when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
        }

        @Test
        void noCreatePermission_throwsForbidden() {
            role.getCreatePermissions().clear();
            WorkOrderPostDTO postDto = basePostDto();

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.createByUser(postDto, user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void signatureWithoutPlanFeature_throwsForbidden() {
            SubscriptionPlan planWithoutSignature = SubscriptionPlan.builder()
                    .id(2L).name("Basic")
                    .features(new HashSet<>(Collections.singletonList(PlanFeatures.WEBHOOK)))
                    .build();
            Subscription subWithoutSignature = Subscription.builder()
                    .id(2L).subscriptionPlan(planWithoutSignature).build();
            company.setSubscription(subWithoutSignature);

            WorkOrderPostDTO postDto = basePostDto();
            postDto.setSignature("base64sig");

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.createByUser(postDto, user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void signatureWithPlanFeature_proceeds() {
            WorkOrderPostDTO postDto = basePostDto();
            postDto.setSignature("base64sig");
            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateForUser(mapped);

            assertDoesNotThrow(() -> workOrderService.createByUser(postDto, user));
        }

        @Test
        void autoAssignWorkOrders_setsPrimaryUserToRequester() {
            generalPreferences.setAutoAssignWorkOrders(true);

            WorkOrderPostDTO postDto = basePostDto();
            postDto.setPrimaryUser(null);
            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateForUser(mapped);

            workOrderService.createByUser(postDto, user);

            verify(workOrderMapper).fromPostDto(argThat(dto -> {
                WorkOrderPostDTO captured = (WorkOrderPostDTO) dto;
                return user.equals(captured.getPrimaryUser());
            }));
        }

        @Test
        void autoAssignWorkOrders_preservesExistingPrimaryUser() {
            generalPreferences.setAutoAssignWorkOrders(true);

            User existingPrimary = buildUser(50L);
            WorkOrderPostDTO postDto = basePostDto();
            postDto.setPrimaryUser(existingPrimary);
            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateForUser(mapped);

            workOrderService.createByUser(postDto, user);

            verify(workOrderMapper).fromPostDto(argThat(dto -> {
                WorkOrderPostDTO captured = (WorkOrderPostDTO) dto;
                return existingPrimary.equals(captured.getPrimaryUser());
            }));
        }

        @Test
        void firstWorkOrderCreated_firesIntercomEvent() {
            company.setFirstWorkOrderCreated(false);

            WorkOrderPostDTO postDto = basePostDto();
            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateForUser(mapped);

            workOrderService.createByUser(postDto, user);

            verify(intercomService).createCompanyActivationEvent(
                    eq("first-work-order-created"), eq(1L), eq(user.getEmail()), anyMap());
            verify(companyService).update(company);
            assertTrue(company.isFirstWorkOrderCreated());
        }

        @Test
        void subsequentWorkOrder_skipsIntercomEvent() {
            company.setFirstWorkOrderCreated(true);

            WorkOrderPostDTO postDto = basePostDto();
            WorkOrder mapped = buildWorkOrder(1L);
            stubCreateForUser(mapped);

            workOrderService.createByUser(postDto, user);

            verify(intercomService, never()).createCompanyActivationEvent(
                    anyString(), anyLong(), anyString(), anyMap());
            verify(companyService, never()).update(any());
        }
    }

    @Nested
    class CheckAccessToWorkOrderId {

        @Test
        void foundAndAccessible_returnsWorkOrder() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));

            WorkOrder result = workOrderService.checkAccessToWorkOrderId(1L, user);
            assertEquals(wo, result);
        }

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findById(1L)).thenReturn(Optional.empty());
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.checkAccessToWorkOrderId(1L, user));
            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }

        @Test
        void foundButInaccessible_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            role.getViewOtherPermissions().clear();
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.checkAccessToWorkOrderId(1L, user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }
    }

    @Nested
    class NotifyTests {

        private void stubNotifyBase() {
            lenient().when(messageSource.getMessage(anyString(), any(), any())).thenReturn("msg");
            lenient().when(messageSource.getMessage(anyString(), any(), any(java.util.Locale.class))).thenReturn("msg");
            lenient().when(mailServiceFactory.getMailService()).thenReturn(mailService);
        }

        @Test
        void createsNotificationsForAllAssignedUsers() {
            stubNotifyBase();
            WorkOrder wo = buildWorkOrder(1L);
            User u1 = buildUser(10L);
            User u2 = buildUser(11L);
            wo.setAssignedTo(new ArrayList<>(List.of(u1, u2)));

            workOrderService.notify(wo, java.util.Locale.ENGLISH);

            verify(notificationService).createMultiple(argThat(list -> list.size() == 2), eq(true), anyString());
        }

        @Test
        void sendsEmailOnlyToEnabledUsersWithEmailPreference() {
            stubNotifyBase();
            WorkOrder wo = buildWorkOrder(1L);
            User enabled = buildUser(10L);
            enabled.setEnabled(true);
            enabled.getUserSettings().setEmailUpdatesForWorkOrders(true);
            User disabled = buildUser(11L);
            disabled.setEnabled(false);
            wo.setAssignedTo(new ArrayList<>(List.of(enabled, disabled)));

            workOrderService.notify(wo, java.util.Locale.ENGLISH);

            verify(mailService).sendMessageUsingThymeleafTemplate(
                    eq(new String[]{enabled.getEmail()}), any(), anyMap(), anyString(), any());
        }

        @Test
        void noEmailUsers_skipsMail() {
            stubNotifyBase();
            WorkOrder wo = buildWorkOrder(1L);
            User noEmail = buildUser(10L);
            noEmail.setEnabled(true);
            noEmail.getUserSettings().setEmailUpdatesForWorkOrders(false);
            wo.setAssignedTo(new ArrayList<>(List.of(noEmail)));

            workOrderService.notify(wo, java.util.Locale.ENGLISH);

            verify(mailService, never()).sendMessageUsingThymeleafTemplate(
                    any(), any(), anyMap(), anyString(), any());
        }

        @Test
        void emptyAssignedTo_sendsNoNotifications() {
            stubNotifyBase();
            WorkOrder wo = buildWorkOrder(1L);
            wo.setAssignedTo(new ArrayList<>());

            workOrderService.notify(wo, java.util.Locale.ENGLISH);

            verify(notificationService).createMultiple(argThat(List::isEmpty), eq(true), any());
        }
    }

    @Nested
    class PatchNotifyTests {

        private void stubPatchNotifyBase() {
            lenient().when(messageSource.getMessage(anyString(), any(), any())).thenReturn("msg");
            lenient().when(messageSource.getMessage(anyString(), any(), any(java.util.Locale.class))).thenReturn("msg");
            lenient().when(mailServiceFactory.getMailService()).thenReturn(mailService);
        }

        @Test
        void notifiesOnlyNewlyAssignedUsers() {
            stubPatchNotifyBase();
            User existing = buildUser(10L);
            User newUser = buildUser(20L);
            WorkOrder oldWo = buildWorkOrder(1L);
            oldWo.setPrimaryUser(existing);
            oldWo.setAssignedTo(new ArrayList<>());
            WorkOrder newWo = buildWorkOrder(1L);
            newWo.setPrimaryUser(existing);
            newWo.setAssignedTo(new ArrayList<>(List.of(newUser)));

            workOrderService.patchNotify(oldWo, newWo, java.util.Locale.ENGLISH);

            verify(notificationService).createMultiple(argThat(list -> list.size() == 1), eq(true), any());
        }

        @Test
        void noNewUsers_sendsNoNotifications() {
            stubPatchNotifyBase();
            User existing = buildUser(10L);
            WorkOrder oldWo = buildWorkOrder(1L);
            oldWo.setPrimaryUser(existing);
            oldWo.setAssignedTo(new ArrayList<>());
            WorkOrder newWo = buildWorkOrder(1L);
            newWo.setPrimaryUser(existing);
            newWo.setAssignedTo(new ArrayList<>());

            workOrderService.patchNotify(oldWo, newWo, java.util.Locale.ENGLISH);

            verify(notificationService).createMultiple(argThat(List::isEmpty), eq(true), any());
        }

        @Test
        void sendsEmailOnlyToEnabledNewUsers() {
            stubPatchNotifyBase();
            User enabled = buildUser(20L);
            enabled.setEnabled(true);
            enabled.getUserSettings().setEmailUpdatesForWorkOrders(true);
            User disabled = buildUser(30L);
            disabled.setEnabled(false);

            WorkOrder oldWo = buildWorkOrder(1L);
            oldWo.setPrimaryUser(user);
            oldWo.setAssignedTo(new ArrayList<>());
            WorkOrder newWo = buildWorkOrder(1L);
            newWo.setPrimaryUser(user);
            newWo.setAssignedTo(new ArrayList<>(List.of(enabled, disabled)));

            workOrderService.patchNotify(oldWo, newWo, java.util.Locale.ENGLISH);

            verify(mailService).sendMessageUsingThymeleafTemplate(
                    eq(new String[]{enabled.getEmail()}), any(), anyMap(), anyString(), any());
        }
    }

    @Nested
    class GetWorkOrderFromWorkOrderBase {

        @Test
        void copiesAllFields() {
            WorkOrder source = buildWorkOrder(1L);
            source.setTitle("title");
            source.setDescription("desc");
            source.setPriority(Priority.HIGH);
            source.setEstimatedDuration(5.0);
            source.setRequiredSignature(true);
            source.setAsset(buildAsset(10L));
            source.setLocation(buildLocation(20L));
            source.setTeam(buildTeam(30L));
            source.setCategory(buildCategory(40L, "Cat"));
            User pu = buildUser(50L);
            source.setPrimaryUser(pu);
            source.setAssignedTo(new ArrayList<>(List.of(buildUser(60L))));
            source.setCustomers(new ArrayList<>(List.of(buildCustomer(70L))));

            WorkOrderPostDTO result = workOrderService.getWorkOrderFromWorkOrderBase(source);

            assertEquals("title", result.getTitle());
            assertEquals("desc", result.getDescription());
            assertEquals(Priority.HIGH, result.getPriority());
            assertEquals(5.0, result.getEstimatedDuration());
            assertTrue(result.isRequiredSignature());
            assertEquals(10L, result.getAsset().getId());
            assertEquals(20L, result.getLocation().getId());
            assertEquals(30L, result.getTeam().getId());
            assertEquals(40L, result.getCategory().getId());
            assertEquals(pu, result.getPrimaryUser());
            assertEquals(1, result.getAssignedTo().size());
        }

        @Test
        void transformsCustomFieldValues() {
            WorkOrder source = buildWorkOrder(1L);
            CustomField cf = new CustomField();
            cf.setId(99L);
            CustomFieldValue cfv = new CustomFieldValue();
            cfv.setCustomField(cf);
            cfv.setValue("test-value");
            source.setCustomFieldValues(new ArrayList<>(List.of(cfv)));

            WorkOrderPostDTO result = workOrderService.getWorkOrderFromWorkOrderBase(source);

            assertEquals(1, result.getCustomFields().size());
            assertEquals(99L, result.getCustomFields().get(0).getId());
            assertEquals("test-value", result.getCustomFields().get(0).getValue());
        }
    }

    @Nested
    class GetEvents {

        private DateRange buildDateRange(Date start, Date end) {
            return DateRange.builder().start(start).end(end).build();
        }

        private CalendarEvent<PreventiveMaintenance> buildPMCalendarEvent(PreventiveMaintenance pm, Date date) {
            CalendarEvent<PreventiveMaintenance> ce = new CalendarEvent<>();
            ce.setType("PREVENTIVE_MAINTENANCE");
            ce.setEvent(pm);
            ce.setDate(date);
            return ce;
        }

        private PreventiveMaintenance buildPM(long id, Long createdBy) {
            PreventiveMaintenance pm = new PreventiveMaintenance();
            pm.setId(id);
            pm.setCreatedBy(createdBy);
            return pm;
        }

        @Test
        void noPermission_throwsAccessDenied() {
            role.getViewPermissions().remove(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));

            assertThrows(CustomException.class,
                    () -> workOrderService.getEvents(range, null, user));
        }

        @Test
        void simpleFetch_returnsWorkOrdersAndPMs() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            role.getViewOtherPermissions().add(PermissionEntity.PREVENTIVE_MAINTENANCES);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date futureDate = new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(1));

            PreventiveMaintenance pm = buildPM(10L, 99L);
            CalendarEvent<PreventiveMaintenance> pmEvent = buildPMCalendarEvent(pm, futureDate);
            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(List.of(pmEvent));

            WorkOrder wo = buildWorkOrder(1L);
            wo.setDueDate(futureDate);
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(List.of(wo));

            WorkOrderBaseMiniDTO pmDto = new WorkOrderBaseMiniDTO();
            when(preventiveMaintenanceMapper.toBaseMiniDto(pm)).thenReturn(pmDto);

            WorkOrderBaseMiniDTO woDto = new WorkOrderBaseMiniDTO();
            when(workOrderMapper.toBaseMiniDto(wo)).thenReturn(woDto);

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertEquals(2, result.size());
        }

        @Test
        void filtersOutPastPMEvents() {
            role.getViewOtherPermissions().add(PermissionEntity.PREVENTIVE_MAINTENANCES);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date pastDate = new Date(1000);

            PreventiveMaintenance pm = buildPM(10L, 99L);
            CalendarEvent<PreventiveMaintenance> pmEvent = buildPMCalendarEvent(pm, pastDate);
            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(List.of(pmEvent));

            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertTrue(result.isEmpty());
        }

        @Test
        void filtersWOs_userWithoutViewOtherPermission() {
            role.getViewOtherPermissions().remove(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date futureDate = new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(1));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());

            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(999L);
            wo.setPrimaryUser(buildUser(888L));
            wo.setAssignedTo(new ArrayList<>());
            wo.setDueDate(futureDate);
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(List.of(wo));

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertTrue(result.isEmpty());
        }

        @Test
        void userCanViewOwnCreatedWO() {
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date futureDate = new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(1));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());

            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            wo.setPrimaryUser(buildUser(888L));
            wo.setAssignedTo(new ArrayList<>());
            wo.setDueDate(futureDate);
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(List.of(wo));

            WorkOrderBaseMiniDTO woDto = new WorkOrderBaseMiniDTO();
            when(workOrderMapper.toBaseMiniDto(wo)).thenReturn(woDto);

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertEquals(1, result.size());
            assertEquals(woDto, result.iterator().next().getEvent());
        }

        @Test
        void userCanViewAssignedWO() {
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date futureDate = new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(1));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());

            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(999L);
            wo.setPrimaryUser(user);
            wo.setAssignedTo(new ArrayList<>());
            wo.setDueDate(futureDate);
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(List.of(wo));

            WorkOrderBaseMiniDTO woDto = new WorkOrderBaseMiniDTO();
            when(workOrderMapper.toBaseMiniDto(wo)).thenReturn(woDto);

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertEquals(1, result.size());
        }

        @Test
        void companyIdSpecified_filtersToOnlyThatCompany() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, company.getId(), user);

            verify(workOrderRepository).findAll(any(Specification.class));
            assertTrue(result.isEmpty());
        }

        @Test
        void companyIdSpecified_noAccess_throwsAccessDenied() {
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));

            assertThrows(CustomException.class,
                    () -> workOrderService.getEvents(range, 999L, user));
        }

        @Test
        void emptyResults_returnsEmptyList() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertTrue(result.isEmpty());
        }

        @Test
        void canViewAssignedPM_viaTeamMembership() {
            role.getViewOtherPermissions().add(PermissionEntity.PREVENTIVE_MAINTENANCES);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date futureDate = new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(1));

            PreventiveMaintenance pm = buildPM(10L, 999L);
            pm.setPrimaryUser(user);
            pm.setAssignedTo(new ArrayList<>());
            CalendarEvent<PreventiveMaintenance> pmEvent = buildPMCalendarEvent(pm, futureDate);
            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(List.of(pmEvent));

            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            WorkOrderBaseMiniDTO pmDto = new WorkOrderBaseMiniDTO();
            when(preventiveMaintenanceMapper.toBaseMiniDto(pm)).thenReturn(pmDto);

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            assertEquals(1, result.size());
        }

        @Test
        void withSuperAccountRelations_queriesChildCompanyInsteadOfOwn() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            DateRange range = DateRange.builder()
                    .start(new Date(0))
                    .end(new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)))
                    .build();

            Company childCompany = new Company("Child", 10, subscription);
            childCompany.setId(2L);
            childCompany.setCompanySettings(companySettings);
            User childUser = buildUser(2L);
            childUser.setCompany(childCompany);
            SuperAccountRelation relation = new SuperAccountRelation();
            relation.setChildUser(childUser);
            user.setSuperAccountRelations(List.of(relation));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            ArgumentCaptor<SearchCriteria> pmCriteriaCaptor =
                    ArgumentCaptor.forClass(SearchCriteria.class);
            verify(preventiveMaintenanceService).getEventsByCriteria(pmCriteriaCaptor.capture());
            verify(workOrderRepository).findAll(any(Specification.class));

            Optional<FilterField> companyFilter = pmCriteriaCaptor.getValue().getFilterFields().stream()
                    .filter(filterField -> "company".equals(filterField.getField()))
                    .findFirst();
            assertTrue(companyFilter.isPresent());
            assertEquals(2L, companyFilter.get().getValue());
            assertFalse(pmCriteriaCaptor.getValue().getFilterFields().stream()
                    .anyMatch(filterField -> "company".equals(filterField.getField())
                            && company.getId().equals(filterField.getValue())));
            assertTrue(result.isEmpty());
        }

        @Test
        void filterFields_onlyWhitelistedFieldsForwardedToPreventiveMaintenanceCriteria() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            range.setFilterFields(List.of(
                    FilterField.builder().field("priority").value("HIGH").operation("eq").values(new ArrayList<>()).build(),
                    FilterField.builder().field("title").value("Engine").operation("contains").values(new ArrayList<>()).build(),
                    FilterField.builder().field("status").value("OPEN").operation("eq").values(new ArrayList<>()).build()
            ));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            workOrderService.getEvents(range, null, user);

            ArgumentCaptor<SearchCriteria> pmCriteriaCaptor =
                    ArgumentCaptor.forClass(SearchCriteria.class);
            verify(preventiveMaintenanceService).getEventsByCriteria(pmCriteriaCaptor.capture());

            List<FilterField> pmFilterFields = pmCriteriaCaptor.getValue().getFilterFields();
            assertTrue(pmFilterFields.stream()
                    .anyMatch(filterField -> "priority".equals(filterField.getField())
                            && "HIGH".equals(filterField.getValue())));
            assertTrue(pmFilterFields.stream()
                    .anyMatch(filterField -> "title".equals(filterField.getField())
                            && "Engine".equals(filterField.getValue())));
            assertFalse(pmFilterFields.stream()
                    .anyMatch(filterField -> "status".equals(filterField.getField())));
        }

        @Test
        void filterFields_null_pmCriteriaHasCompanyAndCreatedAtOnly() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(Collections.emptyList());

            workOrderService.getEvents(range, null, user);

            ArgumentCaptor<SearchCriteria> pmCriteriaCaptor =
                    ArgumentCaptor.forClass(SearchCriteria.class);
            verify(preventiveMaintenanceService).getEventsByCriteria(pmCriteriaCaptor.capture());

            List<FilterField> pmFilterFields = pmCriteriaCaptor.getValue().getFilterFields();
            assertEquals(2, pmFilterFields.size());
            assertTrue(pmFilterFields.stream()
                    .anyMatch(filterField -> "company".equals(filterField.getField())
                            && "eq".equals(filterField.getOperation())));
            assertTrue(pmFilterFields.stream()
                    .anyMatch(filterField -> "createdAt".equals(filterField.getField())
                            && "le".equals(filterField.getOperation())
                            && range.getEnd().equals(filterField.getValue())));
        }

        @Test
        void filterFields_workOrderQueryExecutesWithFilters() {
            role.getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
            DateRange range = buildDateRange(new Date(0),
                    new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(7)));
            Date futureDate = new Date(System.currentTimeMillis() + TimeUnit.DAYS.toMillis(1));
            range.setFilterFields(List.of(
                    FilterField.builder().field("status").value("OPEN").operation("eq").values(new ArrayList<>()).build(),
                    FilterField.builder().field("title").value("Engine").operation("contains").values(new ArrayList<>()).build()
            ));

            when(preventiveMaintenanceService.getEventsByCriteria(any(SearchCriteria.class)))
                    .thenReturn(Collections.emptyList());

            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(999L);
            wo.setPrimaryUser(user);
            wo.setAssignedTo(new ArrayList<>());
            wo.setDueDate(futureDate);
            when(workOrderRepository.findAll(any(Specification.class)))
                    .thenReturn(List.of(wo));

            WorkOrderBaseMiniDTO woDto = new WorkOrderBaseMiniDTO();
            when(workOrderMapper.toBaseMiniDto(wo)).thenReturn(woDto);

            Collection<CalendarEvent<WorkOrderBaseMiniDTO>> result =
                    workOrderService.getEvents(range, null, user);

            verify(workOrderRepository).findAll(any(Specification.class));
            assertEquals(1, result.size());
            assertEquals(woDto, result.iterator().next().getEvent());
        }
    }

    @Nested
    class CostComputation {

        private WorkOrder wo1;
        private WorkOrder wo2;

        @BeforeEach
        void init() {
            wo1 = buildWorkOrder(1L);
            wo2 = buildWorkOrder(2L);
        }

        private Labor buildLabor(long hourlyRate, long duration) {
            Labor labor = new Labor();
            labor.setHourlyRate(hourlyRate);
            labor.setDuration(duration);
            return labor;
        }

        private AdditionalCost buildAdditionalCost(double cost) {
            AdditionalCost ac = new AdditionalCost();
            ac.setCost(cost);
            return ac;
        }

        private PartQuantity buildPartQuantity(double partCost, double quantity) {
            Part part = new Part();
            part.setCost(partCost);
            PartQuantity pq = new PartQuantity();
            pq.setPart(part);
            pq.setQuantity(quantity);
            return pq;
        }

        @Test
        void getLaborCostAndTime_multipleWorkOrders() {
            when(laborService.findByWorkOrder(1L)).thenReturn(List.of(
                    buildLabor(100, 7200),
                    buildLabor(50, 3600)));
            when(laborService.findByWorkOrder(2L)).thenReturn(List.of(
                    buildLabor(200, 1800)));

            Pair<Long, Long> result = workOrderService.getLaborCostAndTime(List.of(wo1, wo2));

            long expectedCost1 = 100 * 7200 / 3600 + 50 * 3600 / 3600;
            long expectedCost2 = 200 * 1800 / 3600;
            assertEquals(expectedCost1 + expectedCost2, result.getFirst());
            assertEquals(7200 + 3600 + 1800, result.getSecond());
        }

        @Test
        void getLaborCostAndTime_emptyLabors() {
            when(laborService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());

            Pair<Long, Long> result = workOrderService.getLaborCostAndTime(List.of(wo1));

            assertEquals(0L, result.getFirst());
            assertEquals(0L, result.getSecond());
        }

        @Test
        void getLaborCostAndTime_emptyWorkOrders() {
            Pair<Long, Long> result = workOrderService.getLaborCostAndTime(Collections.emptyList());

            assertEquals(0L, result.getFirst());
            assertEquals(0L, result.getSecond());
        }

        @Test
        void getAdditionalCost_multipleWorkOrders() {
            when(additionalCostService.findByWorkOrder(1L)).thenReturn(List.of(
                    buildAdditionalCost(100.0), buildAdditionalCost(50.5)));
            when(additionalCostService.findByWorkOrder(2L)).thenReturn(List.of(
                    buildAdditionalCost(25.0)));

            double result = workOrderService.getAdditionalCost(List.of(wo1, wo2));

            assertEquals(175.5, result, 0.001);
        }

        @Test
        void getAdditionalCost_emptyCosts() {
            when(additionalCostService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());

            assertEquals(0.0, workOrderService.getAdditionalCost(List.of(wo1)), 0.001);
        }

        @Test
        void getPartCost_multipleWorkOrders() {
            when(partQuantityService.findByWorkOrder(1L)).thenReturn(List.of(
                    buildPartQuantity(10.0, 3), buildPartQuantity(5.0, 2)));
            when(partQuantityService.findByWorkOrder(2L)).thenReturn(List.of(
                    buildPartQuantity(20.0, 1)));

            double result = workOrderService.getPartCost(List.of(wo1, wo2));

            assertEquals(10.0 * 3 + 5.0 * 2 + 20.0 * 1, result, 0.001);
        }

        @Test
        void getPartCost_emptyParts() {
            when(partQuantityService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());

            assertEquals(0.0, workOrderService.getPartCost(List.of(wo1)), 0.001);
        }

        @Test
        void getAllCost_withLaborCost() {
            when(partQuantityService.findByWorkOrder(anyLong())).thenReturn(Collections.emptyList());
            when(additionalCostService.findByWorkOrder(anyLong())).thenReturn(Collections.emptyList());
            when(laborService.findByWorkOrder(1L)).thenReturn(List.of(buildLabor(100, 7200)));

            double result = workOrderService.getAllCost(List.of(wo1), true);

            assertEquals(200.0, result, 0.001);
        }

        @Test
        void getAllCost_withoutLaborCost() {
            when(partQuantityService.findByWorkOrder(anyLong())).thenReturn(Collections.emptyList());
            when(additionalCostService.findByWorkOrder(1L)).thenReturn(List.of(buildAdditionalCost(50.0)));

            double result = workOrderService.getAllCost(List.of(wo1), false);

            assertEquals(50.0, result, 0.001);
        }

        @Test
        void getAllCost_emptyWorkOrders() {
            assertEquals(0.0, workOrderService.getAllCost(Collections.emptyList(), true), 0.001);
        }
    }

    @Nested
    class GetWorkOrdersByPart {

        @Test
        void deduplicatesSameWorkOrder() {
            WorkOrder wo = buildWorkOrder(1L);
            PartQuantity pq1 = new PartQuantity();
            pq1.setWorkOrder(wo);
            PartQuantity pq2 = new PartQuantity();
            pq2.setWorkOrder(wo);
            when(partQuantityService.findByPart(10L)).thenReturn(List.of(pq1, pq2));

            List<WorkOrder> result = workOrderService.getWorkOrdersByPart(10L);

            assertEquals(1, result.size());
            assertEquals(1L, result.get(0).getId());
        }

        @Test
        void filtersNullWorkOrders() {
            WorkOrder wo = buildWorkOrder(1L);
            PartQuantity pq1 = new PartQuantity();
            pq1.setWorkOrder(wo);
            PartQuantity pq2 = new PartQuantity();
            pq2.setWorkOrder(null);
            when(partQuantityService.findByPart(10L)).thenReturn(List.of(pq1, pq2));

            List<WorkOrder> result = workOrderService.getWorkOrdersByPart(10L);

            assertEquals(1, result.size());
        }

        @Test
        void emptyPartQuantities_returnsEmptyList() {
            when(partQuantityService.findByPart(10L)).thenReturn(Collections.emptyList());

            List<WorkOrder> result = workOrderService.getWorkOrdersByPart(10L);

            assertTrue(result.isEmpty());
        }
    }

    @Nested
    class AttachmentConcurrency {
        com.grash.model.File attachment(long id) {
            var file = new com.grash.model.File(); file.setId(id); file.setCompany(company);
            file.setCreatedBy(user.getId()); file.setType(FileType.IMAGE);
            return file;
        }

        @Test void jsonDistinguishesAbsentAttachmentsFromExplicitClearsWithoutChangingTheSharedBaseDto() throws Exception {
            var json = new com.fasterxml.jackson.databind.ObjectMapper();
            var absent = json.readValue("{}", WorkOrderPatchDTO.class);
            assertFalse(absent.isImagePresent()); assertFalse(absent.isFilesPresent());
            var clear = json.readValue("{\"image\":null,\"files\":[],\"attachmentsBase\":{\"imageId\":10,\"fileIds\":[11]}}", WorkOrderPatchDTO.class);
            assertTrue(clear.isImagePresent()); assertTrue(clear.isFilesPresent());
            assertEquals(10L, clear.getAttachmentsBase().imageId());
            var shared = json.readValue("{\"image\":null,\"files\":[]}", com.grash.dto.WorkOrderBasePatchDTO.class);
            assertNull(shared.getImage()); assertTrue(shared.getFiles().isEmpty());
        }

        @Test void absentAttachmentsLeaveBothAssociationsUntouched() {
            WorkOrder wo = buildWorkOrder(1L); var a = attachment(10);
            wo.setImage(a); wo.getFiles().add(a);
            workOrderService.applyAttachmentPatch(wo, new WorkOrderPatchDTO(), user);
            assertSame(a, wo.getImage()); assertEquals(List.of(a), wo.getFiles());
            verifyNoInteractions(fileRepository);
        }

        @Test void explicitFileDeltaPreservesAnInterleavedMobileAddition() {
            role.getViewPermissions().add(PermissionEntity.FILES);
            WorkOrder wo = buildWorkOrder(1L); var a = attachment(10); var b = attachment(11); var c = attachment(12);
            wo.getFiles().addAll(List.of(a, b));
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setFiles(List.of(c));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(null, List.of(10L)));
            when(fileRepository.findByIdAndCompany_Id(12L, company.getId())).thenReturn(Optional.of(c));
            workOrderService.applyAttachmentPatch(wo, patch, user);
            assertEquals(List.of(11L, 12L), wo.getFiles().stream().map(com.grash.model.File::getId).toList());
        }

        @Test void technicianCanAttachItsAuditedUploadAndReplaceImageWithoutCataloguePermission() {
            role.getCreatePermissions().add(PermissionEntity.FILES);
            subscriptionPlan.getFeatures().add(PlanFeatures.FILE);
            when(licenseService.hasEntitlement(LicenseEntitlement.FILE_ATTACHMENTS)).thenReturn(true);
            assertFalse(role.getViewPermissions().contains(PermissionEntity.FILES));
            WorkOrder wo = buildWorkOrder(1L);
            var retained = attachment(10); retained.setCreatedBy(99L);
            var uploaded = attachment(11); uploaded.setHidden(false);
            wo.setImage(retained); wo.getFiles().add(retained);
            when(fileRepository.findByIdAndCompany_Id(11L, company.getId())).thenReturn(Optional.of(uploaded));
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setImage(uploaded); patch.setFiles(List.of(retained, uploaded));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(10L, List.of(10L)));

            workOrderService.applyAttachmentPatch(wo, patch, user);

            assertSame(uploaded, wo.getImage());
            assertEquals(List.of(retained, uploaded), wo.getFiles());
            verify(fileRepository, never()).findByIdAndCompany_Id(10L, company.getId());
            verify(licenseService, times(2)).hasEntitlement(LicenseEntitlement.FILE_ATTACHMENTS);
        }

        @Test void retainingCurrentAttachmentsNeedsNeitherCatalogueNorUploadPermission() {
            WorkOrder wo = buildWorkOrder(1L); var existing = attachment(10); existing.setCreatedBy(99L);
            wo.setImage(existing); wo.getFiles().add(existing);
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setImage(existing); patch.setFiles(List.of(existing));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(10L, List.of(10L)));

            workOrderService.applyAttachmentPatch(wo, patch, user);

            assertSame(existing, wo.getImage()); assertEquals(List.of(existing), wo.getFiles());
            verifyNoInteractions(fileRepository, licenseService);
        }

        @Test void aStaleRetainedFileDoesNotReattachOrRequireCatalogueAccess() {
            WorkOrder wo = buildWorkOrder(1L); var old = attachment(10); var concurrent = attachment(11);
            old.setCreatedBy(99L); wo.getFiles().add(concurrent);
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setFiles(List.of(old));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(null, List.of(10L)));

            workOrderService.applyAttachmentPatch(wo, patch, user);

            assertEquals(List.of(concurrent), wo.getFiles());
            verifyNoInteractions(fileRepository, licenseService);
        }

        @Test void aClaimedUploadUsesDatabaseAuthorAndCannotAttachAnotherUsersFile() {
            role.getCreatePermissions().add(PermissionEntity.FILES);
            WorkOrder wo = buildWorkOrder(1L); var claimed = attachment(10); var stored = attachment(10);
            stored.setCreatedBy(99L);
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(stored));
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setFiles(List.of(claimed));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(null, List.of()));

            assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getHttpStatus());
            assertTrue(wo.getFiles().isEmpty()); verifyNoInteractions(licenseService);
        }

        @Test void anotherCompanyOrMissingFileCannotUseTheOwnUploadException() {
            WorkOrder wo = buildWorkOrder(1L); var claimed = attachment(10);
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.empty());
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setFiles(List.of(claimed));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(null, List.of()));

            assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getHttpStatus());
            assertTrue(wo.getFiles().isEmpty()); verifyNoInteractions(licenseService);
        }

        @Test void anOwnUploadStillNeedsCurrentCreatePermissionPlanAndLicense() {
            WorkOrder wo = buildWorkOrder(1L); var uploaded = attachment(10);
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(uploaded));
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setFiles(List.of(uploaded));
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(null, List.of()));
            // No entitlement, then no create permission, then no subscription feature.
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getHttpStatus());
            when(licenseService.hasEntitlement(LicenseEntitlement.FILE_ATTACHMENTS)).thenReturn(true);
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getHttpStatus());
            role.getCreatePermissions().add(PermissionEntity.FILES);
            assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getHttpStatus());
            assertTrue(wo.getFiles().isEmpty());
        }

        @Test void catalogueAdditionStillRequiresItsExistingReadPermission() {
            WorkOrder wo = buildWorkOrder(1L); var fromCatalogue = attachment(10);
            role.getCreatePermissions().add(PermissionEntity.FILES);
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(fromCatalogue));

            assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                    () -> workOrderService.addFiles(1L, List.of(fromCatalogue), user)).getHttpStatus());
            verify(workOrderRepository, never()).save(any());
            verifyNoInteractions(licenseService);
        }

        @Test void attachmentOnlyPatchUsesLockedBusinessFieldsAndIncomingPresence() {
            WorkOrder wo = buildWorkOrder(1L); var oldImage = attachment(10); var retained = attachment(11);
            wo.setImage(oldImage); wo.getFiles().add(retained); wo.setArchived(true);
            WorkOrderPatchDTO current = new WorkOrderPatchDTO();
            current.setTitle(wo.getTitle()); current.setDescription(wo.getDescription());
            current.setArchived(true); current.setPriority(Priority.HIGH); current.setEstimatedDuration(8);
            current.setImage(oldImage); current.setFiles(List.of(retained));
            current.setCustomFields(List.of(new CustomFieldValuePostDTO()));
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(workOrderMapper.toPatchDto(wo)).thenReturn(current);
            WorkOrderPatchDTO request = new WorkOrderPatchDTO(); request.setImage(null);
            request.setTitle("must not overwrite the current title");
            request.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(10L, null));
            WorkOrderService spy = spy(workOrderService);
            doAnswer(call -> {
                WorkOrderPatchDTO effective = call.getArgument(1);
                assertEquals(wo.getTitle(), effective.getTitle());
                assertEquals(wo.getDescription(), effective.getDescription());
                assertTrue(effective.isArchived()); assertEquals(Priority.HIGH, effective.getPriority());
                assertEquals(8, effective.getEstimatedDuration());
                assertTrue(effective.isImagePresent()); assertFalse(effective.isFilesPresent());
                assertTrue(effective.getCustomFields().isEmpty());
                spy.applyAttachmentPatch(wo, effective, user);
                return wo;
            }).when(spy).update(eq(1L), any(), eq(user));
            doNothing().when(spy).patchNotify(any(), any(), any());

            assertSame(wo, spy.patch(1L, request, user, true));

            assertNull(wo.getImage()); assertEquals(List.of(retained), wo.getFiles());
            var order = inOrder(workOrderRepository, em, workOrderMapper);
            order.verify(workOrderRepository).findForUpdate(1L, company.getId());
            order.verify(em).refresh(wo);
            order.verify(workOrderMapper).toPatchDto(wo);
            verifyNoInteractions(customFieldValueService, fileRepository, licenseService, workflowService);
        }

        @Test void attachmentOnlyPatchStillRequiresWorkOrderEditAccess() {
            WorkOrder wo = buildWorkOrder(1L); wo.setCreatedBy(99L); role.getEditOtherPermissions().clear();
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            WorkOrderPatchDTO request = new WorkOrderPatchDTO(); request.setImage(null);

            assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                    () -> workOrderService.patch(1L, request, user, true)).getHttpStatus());
            verifyNoInteractions(workOrderMapper, fileRepository);
        }

        @Test void staleImageBaseRejectsWithoutChangingTheCurrentImage() {
            WorkOrder wo = buildWorkOrder(1L); var a = attachment(10); var b = attachment(11);
            wo.setImage(b);
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setImage(null);
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(a.getId(), null));
            assertEquals(HttpStatus.CONFLICT, assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getHttpStatus());
            assertSame(b, wo.getImage()); verifyNoInteractions(fileRepository);
        }

        @Test void partialAttachmentsBaseDoesNotUseLegacyBehavior() {
            WorkOrder wo = buildWorkOrder(1L); wo.getFiles().add(attachment(10));
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO(); patch.setFiles(List.of());
            patch.setAttachmentsBase(new WorkOrderPatchDTO.AttachmentsBase(null, null));
            assertEquals("ATTACHMENTS_BASE_REQUIRED", assertThrows(CustomException.class,
                    () -> workOrderService.applyAttachmentPatch(wo, patch, user)).getMessage());
            assertEquals(1, wo.getFiles().size());
        }

        @Test void repeatedOfflineAdditionIsASetAndAnImageConflictWritesNothing() {
            WorkOrder wo = buildWorkOrder(1L); var a = attachment(10); var b = attachment(11);
            wo.getFiles().add(a); wo.setImage(a);
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            var refused = workOrderService.applyOfflineAttachments(1, List.of(b), b, 99L, true, user);
            assertTrue(refused.conflict()); assertEquals(List.of(a), wo.getFiles()); assertSame(a, wo.getImage());
            verify(workOrderRepository, never()).saveAndFlush(any());
            var applied = workOrderService.applyOfflineAttachments(1, List.of(a, b), null, null, false, user);
            assertNull(applied.error()); assertEquals(List.of(a, b), wo.getFiles());
        }
    }

    @Nested
    class AddFilesTests {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.empty());
            assertThrows(CustomException.class,
                    () -> workOrderService.addFiles(1L, List.of(new com.grash.model.File()), user));
        }

        @Test
        void cannotEdit_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            role.getEditOtherPermissions().clear();
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));

            assertThrows(CustomException.class,
                    () -> workOrderService.addFiles(1L, List.of(new com.grash.model.File()), user));
        }

        @Test
        void addsFilesAndReturnsUpdatedList() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

            com.grash.model.File f = new com.grash.model.File();
            f.setId(10L);
            f.setName("file.txt");
            role.getViewPermissions().add(PermissionEntity.FILES);
            f.setCreatedBy(user.getId());
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(f));

            List<com.grash.model.File> result = workOrderService.addFiles(1L, List.of(f), user);

            assertEquals(1, result.size());
            assertEquals("file.txt", result.get(0).getName());
            verify(workOrderRepository).save(wo);
        }

        @Test
        void fileNotViewable_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            com.grash.model.File f = new com.grash.model.File();
            f.setId(10L);
            f.setName("private.txt");
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(f));

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.addFiles(1L, List.of(f), user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
            verify(workOrderRepository, never()).save(any());
        }

        @Test
        void viewableFilesAreAddedAndSaved() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            role.getViewPermissions().add(PermissionEntity.FILES);
            role.getViewOtherPermissions().add(PermissionEntity.FILES);
            com.grash.model.File f = new com.grash.model.File();
            f.setId(10L);
            f.setName("file.txt");
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(f));
            when(workOrderRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

            List<com.grash.model.File> result = workOrderService.addFiles(1L, List.of(f), user);

            assertEquals(1, result.size());
            assertEquals("file.txt", result.get(0).getName());
            verify(fileRepository).findByIdAndCompany_Id(10L, company.getId());
            verify(workOrderRepository).save(wo);
        }

        @Test
        void oneFileNotViewable_throwsForbiddenAndNothingSaved() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            role.getViewPermissions().add(PermissionEntity.FILES);
            com.grash.model.File viewable = new com.grash.model.File();
            viewable.setId(10L);
            viewable.setName("viewable.txt");
            viewable.setCreatedBy(user.getId());
            com.grash.model.File hidden = new com.grash.model.File();
            hidden.setId(11L);
            hidden.setName("hidden.txt");
            hidden.setCreatedBy(99L);
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(fileRepository.findByIdAndCompany_Id(10L, company.getId())).thenReturn(Optional.of(viewable));
            when(fileRepository.findByIdAndCompany_Id(11L, company.getId())).thenReturn(Optional.of(hidden));

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.addFiles(1L, List.of(viewable, hidden), user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
            verify(workOrderRepository, never()).save(any());
        }
    }

    @Nested
    class RemoveFileTests {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.empty());
            assertThrows(CustomException.class,
                    () -> workOrderService.removeFile(1L, 10L, user));
        }

        @Test
        void cannotEdit_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            role.getEditOtherPermissions().clear();
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));

            assertThrows(CustomException.class,
                    () -> workOrderService.removeFile(1L, 10L, user));
        }

        @Test
        void removesExistingFile() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            com.grash.model.File f = new com.grash.model.File();
            f.setId(10L);
            wo.setFiles(new ArrayList<>(List.of(f)));
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

            List<com.grash.model.File> result = workOrderService.removeFile(1L, 10L, user);

            assertTrue(result.isEmpty());
            verify(workOrderRepository).save(wo);
        }

        @Test
        void fileNotFoundInList_stillSaves() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(user.getId());
            wo.setFiles(new ArrayList<>());
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));

            List<com.grash.model.File> result = workOrderService.removeFile(1L, 99L, user);

            assertTrue(result.isEmpty());
            verify(workOrderRepository).save(wo);
        }
    }

    @Nested
    class CountUrgent {

        @Test
        void countUrgent_returnsCount() {
            when(workOrderRepository.count(any(Specification.class))).thenReturn(3L);
            Integer result = workOrderService.countUrgent(user);
            assertEquals(3, result);
        }

        @Test
        void countUrgent_zeroWhenNone() {
            when(workOrderRepository.count(any(Specification.class))).thenReturn(0L);
            Integer result = workOrderService.countUrgent(user);
            assertEquals(0, result);
        }
    }

    @Nested
    class PatchForbiddenNotFound {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.empty());
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.patch(1L, new WorkOrderPatchDTO(), user));
            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }

        @Test
        void cannotEdit_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            role.getEditOtherPermissions().clear();
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.patch(1L, new WorkOrderPatchDTO(), user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void archived_workflowExecuted() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setArchived(false);
            WorkOrder woAfterPatch = buildWorkOrder(1L);
            woAfterPatch.setArchived(true);
            when(workOrderRepository.findForUpdate(1L, company.getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(workOrderRepository.existsById(1L)).thenReturn(true);
            when(workOrderMapper.updateWorkOrder(any(), any())).thenReturn(woAfterPatch);
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            doNothing().when(em).refresh(any());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong()))
                    .thenReturn(List.of(new Workflow()));

            workOrderService.patch(1L, new WorkOrderPatchDTO(), user);

            verify(workflowService).runWorkOrder(any(Workflow.class), any(WorkOrder.class));
        }
    }

    @Nested
    class UpdateNotFound {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.existsById(1L)).thenReturn(false);
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.update(1L, new WorkOrderPatchDTO(), user));
            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }
    }

    @Nested
    class UpdateCustomFields {

        @Test
        void customFieldsNotEmpty_callsSetCustomFields() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCompany(company);
            WorkOrderPatchDTO patch = new WorkOrderPatchDTO();
            patch.setCustomFields(List.of(new CustomFieldValuePostDTO()));

            when(workOrderRepository.existsById(1L)).thenReturn(true);
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            when(workOrderMapper.updateWorkOrder(any(), any())).thenReturn(wo);
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            doNothing().when(em).refresh(any());
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());

            workOrderService.update(1L, patch, user);

            verify(customFieldValueService).setCustomFields(
                    any(), anyList(), anyList(), any(), any(), any());
        }
    }

    @Nested
    class SaveAndFlushWithWebhookCategoryChanged {

        private WorkOrder original;
        private WorkOrder updated;

        @BeforeEach
        void init() {
            original = buildWorkOrder(1L);
            original.setCategory(buildCategory(10L, "Old"));
            updated = buildWorkOrder(1L);
            updated.setCategory(buildCategory(11L, "New"));
        }

        private void stubBase() {
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            doNothing().when(em).refresh(any());
        }

        @Test
        void firesNewCategoryWebhook_whenCategoryChanged() {
            stubBase();
            workOrderService.saveAndFlushWithWebhook(updated, company, original);
            verify(webhookDispatchService, atLeastOnce()).dispatchWebhook(
                    eq(company), eq(WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }

        @Test
        void doesNotFireCategoryWebhook_whenCategoryUnchanged() {
            updated.setCategory(buildCategory(10L, "Old"));
            stubBase();
            workOrderService.saveAndFlushWithWebhook(updated, company, original);
            verify(webhookDispatchService, never()).dispatchWebhook(
                    eq(company), eq(WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER),
                    anyMap(), anyString(), any(), any(), any(), any(), any(), any());
        }
    }

    @Nested
    class ChangeStatusPMSchedule {

        private WorkOrder wo;

        private void stubCompletion(Status previousStatus, WorkOrder latestWorkOrderOfPM) {
            wo = buildWorkOrder(1L);
            wo.setAsset(buildAsset(10L));
            wo.getAsset().setStatus(AssetStatus.DOWN);
            wo.setStatus(previousStatus);
            wo.setFirstTimeToReact(null);
            Schedule schedule = new Schedule();
            schedule.setId(42L);
            PreventiveMaintenance pm = new PreventiveMaintenance();
            pm.setId(7L);
            pm.setSchedule(schedule);
            wo.setParentPreventiveMaintenance(pm);

            when(workOrderRepository.findForUpdate(1L, user.getCompany().getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                saved.setCompletedOn(new Date());
                return saved;
            });
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            doNothing().when(em).refresh(any());
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(workflowService.findByMainConditionAndCompany(any(), anyLong()))
                    .thenReturn(Collections.emptyList());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());
            lenient().when(workOrderRepository.findByParentPreventiveMaintenance_Id(eq(7L), any()))
                    .thenReturn(new PageImpl<>(Collections.singletonList(
                            latestWorkOrderOfPM == null ? wo : latestWorkOrderOfPM)));
        }

        private WorkOrderChangeStatusDTO completeDto() {
            WorkOrderChangeStatusDTO dto = new WorkOrderChangeStatusDTO();
            dto.setStatus(Status.COMPLETE);
            dto.setFeedback("Completed on site");
            return dto;
        }

        @Test
        void transitionToComplete_withParentPM_schedulesNextJob() {
            stubCompletion(Status.OPEN, null);

            workOrderService.changeStatus(completeDto(), 1L, user, "ios");

            verify(scheduleService).scheduleNextWorkOrderJobAfterCompletion(eq(42L), any());
        }

        @Test
        void alreadyComplete_doesNotScheduleAnotherJob() {
            stubCompletion(Status.COMPLETE, null);

            workOrderService.changeStatus(completeDto(), 1L, user, "ios");

            verify(scheduleService, never()).scheduleNextWorkOrderJobAfterCompletion(anyLong(), any());
        }

        @Test
        void olderWorkOrderOfPM_doesNotScheduleAnotherJob() {
            stubCompletion(Status.OPEN, buildWorkOrder(2L));

            workOrderService.changeStatus(completeDto(), 1L, user, "ios");

            verify(scheduleService, never()).scheduleNextWorkOrderJobAfterCompletion(anyLong(), any());
        }
    }

    @Nested
    class ChangeStatusRequesterWithId {

        @Test
        void requesterWithId_sendsNotification() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setAsset(buildAsset(10L));
            wo.getAsset().setStatus(AssetStatus.DOWN);
            wo.setStatus(Status.OPEN);
            wo.setFirstTimeToReact(null);
            Request req = new Request();
            req.setCreatedBy(5L);
            wo.setParentRequest(req);
            User requester = buildUser(5L);

            WorkOrderChangeStatusDTO dto = new WorkOrderChangeStatusDTO();
            dto.setBaseRevision(0L); dto.setActiveTimerRuns(List.of()); dto.setFeedback("Completed on site");
            dto.setStatus(Status.COMPLETE);

            when(workOrderRepository.findForUpdate(1L, user.getCompany().getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                saved.setCompletedOn(new Date());
                return saved;
            });
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            doNothing().when(em).refresh(any());
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(Collections.emptyList());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());
            when(mailServiceFactory.getMailService()).thenReturn(mailService);
            when(userService.findById(5L)).thenReturn(Optional.of(requester));
            generalPreferences.setWoUpdateForRequesters(true);

            workOrderService.changeStatus(dto, 1L, user, "ios");

            verify(notificationService).create(any(Notification.class));
        }

        @Test
        void requesterAccountDeleted_changesStatusWithoutNotifying() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setAsset(buildAsset(10L));
            wo.setStatus(Status.OPEN);
            wo.setFirstTimeToReact(null);
            Request req = new Request();
            req.setCreatedBy(5L);
            req.setContact("requester@example.com");
            wo.setParentRequest(req);

            WorkOrderChangeStatusDTO dto = new WorkOrderChangeStatusDTO();
            dto.setBaseRevision(0L);
            dto.setActiveTimerRuns(List.of());
            dto.setFeedback("Completed on site");
            dto.setStatus(Status.COMPLETE);

            when(workOrderRepository.findForUpdate(1L, user.getCompany().getId())).thenReturn(Optional.of(wo));
            when(workOrderRepository.saveAndFlush(any())).thenAnswer(inv -> {
                WorkOrder saved = inv.getArgument(0);
                saved.setId(1L);
                saved.setCompletedOn(new Date());
                return saved;
            });
            when(workOrderMapper.toShowDto(any())).thenReturn(new com.grash.dto.workOrder.WorkOrderShowDTO());
            doNothing().when(em).refresh(any());
            when(laborService.findRunningByWorkOrder(1L)).thenReturn(Collections.emptyList());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(workOrderRepository.findByAsset_Id(10L)).thenReturn(Collections.emptyList());
            when(userService.findById(5L)).thenReturn(Optional.empty());
            generalPreferences.setWoUpdateForRequesters(true);

            WorkOrder result = workOrderService.changeStatus(dto, 1L, user, "ios");

            assertEquals(Status.COMPLETE, result.getStatus());
            verify(userService).findById(5L);
            verify(notificationService, never()).create(any(Notification.class));
            verify(mailService, never()).sendMessageUsingThymeleafTemplate(any(), any(), anyMap(), any(), any(), any());
        }
    }

    @Nested
    class SendReportNotFoundAndDenied {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findById(1L)).thenReturn(Optional.empty());
            WorkOrderSendReportDTO dto = new WorkOrderSendReportDTO();
            dto.setCustomers(List.of(buildCustomer(1L)));
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.sendReport(1L, dto, user));
            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }

        @Test
        void noPermission_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            role.getViewPermissions().remove(PermissionEntity.WORK_ORDERS);
            WorkOrderSendReportDTO dto = new WorkOrderSendReportDTO();
            dto.setCustomers(List.of(buildCustomer(1L)));
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.sendReport(1L, dto, user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void noViewOtherAndNotCreatorOrAssigned_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            wo.setAssignedTo(new ArrayList<>());
            wo.setPrimaryUser(buildUser(99L));
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            role.getViewOtherPermissions().remove(PermissionEntity.WORK_ORDERS);
            WorkOrderSendReportDTO dto = new WorkOrderSendReportDTO();
            dto.setCustomers(List.of(buildCustomer(1L)));
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.sendReport(1L, dto, user));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }
    }

    @Nested
    class GenerateReportNotFoundAndDenied {

        @Test
        void notFound_throwsNotFound() {
            when(workOrderRepository.findById(1L)).thenReturn(Optional.empty());
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.generateReport(1L, user, new ReportConfig()));
            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }

        @Test
        void noPermission_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            role.getViewPermissions().remove(PermissionEntity.WORK_ORDERS);
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.generateReport(1L, user, new ReportConfig()));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void noViewOtherAndNotCreatorOrAssigned_throwsForbidden() {
            WorkOrder wo = buildWorkOrder(1L);
            wo.setCreatedBy(99L);
            wo.setAssignedTo(new ArrayList<>());
            wo.setPrimaryUser(buildUser(99L));
            when(workOrderRepository.findById(1L)).thenReturn(Optional.of(wo));
            role.getViewOtherPermissions().remove(PermissionEntity.WORK_ORDERS);
            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.generateReport(1L, user, new ReportConfig()));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }
    }

    @Nested
    class ImportWorkOrderTests {

        @Test
        void loadsExistingWorkOrdersInOrderedBatchesWithoutPerRowRefresh() {
            List<Long> ids = java.util.stream.LongStream.rangeClosed(1, 1001).boxed().toList();
            var reversed = new ArrayList<>(ids);
            Collections.reverse(reversed);
            reversed.add(1L);

            workOrderService.findByIdsAndCompanyForUpdate(reversed, company.getId());

            var calls = inOrder(workOrderRepository);
            calls.verify(workOrderRepository).findAllForUpdate(ids.subList(0, 500), company.getId());
            calls.verify(workOrderRepository).findAllForUpdate(ids.subList(500, 1000), company.getId());
            calls.verify(workOrderRepository).findAllForUpdate(List.of(1001L), company.getId());
            calls.verifyNoMoreInteractions();
            verifyNoInteractions(em);
        }

        private WorkOrder givenWorkOrder() {
            return new WorkOrder();
        }

        @Test
        void sameStatusImportChangesProtectedFeedbackOnceWithoutANewCounter() {
            WorkOrder workOrder = givenWorkOrder(); workOrder.setId(11L); workOrder.setStatus(Status.OPEN);
            workOrder.setFeedback("Before"); workOrder.setTimerStatusRevision(6);
            WorkOrderImportDTO dto = WorkOrderImportDTO.builder().title("Imported").description("Description")
                    .status("Open").priority("NONE").requiredSignature("No").archived("false")
                    .feedback("After").assignedToEmails(List.of()).customersNames(List.of()).build();
            lenient().when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            lenient().when(customSequenceService.getNextWorkOrderSequence(any())).thenReturn(1L);
            workOrderService.importWorkOrder(workOrder, dto, company);
            assertEquals(Status.OPEN, workOrder.getStatus()); assertEquals(7, workOrder.getTimerStatusRevision());
            workOrderService.importWorkOrder(workOrder, dto, company);
            assertEquals(7, workOrder.getTimerStatusRevision());
        }

        @Test
        void importWorkOrder_setsAllFields() {
            WorkOrder workOrder = givenWorkOrder();
            User completedBy = buildUser(20L);
            completedBy.setEmail("tech@company.com");
            Customer customer = buildCustomer(30L);
            customer.setName("Client Inc");

            WorkOrderImportDTO dto = WorkOrderImportDTO.builder()
                    .title("Imported WO")
                    .description("Desc")
                    .status("Open")
                    .priority("HIGH")
                    .estimatedDuration(3.0)
                    .dueDate(45000.0)
                    .requiredSignature("Yes")
                    .category("Electrical")
                    .locationName("Warehouse")
                    .teamName("Team Alpha")
                    .primaryUserEmail("lead@company.com")
                    .assignedToEmails(List.of("tech@company.com"))
                    .assetName("Generator")
                    .completedByEmail("tech@company.com")
                    .completedOn(46000.0)
                    .archived("false")
                    .feedback("All good")
                    .customersNames(List.of("Client Inc"))
                    .build();

            lenient().when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            lenient().when(customSequenceService.getNextWorkOrderSequence(any())).thenReturn(1L);
            when(workOrderCategoryService.getOrCreate("Electrical", company.getCompanySettings()))
                    .thenReturn(buildCategory(100L, "Electrical"));
            Location expectedLoc = new Location();
            expectedLoc.setId(200L);
            expectedLoc.setName("Warehouse");
            expectedLoc.setCompany(company);
            when(locationService.findByNameIgnoreCaseAndCompany("Warehouse", company.getId()))
                    .thenReturn(List.of(expectedLoc));
            Team expectedTeam = new Team();
            expectedTeam.setId(300L);
            expectedTeam.setName("Team Alpha");
            expectedTeam.setCompany(company);
            expectedTeam.setUsers(new ArrayList<>());
            when(teamService.findByNameIgnoreCaseAndCompany("Team Alpha", company.getId()))
                    .thenReturn(Optional.of(expectedTeam));
            User expectedPrimaryUser = new User();
            expectedPrimaryUser.setId(99L);
            expectedPrimaryUser.setEmail("lead@company.com");
            expectedPrimaryUser.setCompany(company);
            expectedPrimaryUser.setRole(role);
            expectedPrimaryUser.setEnabled(true);
            expectedPrimaryUser.setUserSettings(new UserSettings());
            when(userService.findByEmailAndCompany("lead@company.com", company.getId()))
                    .thenReturn(Optional.of(expectedPrimaryUser));
            when(userService.findByEmailAndCompany("tech@company.com", company.getId()))
                    .thenReturn(Optional.of(completedBy));
            Asset expectedAsset = new Asset();
            expectedAsset.setId(400L);
            expectedAsset.setName("Generator");
            expectedAsset.setCompany(company);
            when(assetService.findByNameIgnoreCaseAndCompany("Generator", company.getId()))
                    .thenReturn(List.of(expectedAsset));
            when(customerService.findByNameIgnoreCaseAndCompany("Client Inc", company.getId()))
                    .thenReturn(Optional.of(customer));

            workOrderService.importWorkOrder(workOrder, dto, company);

            assertEquals("Imported WO", workOrder.getTitle());
            assertEquals("Desc", workOrder.getDescription());
            assertEquals(Priority.HIGH, workOrder.getPriority());
            assertEquals(3.0, workOrder.getEstimatedDuration(), 0.001);
            assertNotNull(workOrder.getCategory());
            assertEquals("Electrical", workOrder.getCategory().getName());
            assertNotNull(workOrder.getLocation());
            assertEquals("Warehouse", workOrder.getLocation().getName());
            assertNotNull(workOrder.getTeam());
            assertEquals("Team Alpha", workOrder.getTeam().getName());
            assertNotNull(workOrder.getPrimaryUser());
            assertEquals(1, workOrder.getAssignedTo().size());
            assertNotNull(workOrder.getAsset());
            assertEquals("Generator", workOrder.getAsset().getName());
            assertEquals(company, workOrder.getCompany());
            assertNotNull(workOrder.getDueDate());
            assertEquals("WO000001", workOrder.getCustomId());
            assertTrue(workOrder.isRequiredSignature());
            assertNotNull(workOrder.getCompletedBy());
            assertEquals("tech@company.com", workOrder.getCompletedBy().getEmail());
            assertNotNull(workOrder.getCompletedOn());
            assertFalse(workOrder.isArchived());
            assertEquals(Status.OPEN, workOrder.getStatus());
            assertEquals("All good", workOrder.getFeedback());
            assertEquals(1, workOrder.getCustomers().size());
            assertEquals("Client Inc", workOrder.getCustomers().get(0).getName());
            verify(licenseService).hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS);
        }

        @Test
        void importWorkOrder_whenCompletedByNotFound_doesNotSetCompletedBy() {
            WorkOrder workOrder = givenWorkOrder();
            WorkOrderImportDTO dto = WorkOrderImportDTO.builder()
                    .title("WO no completed")
                    .description("Desc")
                    .status("Complete")
                    .priority("LOW")
                    .estimatedDuration(1.0)
                    .requiredSignature("No")
                    .archived("true")
                    .primaryUserEmail("lead@company.com")
                    .completedByEmail("nonexistent@company.com")
                    .customersNames(new ArrayList<>())
                    .assignedToEmails(new ArrayList<>())
                    .build();

            lenient().when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            lenient().when(customSequenceService.getNextWorkOrderSequence(any())).thenReturn(1L);
            lenient().when(workOrderCategoryService.findByNameIgnoreCaseAndCompanySettings(any(), any()))
                    .thenReturn(Optional.empty());
            lenient().when(locationService.findByNameIgnoreCaseAndCompany(any(), any())).thenReturn(new ArrayList<>());
            lenient().when(teamService.findByNameIgnoreCaseAndCompany(any(), any())).thenReturn(Optional.empty());
            lenient().when(userService.findByEmailAndCompany("lead@company.com", company.getId()))
                    .thenReturn(Optional.of(buildUser(99L)));
            lenient().when(userService.findByEmailAndCompany("nonexistent@company.com", company.getId()))
                    .thenReturn(Optional.empty());
            lenient().when(assetService.findByNameIgnoreCaseAndCompany(any(), any())).thenReturn(new ArrayList<>());

            workOrderService.importWorkOrder(workOrder, dto, company);

            assertNull(workOrder.getCompletedBy());
            assertNull(workOrder.getCompletedOn());
            assertEquals(Status.COMPLETE, workOrder.getStatus());
            assertTrue(workOrder.isArchived());
            assertFalse(workOrder.isRequiredSignature());
            assertTrue(workOrder.getCustomers().isEmpty());
            assertNull(workOrder.getDueDate());
        }

        @Test
        void importWorkOrder_whenCustomerNotFound_doesNotAddCustomer() {
            WorkOrder workOrder = givenWorkOrder();
            WorkOrderImportDTO dto = WorkOrderImportDTO.builder()
                    .title("WO customer miss")
                    .description("Desc")
                    .status("Open")
                    .priority("NONE")
                    .estimatedDuration(1.0)
                    .requiredSignature("No")
                    .archived("false")
                    .primaryUserEmail("lead@company.com")
                    .customersNames(List.of("Mystery Corp"))
                    .assignedToEmails(new ArrayList<>())
                    .build();

            lenient().when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(true);
            lenient().when(customSequenceService.getNextWorkOrderSequence(any())).thenReturn(1L);
            lenient().when(workOrderCategoryService.findByNameIgnoreCaseAndCompanySettings(any(), any()))
                    .thenReturn(Optional.empty());
            lenient().when(locationService.findByNameIgnoreCaseAndCompany(any(), any())).thenReturn(new ArrayList<>());
            lenient().when(teamService.findByNameIgnoreCaseAndCompany(any(), any())).thenReturn(Optional.empty());
            lenient().when(userService.findByEmailAndCompany("lead@company.com", company.getId()))
                    .thenReturn(Optional.of(buildUser(99L)));
            lenient().when(assetService.findByNameIgnoreCaseAndCompany(any(), any())).thenReturn(new ArrayList<>());
            lenient().when(customerService.findByNameIgnoreCaseAndCompany("Mystery Corp", company.getId()))
                    .thenReturn(Optional.empty());

            workOrderService.importWorkOrder(workOrder, dto, company);

            assertTrue(workOrder.getCustomers().isEmpty());
        }

        @Test
        void importWorkOrder_throwsWhenUsageLimitExceeded() {
            WorkOrder workOrder = givenWorkOrder();
            WorkOrderImportDTO dto = WorkOrderImportDTO.builder()
                    .title("Limit WO")
                    .description("Desc")
                    .status("Open")
                    .priority("NONE")
                    .estimatedDuration(1.0)
                    .requiredSignature("No")
                    .archived("false")
                    .customersNames(new ArrayList<>())
                    .assignedToEmails(new ArrayList<>())
                    .build();

            when(licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)).thenReturn(false);
            when(workOrderRepository.hasMoreActiveThan(eq(company.getId()), anyLong())).thenReturn(true);

            CustomException ex = assertThrows(CustomException.class,
                    () -> workOrderService.importWorkOrder(workOrder, dto, company));
            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }
    }

    @Nested
    class GeneratePdfBytes {

        private WorkOrder wo;
        private ReportConfig config;

        @BeforeEach
        void init() {
            wo = buildWorkOrder(1L);
            wo.setPrimaryUser(buildUser(50L));
            wo.setAssignedTo(new ArrayList<>(List.of(buildUser(20L))));
            wo.setCustomers(new ArrayList<>(List.of(buildCustomer(60L))));
            config = new ReportConfig();
            when(storageServiceFactory.getStorageService()).thenReturn(storageService);
            lenient().when(storageService.exists(anyString())).thenReturn(false);
            lenient().when(storageService.download(any(com.grash.model.File.class))).thenReturn(null);
            when(taskService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(partQuantityService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(laborService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(relationService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(additionalCostService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(workOrderHistoryService.findByWorkOrder(1L)).thenReturn(Collections.emptyList());
            lenient().when(commentService.findByCriteria(any(), any())).thenReturn(Collections.emptyList());
            lenient().when(brandingService.getMailBackgroundColor()).thenReturn("#5569ff");
            lenient().when(thymeleafTemplateEngine.process(eq("work-order-report.html"), any()))
                    .thenReturn("<html><body></body></html>");
        }

        @Test
        void returnsNonNullPdfBytes() {
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
        }

        @Test
        void allConfigDisabled_skipsCostAndCommentQueries() {
            config.setCost(false);
            config.setComments(false);
            config.setWorkOrderHistory(false);
            config.setRelations(false);
            config.setFiles(false);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(partQuantityService, never()).findByWorkOrder(anyLong());
            verify(laborService, never()).findByWorkOrder(anyLong());
            verify(relationService, never()).findByWorkOrder(anyLong());
            verify(additionalCostService, never()).findByWorkOrder(anyLong());
            verify(workOrderHistoryService, never()).findByWorkOrder(anyLong());
            verify(commentService, never()).findByCriteria(any(), any());
        }

        @Test
        void createdByNull_skipsCreatorLookup() {
            wo.setCreatedBy(null);

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
        }

        @Test
        void createdByNotNull_queriesCreator() {
            wo.setCreatedBy(user.getId());
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(userService).findById(user.getId());
        }

        @Test
        void primaryUserNull_doesNotThrow() {
            wo.setPrimaryUser(null);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
        }

        @Test
        void workOrderHasImage_setsStoragePathInContext() {
            com.grash.model.File image = new com.grash.model.File();
            image.setId(100L);
            image.setName("wo-image.png");
            image.setPath("images/wo-image.png");
            wo.setImage(image);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("images/wo-image.png",
                    captor.getValue().getVariable("workOrderImagePath"));
        }

        @Test
        void workOrderHasNoImage_workOrderImagePathNull() {
            wo.setImage(null);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertNull(captor.getValue().getVariable("workOrderImagePath"));
        }

        @Test
        void companyHasLogo_setsStoragePathInContext() {
            com.grash.model.File logo = new com.grash.model.File();
            logo.setId(200L);
            logo.setName("logo.png");
            logo.setPath("logos/logo.png");
            company.setLogo(logo);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("logos/logo.png",
                    captor.getValue().getVariable("companyLogo"));
        }

        @Test
        void companyHasNoLogo_companyLogoNull() {
            company.setLogo(null);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertNull(captor.getValue().getVariable("companyLogo"));
        }

        @Test
        void tasksWithImages_setStoragePathsInContext() {
            com.grash.model.File taskImage = new com.grash.model.File();
            taskImage.setId(300L);
            taskImage.setName("task-img.png");
            taskImage.setPath("images/task-img.png");
            com.grash.model.File taskImage2 = new com.grash.model.File();
            taskImage2.setId(301L);
            taskImage2.setName("task-img2.png");
            taskImage2.setPath("images/task-img2.png");

            TaskBase taskBase = new TaskBase();
            taskBase.setId(10L);
            taskBase.setLabel("Inspection");
            taskBase.setCompany(company);
            Task task = new Task();
            task.setId(10L);
            task.setTaskBase(taskBase);
            task.setImages(new ArrayList<>(List.of(taskImage, taskImage2)));
            task.setWorkOrder(wo);
            task.setNotes("notes");

            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            when(taskService.findByWorkOrder(1L)).thenReturn(List.of(task));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            Map<Long, String[]> tasksImagesPaths =
                    (Map<Long, String[]>) captor.getValue().getVariable("tasksImagesPaths");
            assertArrayEquals(new String[]{"images/task-img.png", "images/task-img2.png"},
                    tasksImagesPaths.get(10L));
        }

        @Test
        void tasksWithNoImages_emptyTaskImagePaths() {
            TaskBase taskBase = new TaskBase();
            taskBase.setId(10L);
            taskBase.setLabel("Check");
            taskBase.setCompany(company);
            Task task = new Task();
            task.setId(10L);
            task.setTaskBase(taskBase);
            task.setImages(new ArrayList<>());
            task.setWorkOrder(wo);

            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            when(taskService.findByWorkOrder(1L)).thenReturn(List.of(task));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            Map<Long, String[]> tasksImagesPaths =
                    (Map<Long, String[]>) captor.getValue().getVariable("tasksImagesPaths");
            assertEquals(0, tasksImagesPaths.get(10L).length);
            verify(storageService, never()).generateSignedUrl(any(com.grash.model.File.class), anyLong());
        }

        @Test
        void commentsWithFiles_setStoragePathsInContext() {
            com.grash.model.File commentFile = new com.grash.model.File();
            commentFile.setId(400L);
            commentFile.setName("attachment.jpg");
            commentFile.setPath("files/attachment.jpg");

            Comment comment = new Comment();
            comment.setId(10L);
            comment.setContent("Nice work");
            comment.setWorkOrder(wo);
            comment.setUser(user);
            comment.setFiles(new ArrayList<>(List.of(commentFile)));

            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            when(commentService.findByCriteria(any(), any())).thenReturn(List.of(comment));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            Map<Long, String[]> commentFilesPaths =
                    (Map<Long, String[]>) captor.getValue().getVariable("commentFilesPaths");
            assertArrayEquals(new String[]{"files/attachment.jpg"}, commentFilesPaths.get(10L));
        }

        @Test
        void workOrderWithFiles_onlyImagesIncludedAsStoragePaths() {
            com.grash.model.File woFile = new com.grash.model.File();
            woFile.setId(500L);
            woFile.setName("report.jpg");
            woFile.setPath("files/report.jpg");
            com.grash.model.File pdfDocument = new com.grash.model.File();
            pdfDocument.setId(501L);
            pdfDocument.setName("manual.pdf");
            pdfDocument.setPath("files/manual.pdf");
            wo.setFiles(new ArrayList<>(List.of(woFile, pdfDocument)));

            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertArrayEquals(new String[]{"files/report.jpg"},
                    (String[]) captor.getValue().getVariable("workOrderFilesPaths"));
        }

        @Test
        void workOrderWithNoFiles_noFilePaths() {
            wo.setFiles(new ArrayList<>());
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals(0, ((String[]) captor.getValue().getVariable("workOrderFilesPaths")).length);
            verify(storageService, never()).generateSignedUrl(any(com.grash.model.File.class), anyLong());
        }

        @Test
        void processTemplateCalledWithCorrectTemplateName() {
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), any());
        }

        @Test
        void templateContextContainsExpectedVariables() {
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            org.thymeleaf.context.Context ctx = captor.getValue();
            assertEquals(company.getName(), ctx.getVariable("companyName"));
            assertEquals(company.getPhone(), ctx.getVariable("companyPhone"));
            assertEquals(wo, ctx.getVariable("workOrder"));
            assertEquals(config, ctx.getVariable("reportConfig"));
            assertNotNull(ctx.getVariable("locale"));
            assertNotNull(ctx.getVariable("tasks"));
            assertNotNull(ctx.getVariable("environment"));
            assertNotNull(ctx.getVariable("messageSource"));
        }

        @Test
        void costDataIncluded_whenCostEnabled() {
            config.setCost(true);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(partQuantityService).findByWorkOrder(1L);
            verify(laborService).findByWorkOrder(1L);
            verify(additionalCostService).findByWorkOrder(1L);
        }

        @Test
        void relationsIncluded_whenRelationsEnabled() {
            config.setRelations(true);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(relationService).findByWorkOrder(1L);
        }

        @Test
        void workOrderHistoryIncluded_whenHistoryEnabled() {
            config.setWorkOrderHistory(true);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(workOrderHistoryService).findByWorkOrder(1L);
        }

        @Test
        void commentsIncluded_whenCommentsEnabled() {
            config.setComments(true);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));

            workOrderService.generatePdfBytes(wo, user, config);

            verify(commentService).findByCriteria(any(), any());
        }

        @Test
        void companyColorAppliedAsBackgroundColor() {
            company.getCompanySettings().getGeneralPreferences().setColor("#FF0000");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#ff0000", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void defaultBackgroundColorUsedWhenCompanyColorBlank() {
            company.getCompanySettings().getGeneralPreferences().setColor("");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#5569ff", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void invalidCompanyColor_fallsBackToBrandingDefault() {
            company.getCompanySettings().getGeneralPreferences().setColor("not-a-color");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#5569ff", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void functionalRgbColor_resolvedToHex() {
            company.getCompanySettings().getGeneralPreferences().setColor("rgb(16, 185, 129)");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#10b981", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void rgbaColor_alphaIgnored() {
            company.getCompanySettings().getGeneralPreferences().setColor("rgba(255, 69, 0, 0.4)");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#ff4500", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void namedColorWithSpaces_resolvedToHex() {
            company.getCompanySettings().getGeneralPreferences().setColor("Orange Red");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#ff4500", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void eightDigitHexColor_alphaStripped() {
            company.getCompanySettings().getGeneralPreferences().setColor("#5569FF22");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#5569ff", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void shortHexColor_expandedToSixDigits() {
            company.getCompanySettings().getGeneralPreferences().setColor("#F00");
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            assertEquals("#ff0000", captor.getValue().getVariable("backgroundColor"));
        }

        @Test
        void assignedToEnumeratedCorrectly() {
            User assignee1 = buildUser(20L);
            assignee1.setFirstName("Alice");
            assignee1.setLastName("Smith");
            User assignee2 = buildUser(21L);
            assignee2.setFirstName("Bob");
            assignee2.setLastName("Jones");
            wo.setAssignedTo(new ArrayList<>(List.of(assignee1, assignee2)));
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            String assignedTo = (String) captor.getValue().getVariable("assignedTo");
            assertNotNull(assignedTo);
            assertTrue(assignedTo.contains("Alice Smith"));
            assertTrue(assignedTo.contains("Bob Jones"));
        }

        @Test
        void customersEnumeratedCorrectly() {
            Customer c1 = buildCustomer(60L);
            c1.setName("Acme Corp");
            Customer c2 = buildCustomer(61L);
            c2.setName("Globex Inc");
            wo.setCustomers(new ArrayList<>(List.of(c1, c2)));
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            ArgumentCaptor<org.thymeleaf.context.Context> captor =
                    ArgumentCaptor.forClass(org.thymeleaf.context.Context.class);

            workOrderService.generatePdfBytes(wo, user, config);

            verify(thymeleafTemplateEngine).process(eq("work-order-report.html"), captor.capture());
            String customers = (String) captor.getValue().getVariable("customers");
            assertNotNull(customers);
            assertTrue(customers.contains("Acme Corp"));
            assertTrue(customers.contains("Globex Inc"));
        }

        @Test
        void storagePathImage_downloadsFromStorageAndEmbeds() throws IOException {
            com.grash.model.File image = new com.grash.model.File();
            image.setId(100L);
            image.setName("wo image.png");
            image.setPath("images/company 42/wo image.png");
            wo.setImage(image);
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            java.awt.image.BufferedImage img = new java.awt.image.BufferedImage(
                    10, 10, java.awt.image.BufferedImage.TYPE_INT_RGB);
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            javax.imageio.ImageIO.write(img, "png", baos);
            when(storageService.download("images/company 42/wo image.png")).thenReturn(baos.toByteArray());
            when(thymeleafTemplateEngine.process(eq("work-order-report.html"), any()))
                    .thenReturn("<html><body><img data-storage-path=\"images/company 42/wo image.png\"/>" +
                            "</body></html>");

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
            verify(storageService).download("images/company 42/wo image.png");
        }

        @Test
        void dataUriImage_fallsThroughToDefaultTagWorker() {
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            String tinyPng =
                    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
            when(thymeleafTemplateEngine.process(eq("work-order-report.html"), any()))
                    .thenReturn("<html><body><img src=\"data:image/png;base64," + tinyPng + "\"/></body></html>");

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
            verify(storageService, never()).download(anyString());
        }

        @Test
        void oversizedPng_replacedWithPlaceholderWithoutOom() {
            byte[] fakeHugePng = new byte[33];
            fakeHugePng[0] = (byte) 0x89;
            fakeHugePng[1] = 'P';
            fakeHugePng[2] = 'N';
            fakeHugePng[3] = 'G';
            fakeHugePng[4] = '\r';
            fakeHugePng[5] = '\n';
            fakeHugePng[6] = 0x1A;
            fakeHugePng[7] = '\n';
            fakeHugePng[16] = 0x00;
            fakeHugePng[17] = 0x00;
            fakeHugePng[18] = 0x27;
            fakeHugePng[19] = 0x10;
            fakeHugePng[20] = 0x00;
            fakeHugePng[21] = 0x00;
            fakeHugePng[22] = 0x27;
            fakeHugePng[23] = 0x10;
            when(userService.findById(user.getId())).thenReturn(Optional.of(user));
            when(storageService.download("images/huge.png")).thenReturn(fakeHugePng);
            when(thymeleafTemplateEngine.process(eq("work-order-report.html"), any()))
                    .thenReturn("<html><body><img data-storage-path=\"images/huge.png\"/></body></html>");

            byte[] result = workOrderService.generatePdfBytes(wo, user, config);

            assertNotNull(result);
            assertTrue(result.length > 0);
        }
    }

    @Nested
    class GetImageReportStoragePath {

        private Method method;

        @BeforeEach
        void init() throws Exception {
            method = PdfReportUtils.class.getDeclaredMethod(
                    "getImageReportStoragePath", com.grash.model.File.class);
            method.setAccessible(true);
        }

        private String invoke(com.grash.model.File file) throws Exception {
            return (String) method.invoke(null, file);
        }

        @Test
        void nullFile_returnsNull() throws Exception {
            assertNull(invoke(null));
        }

        @Test
        void nullPath_returnsNull() throws Exception {
            com.grash.model.File f = new com.grash.model.File();
            f.setName("photo.png");
            f.setPath(null);
            assertNull(invoke(f));
        }

        @Test
        void nonImageExtension_returnsNull() throws Exception {
            com.grash.model.File f = new com.grash.model.File();
            f.setName("document.pdf");
            f.setPath("files/document.pdf");
            assertNull(invoke(f));
        }

        @Test
        void imageFile_returnsRawStoragePath() throws Exception {
            com.grash.model.File f = new com.grash.model.File();
            f.setName("photo.jpg");
            f.setPath("images/photo.jpg");

            String result = invoke(f);

            assertEquals("images/photo.jpg", result);
        }

        @Test
        void pathWithSpacesAndParens_staysUnencoded() throws Exception {
            com.grash.model.File f = new com.grash.model.File();
            f.setName("logo (4).png");
            f.setPath("company 42/logo (4).png");

            String result = invoke(f);

            assertEquals("company 42/logo (4).png", result);
        }

        @Test
        void pathWithPlusSign_staysUnencoded() throws Exception {
            com.grash.model.File f = new com.grash.model.File();
            f.setName("a+b.png");
            f.setPath("images/a+b.png");

            String result = invoke(f);

            assertEquals("images/a+b.png", result);
        }

        @Test
        void allSupportedExtensions_areAccepted() throws Exception {
            String[] extensions = {"jpg", "jpeg", "jpe", "png", "gif", "webp", "bmp", "tif", "tiff", "svg",
                    "ico", "avif", "heic", "heif", "jfif"};
            for (String ext : extensions) {
                com.grash.model.File f = new com.grash.model.File();
                f.setName("image." + ext);
                f.setPath("images/image." + ext);
                String result = invoke(f);
                assertNotNull(result, "Extension " + ext + " should be accepted");
                assertEquals("images/image." + ext, result,
                        "Extension " + ext + " should produce the raw storage path");
            }
        }

        @Test
        void caseInsensitiveExtension() throws Exception {
            com.grash.model.File f = new com.grash.model.File();
            f.setName("Photo.PNG");
            f.setPath("images/Photo.PNG");

            String result = invoke(f);

            assertEquals("images/Photo.PNG", result);
        }
    }

    @Nested
    class OptimizeImageForPdf {

        private static final String EMPTY_PNG_BASE64 =
                "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

        private Method method;

        @BeforeEach
        void init() throws Exception {
            method = PdfReportUtils.class.getDeclaredMethod(
                    "optimizeImageForPdf", byte[].class, String.class);
            method.setAccessible(true);
        }

        private byte[] invoke(byte[] bytes, String fileName) throws Exception {
            return (byte[]) method.invoke(null, bytes, fileName);
        }

        private byte[] validPng() throws IOException {
            java.awt.image.BufferedImage img = new java.awt.image.BufferedImage(
                    10, 10, java.awt.image.BufferedImage.TYPE_INT_RGB);
            java.io.ByteArrayOutputStream baos = new java.io.ByteArrayOutputStream();
            javax.imageio.ImageIO.write(img, "png", baos);
            return baos.toByteArray();
        }

        /**
         * A PNG cut off in the middle of its IDAT payload, so the zlib stream never
         * terminates. The JDK PNG reader fails mid-decode with a wrapped exception
         * ("Caught exception during read:").
         */
        private byte[] truncatedPng() throws IOException {
            byte[] png = validPng();
            // 8 signature + 25 IHDR + 8 IDAT header = 41; keep only a few zlib payload bytes
            if (png.length <= 48) {
                throw new IllegalStateException("Test PNG too small to truncate: " + png.length);
            }
            return java.util.Arrays.copyOf(png, 48);
        }

        @Test
        void validSmallPng_returnsRawBytes() throws Exception {
            byte[] png = validPng();

            byte[] result = invoke(png, "photo.png");

            assertArrayEquals(png, result);
        }

        @Test
        void nonImageExtension_skipsOptimization() throws Exception {
            byte[] bytes = {1, 2, 3, 4};

            byte[] result = invoke(bytes, "document.txt");

            assertArrayEquals(bytes, result);
        }

        @Test
        void oversizedDimensionsPng_returnsPlaceholder() throws Exception {
            byte[] fakeHugePng = new byte[33];
            fakeHugePng[0] = (byte) 0x89;
            fakeHugePng[1] = 'P';
            fakeHugePng[2] = 'N';
            fakeHugePng[3] = 'G';
            fakeHugePng[16] = 0x00;
            fakeHugePng[17] = 0x00;
            fakeHugePng[18] = 0x27;
            fakeHugePng[19] = 0x10;
            fakeHugePng[20] = 0x00;
            fakeHugePng[21] = 0x00;
            fakeHugePng[22] = 0x27;
            fakeHugePng[23] = 0x10;

            byte[] result = invoke(fakeHugePng, "huge.png");

            assertArrayEquals(Base64.getDecoder().decode(EMPTY_PNG_BASE64), result);
        }

        @Test
        void corruptSmallPng_returnsRawBytesForItextToAttempt() throws Exception {
            byte[] truncated = truncatedPng();

            byte[] result = invoke(truncated, "corrupt.png");

            assertArrayEquals(truncated, result);
        }

        @Test
        void corruptLargePng_fallsBackToPlaceholderInsteadOfRawBytes() throws Exception {
            byte[] truncated = truncatedPng();
            byte[] largeCorruptPng = new byte[600_000];
            System.arraycopy(truncated, 0, largeCorruptPng, 0, truncated.length);

            byte[] result = invoke(largeCorruptPng, "screenshot.png");

            assertArrayEquals(Base64.getDecoder().decode(EMPTY_PNG_BASE64), result);
        }
    }
}
