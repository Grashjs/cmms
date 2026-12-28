package com.grash.service;

import com.grash.advancedsearch.SearchCriteria;
import com.grash.aspect.TenantAspect;
import com.grash.dto.RequestApproveDTO;
import com.grash.dto.RequestPatchDTO;
import com.grash.dto.RequestPostDTO;
import com.grash.dto.RequestShowDTO;
import com.grash.dto.license.LicenseEntitlement;
import com.grash.dto.workOrder.WorkOrderPostDTO;
import com.grash.exception.CustomException;
import com.grash.factory.MailServiceFactory;
import com.grash.mapper.RequestMapper;
import com.grash.model.*;
import com.grash.model.enums.*;
import com.grash.model.enums.webhook.WebhookEvent;
import com.grash.repository.RequestRepository;
import com.grash.security.CustomUserDetail;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.context.MessageSource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.http.HttpStatus;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.test.util.ReflectionTestUtils;

import java.util.*;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class RequestServiceTest {

    @InjectMocks
    private RequestService requestService;

    @Mock
    private RequestRepository requestRepository;
    @Mock
    private WorkOrderService workOrderService;
    @Mock
    private RequestMapper requestMapper;
    @Mock
    private EntityManager em;
    @Mock
    private CustomSequenceService customSequenceService;
    @Mock
    private LicenseService licenseService;
    @Mock
    private WebhookDispatchService webhookDispatchService;
    @Mock
    private CustomFieldValueService customFieldValueService;
    @Mock
    private UserService userService;
    @Mock
    private NotificationService notificationService;
    @Mock
    private MessageSource messageSource;
    @Mock
    private MailServiceFactory mailServiceFactory;
    @Mock
    private MailService mailService;
    @Mock
    private AssetService assetService;
    @Mock
    private RequestPortalService requestPortalService;
    @Mock
    private TenantAspect tenantAspect;
    @Mock
    private LocationFilterService locationFilterService;
    @Mock
    private WorkflowService workflowService;

    private Company company;
    private User user;
    private Role role;
    private Subscription subscription;
    private SubscriptionPlan subscriptionPlan;
    private CompanySettings companySettings;
    private GeneralPreferences generalPreferences;

    @BeforeEach
    void setUp() {
        ReflectionTestUtils.setField(requestService, "frontendUrl", "http://localhost:3000");
        ReflectionTestUtils.setField(requestService, "workflowService", workflowService);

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
        companySettings.setGeneralPreferences(generalPreferences);
        company = new Company("TestCo", 10, subscription);
        company.setId(1L);
        company.setCompanySettings(companySettings);

        role = Role.builder()
                .id(1L)
                .name("Admin")
                .roleType(RoleType.ROLE_CLIENT)
                .code(RoleCode.ADMIN)
                .createPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.REQUESTS)))
                .viewPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.REQUESTS)))
                .viewOtherPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.REQUESTS)))
                .editOtherPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.REQUESTS)))
                .deleteOtherPermissions(new HashSet<>(Collections.singletonList(PermissionEntity.REQUESTS)))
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

    private Request buildRequest(Long id) {
        Request r = new Request();
        r.setId(id);
        r.setTitle("Test Request");
        r.setDescription("desc");
        r.setPriority(Priority.NONE);
        r.setEstimatedDuration(1.0);
        r.setCompany(company);
        r.setCreatedBy(user.getId());
        r.setAssignedTo(new ArrayList<>());
        r.setCustomers(new ArrayList<>());
        r.setFiles(new ArrayList<>());
        r.setCustomFieldValues(new ArrayList<>());
        return r;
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

    private void stubSaveReturningSaved(Request request) {
        when(requestRepository.saveAndFlush(any(Request.class))).thenAnswer(inv -> inv.getArgument(0));
        doNothing().when(em).refresh(any(Request.class));
        when(requestMapper.toShowDto(any(Request.class))).thenReturn(new RequestShowDTO());
    }

    @Nested
    class CreateTests {

        @Test
        void create_assignsSequentialCustomId() {
            Request request = buildRequest(1L);
            request.setAudioDescription(null);
            when(customSequenceService.getNextRequestSequence(company)).thenReturn(5L);
            stubSaveReturningSaved(request);

            Request result = requestService.create(request, company);

            assertEquals("R000005", result.getCustomId());
            verify(requestRepository).saveAndFlush(request);
            verify(webhookDispatchService).dispatchWebhook(eq(company), eq(WebhookEvent.NEW_REQUEST), anyMap(),
                    eq("newRequest"), any(), any(), any(), any(), any(), any());
        }

        @Test
        void create_voiceNotesWithoutLicense_throwsForbidden() {
            Request request = buildRequest(1L);
            request.setAudioDescription(new File());
            when(licenseService.hasEntitlement(LicenseEntitlement.VOICE_NOTES)).thenReturn(false);

            CustomException ex = assertThrows(CustomException.class, () -> requestService.create(request, company));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
            verify(requestRepository, never()).saveAndFlush(any());
        }

        @Test
        void create_fromPostDTO_setsCustomFields() {
            RequestPostDTO dto = new RequestPostDTO();
            dto.setTitle("Portal Request");
            dto.getCustomFields().add(new com.grash.dto.cutomField.CustomFieldValuePostDTO());
            Request mapped = buildRequest(1L);
            mapped.setAudioDescription(null);
            when(requestMapper.fromPostDTO(any(RequestPostDTO.class))).thenReturn(mapped);
            when(customSequenceService.getNextRequestSequence(company)).thenReturn(1L);
            stubSaveReturningSaved(mapped);

            Request result = requestService.create(dto, company);

            assertNotNull(result.getCustomId());
            verify(requestRepository).saveAndFlush(mapped);
        }
    }

    @Nested
    class CreateWithPortalTests {

        @Test
        void create_preservesSequenceAndPortal() {
            Request request = buildRequest(1L);
            request.setAudioDescription(null);
            RequestPortal portal = new RequestPortal();
            portal.setCompany(company);
            portal.setFields(new ArrayList<>());
            when(customSequenceService.getNextRequestSequence(company)).thenReturn(7L);
            stubSaveReturningSaved(request);

            Request result = requestService.create(request, company, portal);

            assertEquals("R000007", result.getCustomId());
            assertSame(portal, result.getRequestPortal());
            assertEquals(company, result.getCompany());
        }
    }

    @Nested
    class CreateFromPortalTests {

        private RequestPortal buildPortal() {
            RequestPortal portal = new RequestPortal();
            portal.setId(10L);
            portal.setUuid("portal-uuid");
            portal.setCompany(company);
            portal.setFields(new ArrayList<>());
            return portal;
        }

        private void stubHappyPath(Request request, RequestPortal portal, User companyOwner) {
            when(requestPortalService.findByUuidByUser("portal-uuid")).thenReturn(Optional.of(portal));
            when(userService.findCompanyOwner(company.getId())).thenReturn(Optional.of(companyOwner));
            when(customSequenceService.getNextRequestSequence(company)).thenReturn(1L);
            stubSaveReturningSaved(request);
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("t");
            when(userService.findByCompany(company.getId())).thenReturn(new ArrayList<>());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(mailServiceFactory.getMailService()).thenReturn(mailService);
        }

        @Test
        void createFromPortal_withValidRequest_createsAndValidatesAgainstCompany() {
            Request request = buildRequest(1L);
            request.setAudioDescription(null);
            User owner = buildUser(2L);
            RequestPortal portal = buildPortal();
            stubHappyPath(request, portal, owner);

            Request result = requestService.createFromPortal(request, "portal-uuid", "token");

            assertNull(result.getId());
            assertEquals("R000001", result.getCustomId());
            assertSame(portal, result.getRequestPortal());
            assertEquals(company, result.getCompany());
            verify(tenantAspect).validateObject(request);
            verify(requestRepository).saveAndFlush(request);
        }

        @Test
        void createFromPortal_resetsProvidedIdToNull() {
            Request request = buildRequest(99L);
            request.setAudioDescription(null);
            stubHappyPath(request, buildPortal(), buildUser(2L));

            requestService.createFromPortal(request, "portal-uuid", "token");

            assertNull(request.getId());
        }

        @Test
        void createFromPortal_withMissingRecaptchaToken_throwsNotAcceptable() {
            ReflectionTestUtils.setField(requestService, "recaptchaSecretKey", "secret");
            try {
                CustomException ex = assertThrows(CustomException.class,
                        () -> requestService.createFromPortal(buildRequest(1L), "portal-uuid", null));

                assertEquals(HttpStatus.NOT_ACCEPTABLE, ex.getHttpStatus());
                verify(requestPortalService, never()).findByUuidByUser(anyString());
            } finally {
                ReflectionTestUtils.setField(requestService, "recaptchaSecretKey", null);
            }
        }

        @Test
        void createFromPortal_whenPortalNotFound_throwsNotFound() {
            when(requestPortalService.findByUuidByUser("unknown")).thenReturn(Optional.empty());

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.createFromPortal(buildRequest(1L), "unknown", "token"));

            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
            verify(userService, never()).findCompanyOwner(anyLong());
        }

        @Test
        void createFromPortal_whenCompanyOwnerNotFound_throwsNotFoundAndSkipsValidation() {
            Request request = buildRequest(1L);
            RequestPortal portal = buildPortal();
            when(requestPortalService.findByUuidByUser("portal-uuid")).thenReturn(Optional.of(portal));
            when(userService.findCompanyOwner(company.getId())).thenReturn(Optional.empty());

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.createFromPortal(request, "portal-uuid", "token"));

            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
            verify(tenantAspect, never()).validateObject(any());
            verify(requestRepository, never()).saveAndFlush(any());
        }

        @Test
        void createFromPortal_setsCompanyOwnerAsCurrentUserDuringValidation() {
            Request request = buildRequest(1L);
            request.setAudioDescription(null);
            User owner = buildUser(2L);
            RequestPortal portal = buildPortal();
            stubHappyPath(request, portal, owner);

            AtomicReference<User> validationUser = new AtomicReference<>();
            doAnswer(invocation -> {
                Authentication auth = SecurityContextHolder.getContext().getAuthentication();
                validationUser.set(((CustomUserDetail) auth.getPrincipal()).getUser());
                return null;
            }).when(tenantAspect).validateObject(request);

            requestService.createFromPortal(request, "portal-uuid", "token");

            assertSame(owner, validationUser.get());
        }

        @Test
        void createFromPortal_restoresPreviousAuthenticationAfterValidation() {
            Request request = buildRequest(1L);
            request.setAudioDescription(null);
            stubHappyPath(request, buildPortal(), buildUser(2L));

            Authentication previous = new UsernamePasswordAuthenticationToken("previous", "credentials");
            SecurityContextHolder.getContext().setAuthentication(previous);
            try {
                requestService.createFromPortal(request, "portal-uuid", "token");

                assertSame(previous, SecurityContextHolder.getContext().getAuthentication());
            } finally {
                SecurityContextHolder.clearContext();
            }
        }

        @Test
        void createFromPortal_restoresPreviousAuthenticationWhenValidationFails() {
            Request request = buildRequest(1L);
            request.setAudioDescription(null);
            User owner = buildUser(2L);
            RequestPortal portal = buildPortal();
            when(requestPortalService.findByUuidByUser("portal-uuid")).thenReturn(Optional.of(portal));
            when(userService.findCompanyOwner(company.getId())).thenReturn(Optional.of(owner));
            doThrow(new CustomException("Invalid", HttpStatus.BAD_REQUEST)).when(tenantAspect).validateObject(request);

            Authentication previous = new UsernamePasswordAuthenticationToken("previous", "credentials");
            SecurityContextHolder.getContext().setAuthentication(previous);
            try {
                CustomException ex = assertThrows(CustomException.class,
                        () -> requestService.createFromPortal(request, "portal-uuid", "token"));

                assertEquals(HttpStatus.BAD_REQUEST, ex.getHttpStatus());
                assertSame(previous, SecurityContextHolder.getContext().getAuthentication());
            } finally {
                SecurityContextHolder.clearContext();
            }
        }
    }

    @Nested
    class UpdateTests {

        @Test
        void update_existing_patchesAndSaves() {
            Request saved = buildRequest(1L);
            when(requestRepository.existsById(1L)).thenReturn(true);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));
            Request updated = buildRequest(1L);
            when(requestMapper.updateRequest(any(), any())).thenReturn(updated);
            when(requestRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            doNothing().when(em).refresh(any());

            Request result = requestService.update(1L, new RequestPatchDTO(), company);

            assertNotNull(result);
            verify(requestMapper).updateRequest(saved, new RequestPatchDTO());
        }

        @Test
        void update_notFound_throwsNotFound() {
            when(requestRepository.existsById(1L)).thenReturn(false);

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.update(1L, new RequestPatchDTO(), company));

            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }
    }

    @Nested
    class FindByIdAndCompanyTests {

        @Test
        void findById_returnsOptional() {
            Request saved = buildRequest(1L);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            assertEquals(Optional.of(saved), requestService.findById(1L));
        }

        @Test
        void findByCompany_returnsCollection() {
            when(requestRepository.findByCompany_Id(1L)).thenReturn(Collections.singletonList(buildRequest(1L)));

            Collection<Request> result = requestService.findByCompany(1L);

            assertEquals(1, result.size());
        }
    }

    @Nested
    class GetByIdTests {

        @Test
        void getById_withViewPermission_returnsRequest() {
            Request saved = buildRequest(1L);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            assertEquals(saved, requestService.getById(1L, user));
        }

        @Test
        void getById_withoutViewPermission_throwsForbidden() {
            role.getViewPermissions().clear();
            role.getViewOtherPermissions().clear();
            Request saved = buildRequest(1L);
            saved.setCreatedBy(999L);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class, () -> requestService.getById(1L, user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void getById_notFound_throwsNotFound() {
            when(requestRepository.findById(1L)).thenReturn(Optional.empty());

            CustomException ex = assertThrows(CustomException.class, () -> requestService.getById(1L, user));

            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }
    }

    @Nested
    class CreateWithUserTests {

        @Test
        void create_userWithPermission_createsAndNotifies() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            RequestPostDTO dto = new RequestPostDTO();
            dto.setTitle("New");
            Request created = buildRequest(1L);
            when(requestMapper.fromPostDTO(any())).thenReturn(created);
            created.setCreatedBy(2L);
            when(customSequenceService.getNextRequestSequence(company)).thenReturn(1L);
            stubSaveReturningSaved(created);
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("t");
            when(userService.findByCompany(1L)).thenReturn(new ArrayList<>());
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            Request result = requestService.create(dto, user);

            assertNotNull(result.getCustomId());
            verify(notificationService).createMultiple(anyList(), anyBoolean(), anyString());
        }
    }

    @Nested
    class PatchTests {

        @Test
        void patch_existingAndEditable_patches() {
            Request saved = buildRequest(1L);
            saved.setWorkOrder(null);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));
            when(requestRepository.existsById(1L)).thenReturn(true);
            when(requestMapper.updateRequest(any(), any())).thenReturn(saved);
            when(requestRepository.saveAndFlush(any())).thenAnswer(inv -> inv.getArgument(0));
            doNothing().when(em).refresh(any());

            Request result = requestService.patch(1L, new RequestPatchDTO(), user);

            assertNotNull(result);
            verify(requestRepository).saveAndFlush(any());
        }

        @Test
        void patch_approvedRequest_throwsNotAcceptable() {
            Request saved = buildRequest(1L);
            saved.setWorkOrder(new WorkOrder());
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.patch(1L, new RequestPatchDTO(), user));

            assertEquals(HttpStatus.NOT_ACCEPTABLE, ex.getHttpStatus());
        }

        @Test
        void patch_notEditable_throwsForbidden() {
            role.getEditOtherPermissions().clear();
            Request saved = buildRequest(1L);
            saved.setCreatedBy(999L);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.patch(1L, new RequestPatchDTO(), user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void patch_notFound_throwsNotFound() {
            when(requestRepository.findById(1L)).thenReturn(Optional.empty());

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.patch(1L, new RequestPatchDTO(), user));

            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }
    }

    @Nested
    class ApproveTests {

        @Test
        void approve_noViewPermission_throwsForbidden() {
            role.getViewPermissions().clear();
            role.setCode(RoleCode.ADMIN);

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.approve(1L, new RequestApproveDTO(), user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void approve_alreadyApproved_throwsNotAcceptable() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Request saved = buildRequest(1L);
            saved.setWorkOrder(new WorkOrder());
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.approve(1L, new RequestApproveDTO(), user));

            assertEquals(HttpStatus.NOT_ACCEPTABLE, ex.getHttpStatus());
        }

        @Test
        void approveFromWorkflow_doesNotReTriggerWorkflows() {
            Request saved = buildRequest(1L);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));
            when(workOrderService.getWorkOrderFromWorkOrderBase(saved)).thenReturn(new WorkOrderPostDTO());
            WorkOrder created = new WorkOrder();
            created.setId(42L);
            when(workOrderService.create(any(), eq(company))).thenReturn(created);
            when(userService.findByCompany(1L)).thenReturn(Collections.emptyList());
            when(userService.findById(1L)).thenReturn(Optional.of(user));
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("title");
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            WorkOrder result = requestService.approveFromWorkflow(1L, new RequestApproveDTO(), user);

            assertEquals(created, result);
            verify(workflowService, never()).findByMainConditionAndCompany(any(), any());
        }

        @Test
        void approve_requesterAccountDeleted_approvesWithoutNotifyingRequester() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Request saved = buildRequest(1L);
            saved.setCreatedBy(999L);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(workOrderService.getWorkOrderFromWorkOrderBase(saved)).thenReturn(new WorkOrderPostDTO());
            WorkOrder created = new WorkOrder();
            created.setId(42L);
            when(workOrderService.create(any(), eq(company))).thenReturn(created);
            when(userService.findByCompany(1L)).thenReturn(Collections.emptyList());
            when(userService.findById(999L)).thenReturn(Optional.empty());
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("title");
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            WorkOrder result = requestService.approve(1L, new RequestApproveDTO(), user);

            assertEquals(created, result);
            assertEquals(created, saved.getWorkOrder());
            verify(notificationService, never()).createMultiple(argThat(notifications -> !notifications.isEmpty()),
                    anyBoolean(), anyString());
        }

        private Request stubApprovable(AssetStatus currentStatus) {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Asset asset = new Asset();
            asset.setId(7L);
            asset.setStatus(currentStatus);
            Request saved = buildRequest(1L);
            saved.setAsset(asset);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(workOrderService.getWorkOrderFromWorkOrderBase(saved)).thenReturn(new WorkOrderPostDTO());
            WorkOrder created = new WorkOrder();
            created.setId(42L);
            when(workOrderService.create(any(), eq(company))).thenReturn(created);
            when(userService.findByCompany(1L)).thenReturn(Collections.emptyList());
            when(userService.findById(1L)).thenReturn(Optional.of(user));
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("title");
            when(mailServiceFactory.getMailService()).thenReturn(mailService);
            return saved;
        }

        private void approveWith(AssetStatus status) {
            RequestApproveDTO approveDTO = new RequestApproveDTO();
            approveDTO.setAssetStatus(status);
            requestService.approve(1L, approveDTO, user);
        }

        @Test
        void approve_copiesDueDateAndEstimatedStartDate() {
            Request saved = stubApprovable(AssetStatus.OPERATIONAL);
            Date dueDate = new Date(2_000_000L);
            Date estimatedStartDate = new Date(1_000_000L);
            saved.setDueDate(dueDate);
            saved.setEstimatedStartDate(estimatedStartDate);

            requestService.approve(1L, new RequestApproveDTO(), user);

            verify(workOrderService).create(argThat(workOrder -> dueDate.equals(workOrder.getDueDate())
                    && estimatedStartDate.equals(workOrder.getEstimatedStartDate())), eq(company));
        }

        @Test
        void approve_runningAssetSetDown_opensDowntime() {
            stubApprovable(AssetStatus.OPERATIONAL);

            approveWith(AssetStatus.DOWN);

            verify(assetService).triggerDownTime(eq(7L), any(), eq(AssetStatus.DOWN));
            verify(assetService, never()).stopDownTime(anyLong(), any());
        }

        @Test
        void approve_downAssetSetUp_closesDowntimeAndKeepsChosenStatus() {
            Request saved = stubApprovable(AssetStatus.DOWN);

            approveWith(AssetStatus.INSPECTION_SCHEDULED);

            verify(assetService).stopDownTime(eq(7L), any());
            verify(assetService).save(saved.getAsset());
            assertEquals(AssetStatus.INSPECTION_SCHEDULED, saved.getAsset().getStatus());
        }

        @Test
        void approve_statusOnTheSameSide_onlyUpdatesStatus() {
            Request saved = stubApprovable(AssetStatus.DOWN);

            approveWith(AssetStatus.EMERGENCY_SHUTDOWN);

            verify(assetService, never()).triggerDownTime(anyLong(), any(), any());
            verify(assetService, never()).stopDownTime(anyLong(), any());
            assertEquals(AssetStatus.EMERGENCY_SHUTDOWN, saved.getAsset().getStatus());
        }

        @Test
        void approveFromWorkflow_alreadyApproved_returnsExistingWorkOrder() {
            WorkOrder existing = new WorkOrder();
            existing.setId(99L);
            Request saved = buildRequest(1L);
            saved.setWorkOrder(existing);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));

            WorkOrder result = requestService.approveFromWorkflow(1L, new RequestApproveDTO(), user);

            assertEquals(existing, result);
            verify(workflowService, never()).findByMainConditionAndCompany(any(), any());
            verify(workOrderService, never()).create(any(), any());
        }
    }

    @Nested
    class CancelTests {

        @Test
        void cancel_setsCancelledAndReason() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Request saved = buildRequest(1L);
            saved.setWorkOrder(null);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));
            when(requestRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("t");
            when(userService.findByCompany(1L)).thenReturn(new ArrayList<>());
            when(userService.findById(1L)).thenReturn(Optional.of(user));
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            Request result = requestService.cancel(1L, "Not needed", user);

            assertTrue(result.isCancelled());
            assertEquals("Not needed", result.getCancellationReason());
        }

        @Test
        void cancel_requesterAccountDeleted_cancelsWithoutNotifyingRequester() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Request saved = buildRequest(1L);
            saved.setCreatedBy(999L);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));
            when(requestRepository.save(any())).thenAnswer(inv -> inv.getArgument(0));
            when(workflowService.findByMainConditionAndCompany(any(), anyLong())).thenReturn(Collections.emptyList());
            when(messageSource.getMessage(anyString(), any(), any())).thenReturn("t");
            when(userService.findByCompany(1L)).thenReturn(new ArrayList<>());
            when(userService.findById(999L)).thenReturn(Optional.empty());
            when(mailServiceFactory.getMailService()).thenReturn(mailService);

            Request result = requestService.cancel(1L, "Not needed", user);

            assertTrue(result.isCancelled());
            assertEquals("Not needed", result.getCancellationReason());
            verify(notificationService, never()).createMultiple(argThat(notifications -> !notifications.isEmpty()),
                    anyBoolean(), anyString());
        }

        @Test
        void cancel_alreadyApproved_throwsNotAcceptable() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Request saved = buildRequest(1L);
            saved.setWorkOrder(new WorkOrder());
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.cancel(1L, "reason", user));

            assertEquals(HttpStatus.NOT_ACCEPTABLE, ex.getHttpStatus());
        }

        @Test
        void cancel_withoutReason_throwsNotAcceptable() {
            role.getViewPermissions().add(PermissionEntity.SETTINGS);
            Request saved = buildRequest(1L);
            when(requestRepository.findByIdForUpdate(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.cancel(1L, "  ", user));

            assertEquals(HttpStatus.NOT_ACCEPTABLE, ex.getHttpStatus());
        }

        @Test
        void cancel_withoutPermission_throwsForbidden() {
            role.getViewPermissions().clear();
            role.setCode(RoleCode.USER_CREATED);

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.cancel(1L, "reason", user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }
    }

    @Nested
    class DeleteByIdAndUserTests {

        @Test
        void deleteByIdAndUser_withPermission_deletes() {
            Request saved = buildRequest(1L);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            requestService.deleteByIdAndUser(1L, user);

            verify(requestRepository).deleteById(1L);
        }

        @Test
        void deleteByIdAndUser_withoutPermission_throwsForbidden() {
            role.getDeleteOtherPermissions().clear();
            Request saved = buildRequest(1L);
            saved.setCreatedBy(999L);
            when(requestRepository.findById(1L)).thenReturn(Optional.of(saved));

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.deleteByIdAndUser(1L, user));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void deleteByIdAndUser_notFound_throwsNotFound() {
            when(requestRepository.findById(1L)).thenReturn(Optional.empty());

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.deleteByIdAndUser(1L, user));

            assertEquals(HttpStatus.NOT_FOUND, ex.getHttpStatus());
        }
    }

    @Nested
    class DeleteAndGetAllTests {

        @Test
        void delete_callsRepositoryDelete() {
            requestService.delete(1L);
            verify(requestRepository).deleteById(1L);
        }

        @Test
        void getAll_returnsAll() {
            when(requestRepository.findAll()).thenReturn(Collections.singletonList(buildRequest(1L)));

            assertEquals(1, requestService.getAll().size());
        }
    }

    @Nested
    class CountAndFindTests {

        @Test
        void countPending_delegatesToRepository() {
            when(requestRepository.countPending(1L)).thenReturn(3);

            assertEquals(3, requestService.countPending(1L));
        }

        @Test
        void findByCategoryAndCreatedAtBetween_delegates() {
            Date start = new Date(1000);
            Date end = new Date(2000);
            when(requestRepository.findByCategory_IdAndCreatedAtBetween(1L, start, end))
                    .thenReturn(Collections.singletonList(buildRequest(1L)));

            assertEquals(1, requestService.findByCategoryAndCreatedAtBetween(1L, start, end).size());
        }

        @Test
        void findByCreatedAtBetweenAndCompany_delegates() {
            Date start = new Date(1000);
            Date end = new Date(2000);
            when(requestRepository.findByCreatedAtBetweenAndCompany_Id(start, end, 1L))
                    .thenReturn(Collections.singletonList(buildRequest(1L)));

            assertEquals(1, requestService.findByCreatedAtBetweenAndCompany(start, end, 1L).size());
        }
    }

    @Nested
    class FindBySearchCriteriaTests {

        @Test
        void findBySearchCriteria_returnsMappedPage() {
            SearchCriteria criteria = new SearchCriteria();
            Request r = buildRequest(1L);
            when(requestRepository.findAll(any(Specification.class), any(Pageable.class)))
                    .thenReturn(new PageImpl<>(Collections.singletonList(r)));

            Page<Request> result = requestService.findBySearchCriteria(criteria);

            assertEquals(1, result.getContent().size());
        }
    }

    @Nested
    class GetSearchCriteriaTests {

        @Test
        void nonClientRole_returnsUnmodifiedCriteria() {
            role.setRoleType(RoleType.ROLE_SUPER_ADMIN);
            SearchCriteria criteria = new SearchCriteria();

            SearchCriteria result = requestService.getSearchCriteria(user, criteria);

            assertTrue(result.getFilterFields().isEmpty());
        }

        @Test
        void clientRole_withoutViewPermission_throwsForbidden() {
            role.setRoleType(RoleType.ROLE_CLIENT);
            role.getViewPermissions().clear();

            CustomException ex = assertThrows(CustomException.class,
                    () -> requestService.getSearchCriteria(user, new SearchCriteria()));

            assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        }

        @Test
        void clientRole_withoutViewOthers_filtersByCreated() {
            role.setRoleType(RoleType.ROLE_CLIENT);
            role.getViewPermissions().add(PermissionEntity.REQUESTS);
            role.getViewOtherPermissions().clear();
            user.setSuperAccountRelations(new ArrayList<>());

            SearchCriteria result = requestService.getSearchCriteria(user, new SearchCriteria());

            boolean hasCreatedBy = result.getFilterFields().stream()
                    .anyMatch(f -> "createdBy".equals(f.getField()));
            assertTrue(hasCreatedBy);
        }
    }
}
