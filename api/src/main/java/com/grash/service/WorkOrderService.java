package com.grash.service;

import com.grash.advancedsearch.FilterField;
import com.grash.advancedsearch.SearchCriteria;
import com.grash.advancedsearch.SpecificationBuilder;
import com.grash.dto.*;
import com.grash.dto.comment.CommentCriteria;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.dto.workOrder.WorkOrderPatchDTO;
import com.grash.dto.imports.WorkOrderImportDTO;
import com.grash.dto.license.LicenseEntitlement;
import com.grash.dto.workOrder.WorkOrderPostDTO;
import com.grash.dto.workOrder.WorkOrderSendReportDTO;
import com.grash.exception.CustomException;
import com.grash.factory.StorageServiceFactory;
import com.grash.mapper.PreventiveMaintenanceMapper;
import com.grash.mapper.WorkOrderMapper;
import com.grash.factory.MailServiceFactory;
import com.grash.model.*;
import com.grash.model.abstracts.Cost;
import com.grash.model.abstracts.WorkOrderBase;
import com.grash.model.enums.*;
import com.grash.model.enums.webhook.WOField;
import com.grash.model.enums.webhook.WebhookEvent;
import com.grash.model.enums.workflow.WFMainCondition;

import com.grash.repository.FileRepository;
import com.grash.repository.WorkOrderRepository;
import com.grash.utils.Helper;
import com.grash.utils.MultipartFileImpl;
import com.grash.utils.PdfReportUtils;
import com.grash.utils.Sanitizer;
import com.grash.utils.TenantAspectUtils;
import com.grash.utils.TextDirectionUtils;
import com.itextpdf.html2pdf.HtmlConverter;
import jakarta.validation.Valid;
import lombok.extern.slf4j.Slf4j;
import jakarta.transaction.Transactional;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.MessageSource;
import org.springframework.context.annotation.Lazy;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.core.env.Environment;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.util.Pair;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import org.thymeleaf.context.Context;
import org.thymeleaf.spring6.SpringTemplateEngine;

import jakarta.persistence.EntityManager;
import jakarta.persistence.criteria.*;

import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.time.Instant;
import java.util.function.BiConsumer;
import com.grash.dto.offline.MobileOfflineStatusChange;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.grash.utils.Consts.usageBasedFreeLimits;

@Service
@RequiredArgsConstructor
@Slf4j
public class WorkOrderService {
    private final WorkOrderRepository workOrderRepository;
    private final LocationService locationService;
    private final CustomerService customerService;
    private final TeamService teamService;
    private final AssetService assetService;
    private final UserService userService;
    private final CompanyService companyService;
    private LaborService laborService;
    private AdditionalCostService additionalCostService;
    private PartQuantityService partQuantityService;
    private final NotificationService notificationService;
    private final WorkOrderMapper workOrderMapper;
    private final WorkOrderTemplateService workOrderTemplateService;
    private final EntityManager em;
    private final MailServiceFactory mailServiceFactory;
    private final WorkOrderCategoryService workOrderCategoryService;
    private WorkflowService workflowService;
    private final MessageSource messageSource;
    private final CustomSequenceService customSequenceService;

    @Value("${frontend.url}")
    private String frontendUrl;
    private final LicenseService licenseService;
    private WebhookDispatchService webhookDispatchService;
    private final CustomFieldValueService customFieldValueService;
    private final IntercomService intercomService;
    private final ReviewEligibilityService reviewEligibilityService;
    private final BrandingService brandingService;
    private final LocationFilterService locationFilterService;
    private final WorkOrderHistoryService workOrderHistoryService;
    private final SpringTemplateEngine thymeleafTemplateEngine;
    private final StorageServiceFactory storageServiceFactory;
    private final Environment environment;
    private final ResourceBundleMessageSource emailMessageSource;
    private TaskService taskService;
    private PartService templatePartService;

    @Autowired
    void setTemplatePartService(@Lazy PartService partService) {
        this.templatePartService = partService;
    }
    private RelationService relationService;
    private CommentService commentService;
    private ScheduleService scheduleService;
    private PreventiveMaintenanceService preventiveMaintenanceService;
    private PreventiveMaintenanceMapper preventiveMaintenanceMapper;
    private final FileRepository fileRepository;
    private final FileService fileService;

    @Transactional
    public WorkOrder create(WorkOrder workOrder, Company company) {
        return create(workOrder, company, null);
    }

    /**
     * @param creator user creating the work order, recorded as completedBy if it is created as complete
     */
    @Transactional
    public WorkOrder create(WorkOrder workOrder, Company company, User creator) {
        return create(workOrder, company, creator, null, false);
    }

    private TaskBase createTemplateTaskBase(WorkOrderPostDTO.TemplateCreationTask submitted, Company company) {
        var templateTask = workOrderTemplateService.normalizeTask(submitted.definition());
        TaskBase taskBase = new TaskBase();
        taskBase.setCompany(company);
        taskBase.setLabel(templateTask.label());
        taskBase.setTaskType(templateTask.taskType());
        for (String label : templateTask.options()) {
            TaskOption taskOption = new TaskOption(label, taskBase);
            taskOption.setCompany(company);
            taskBase.getOptions().add(taskOption);
        }
        if (submitted.userId() != null) {
            taskBase.setUser(userService.findByIdAndCompany(submitted.userId(), company.getId())
                    .orElseThrow(() -> new CustomException("Template task assignee not found", HttpStatus.NOT_FOUND)));
        }
        if (submitted.assetId() != null) {
            taskBase.setAsset(assetService.findByIdAndCompany(submitted.assetId(), company.getId())
                    .orElseThrow(() -> new CustomException("Template task asset not found", HttpStatus.NOT_FOUND)));
        }
        return taskBase;
    }

    private WorkOrder create(WorkOrder workOrder, Company company, User creator, UUID operationId,
                             boolean applyTemplate) {
        checkUsageBasedLimit(company);
        WorkOrderPostDTO templateRequest = applyTemplate && workOrder instanceof WorkOrderPostDTO submitted
                ? submitted : null;
        var plannedParts = templateRequest != null ? templateRequest.getPlannedParts() : null;
        List<TaskBase> templateTasks = templateRequest != null && templateRequest.getTemplateTasks() != null
                ? templateRequest.getTemplateTasks().stream().map(task -> createTemplateTaskBase(task, company)).toList()
                : List.of();
        Map<Long, Part> templateParts = plannedParts == null ? Map.of()
                : workOrderTemplateService.validateParts(company.getId(), plannedParts, true);
        if (plannedParts != null) {
            for (var plannedPart : plannedParts) {
                Part part = templateParts.get(plannedPart.partId());
                if (!part.isNonStock() && part.getQuantity() < plannedPart.quantity()) {
                    throw new CustomException("There is not enough of this part", HttpStatus.NOT_ACCEPTABLE);
                }
            }
        }
        if (workOrder instanceof WorkOrderPostDTO workOrderPostDTO) {
            workOrder = workOrderMapper.fromPostDto(workOrderPostDTO);
            // Links set by the system (PM generation, request approval) can't come from the client,
            // e.g. when a work order is copied from one generated by a preventive maintenance.
            workOrder.setParentPreventiveMaintenance(null);
            workOrder.setFirstTimeToReact(null);
            workOrder.setCustomFieldValues(new ArrayList<>());
            if (workOrderPostDTO.getAsset() != null && workOrderPostDTO.getAssetStatus() != null) {
                Asset asset = assetService.findById(workOrderPostDTO.getAsset().getId()).get();
                asset.setStatus(workOrderPostDTO.getAssetStatus());
                assetService.save(asset);
            }
            if (!workOrderPostDTO.getCustomFields().isEmpty()) {
                setWOCustomFields(workOrder, workOrderPostDTO.getCustomFields(), company);
            }
        }
        workOrder.setCustomId(getWorkOrderNumber(company));
        workOrder.setId(null);
        if (templateRequest != null) workOrder.setStatus(Status.OPEN);
        // A work order created as complete gets its completion data, like one closed through changeStatus
        boolean createdComplete = workOrder.getStatus() == Status.COMPLETE;
        workOrder.setCompletedBy(createdComplete ? creator : null);
        workOrder.setCompletedOn(createdComplete ? new Date() : null);
        workOrder.setSignature(null);
        workOrder.setArchived(false);
        Sanitizer.sanitizeWorkOrder(workOrder);

        WorkOrder savedWorkOrder = workOrderRepository.saveAndFlush(workOrder);
        for (TaskBase taskBase : templateTasks) {
            em.persist(taskBase);
            taskService.create(taskBase, savedWorkOrder, null);
        }
        if (plannedParts != null) {
            for (var plannedPart : plannedParts) {
                Part part = templateParts.get(plannedPart.partId());
                templatePartService.consumePart(part.getId(), plannedPart.quantity(), savedWorkOrder,
                        Helper.getLocale(creator), false);
                PartQuantity partQuantity = new PartQuantity(part, savedWorkOrder, null, plannedPart.quantity());
                partQuantity.setCompany(company);
                partQuantityService.create(partQuantity);
            }
        }
        em.refresh(savedWorkOrder);
        Locale locale = Helper.getLocale(company);
        if (operationId == null) notify(savedWorkOrder, locale);
        else {
            var recipients = List.copyOf(savedWorkOrder.getUsers());
            offlineEffect(operationId, savedWorkOrder.getId(), "creation-notifications",
                    () -> notify(savedWorkOrder, locale, recipients));
        }
        Collection<Workflow> workflows =
                workflowService.findByMainConditionAndCompany(WFMainCondition.WORK_ORDER_CREATED, company.getId());
        workflows.forEach(workflow -> workflowService.runWorkOrder(workflow, savedWorkOrder));
        Map<String, Object> webhookPayload = new HashMap<>();
        webhookPayload.put("workOrderId", savedWorkOrder.getId());
        Object serializedWorkOrder = workOrderMapper.toShowDto(savedWorkOrder);
        offlineEffect(operationId, savedWorkOrder.getId(), "creation-webhook",
                () -> webhookDispatchService.dispatchWebhook(company, WebhookEvent.NEW_WORK_ORDER, webhookPayload,
                        "newWorkOrder", serializedWorkOrder, null, null, null, null, null));
        return savedWorkOrder;
    }

    private void setWOCustomFields(WorkOrder workOrder, List<CustomFieldValuePostDTO> customFieldValuePostDTOS,
                                   Company company) {
        customFieldValueService.setCustomFields(
                workOrder,
                workOrder.getCustomFieldValues(),
                customFieldValuePostDTOS,
                company,
                CustomFieldEntityType.WORK_ORDER,
                cfv -> cfv.setWorkOrder(workOrder)
        );
    }

    public String getWorkOrderNumber(Company company) {
        Long nextSequence = customSequenceService.getNextWorkOrderSequence(company);
        return "WO" + String.format("%06d", nextSequence);
    }

    @Autowired
    public void setDeps(@Lazy LaborService laborService,
                        @Lazy AdditionalCostService additionalCostService,
                        @Lazy PartQuantityService partQuantityService,
                        @Lazy TaskService taskService,
                        @Lazy RelationService relationService,
                        @Lazy CommentService commentService,
                        @Lazy ScheduleService scheduleService,
                        @Lazy PreventiveMaintenanceService preventiveMaintenanceService,
                        @Lazy PreventiveMaintenanceMapper preventiveMaintenanceMapper,
                        @Lazy WorkflowService workflowService) {
        this.laborService = laborService;
        this.additionalCostService = additionalCostService;
        this.partQuantityService = partQuantityService;
        this.taskService = taskService;
        this.relationService = relationService;
        this.commentService = commentService;
        this.scheduleService = scheduleService;
        this.preventiveMaintenanceService = preventiveMaintenanceService;
        this.preventiveMaintenanceMapper = preventiveMaintenanceMapper;
        this.workflowService = workflowService;
    }

    void checkUsageBasedLimit(Company company) {
        Integer threshold = usageBasedFreeLimits.get(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS);
        if (!licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_ACTIVE_WORK_ORDERS)
                && workOrderRepository.hasMoreActiveThan(company.getId(), threshold.longValue() - 1
        ))
            throw new CustomException("You need a license to add a new work order. Free Limit of " + threshold + " " +
                    "incomplete " +
                    "work orders reached",
                    HttpStatus.FORBIDDEN);
    }

    @Transactional
    protected WorkOrder update(Long id, WorkOrderPatchDTO workOrder, User user) {
        if (workOrderRepository.existsById(id)) {
            WorkOrder savedWorkOrder = workOrderRepository.findById(id).get();
            if (savedWorkOrder.getFirstTimeToReact() == null) savedWorkOrder.setFirstTimeToReact(new Date());

            Collection<WOField> changedFields = detectPatchDTOChangedFields(savedWorkOrder, workOrder);
            Long previousCategoryId = savedWorkOrder.getCategory() != null ? savedWorkOrder.getCategory().getId() :
                    null;

            applyAttachmentPatch(savedWorkOrder, workOrder, user);
            WorkOrder newWorkOrder = workOrderMapper.updateWorkOrder(savedWorkOrder, workOrder);
            Sanitizer.sanitizeWorkOrder(newWorkOrder);
            if (!workOrder.getCustomFields().isEmpty()) {
                setWOCustomFields(newWorkOrder, workOrder.getCustomFields(), user.getCompany());
            }
            WorkOrder updatedWorkOrder =
                    workOrderRepository.saveAndFlush(newWorkOrder);
            em.refresh(updatedWorkOrder);
            Object serializedWorkOrder = workOrderMapper.toShowDto(updatedWorkOrder);
            Map<String, Object> webhookPayload = new HashMap<>();
            webhookPayload.put("workOrderId", updatedWorkOrder.getId());
            webhookPayload.put("workOrderTitle", updatedWorkOrder.getTitle());
            webhookDispatchService.dispatchWebhook(user.getCompany(), WebhookEvent.WORK_ORDER_CHANGE, webhookPayload,
                    "changedWorkOrder", serializedWorkOrder, changedFields, null, null, null, null);

            Long newCategoryId = updatedWorkOrder.getCategory() != null ? updatedWorkOrder.getCategory().getId() : null;
            if ((previousCategoryId == null && newCategoryId != null) ||
                    (previousCategoryId != null && !previousCategoryId.equals(newCategoryId))) {
                webhookPayload.put("previousCategoryId", previousCategoryId);
                webhookPayload.put("newCategoryId", newCategoryId);
                webhookPayload.put("newCategoryName", updatedWorkOrder.getCategory() != null ?
                        updatedWorkOrder.getCategory().getName() : null);
                WorkOrderCategory newCategory = updatedWorkOrder.getCategory();
                Collection<WorkOrderCategory> categories = newCategory != null ?
                        Collections.singletonList(newCategory) : Collections.emptyList();
                webhookDispatchService.dispatchWebhook(user.getCompany(), WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER,
                        webhookPayload,
                        "changedWorkOrder", serializedWorkOrder, changedFields, null, null, categories, null);
            }

            return updatedWorkOrder;
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }


    @Transactional
    public WorkOrder patch(Long id, WorkOrderPatchDTO workOrder, User user) {
        return patch(id, workOrder, user, false);
    }

    @Transactional
    public WorkOrder patch(Long id, WorkOrderPatchDTO workOrder, User user, boolean attachmentsOnly) {
        Optional<WorkOrder> optionalWorkOrder = workOrderRepository.findForUpdate(id, user.getCompany().getId());
        if (optionalWorkOrder.isPresent()) {
            WorkOrder savedWorkOrder = optionalWorkOrder.get();
            em.refresh(savedWorkOrder);
            if (savedWorkOrder.canBeEditedBy(user)) {
                // The explicit attachment-only request inherits current business fields under this
                // same lock, never stale form fields or the DTO's default/null values.
                WorkOrderPatchDTO effectivePatch = attachmentsOnly
                        ? attachmentOnlyPatch(savedWorkOrder, workOrder) : workOrder;
                em.detach(savedWorkOrder);
                WorkOrder patchedWorkOrder = update(id, effectivePatch, user);

                if (patchedWorkOrder.isArchived() && !savedWorkOrder.isArchived()) {
                    Collection<Workflow> workflows =
                            workflowService.findByMainConditionAndCompany(WFMainCondition.WORK_ORDER_ARCHIVED,
                                    user.getCompany().getId());
                    workflows.forEach(workflow -> workflowService.runWorkOrder(workflow, patchedWorkOrder));
                }

                boolean shouldNotify =
                        !user.getCompany().getCompanySettings().getGeneralPreferences().isDisableClosedWorkOrdersNotif() || !patchedWorkOrder.getStatus().equals(Status.COMPLETE);
                if (shouldNotify)
                    patchNotify(savedWorkOrder, patchedWorkOrder, Helper.getLocale(user));
                return patchedWorkOrder;
            } else throw new CustomException("Forbidden", HttpStatus.FORBIDDEN);
        } else throw new CustomException("WorkOrder not found", HttpStatus.NOT_FOUND);
    }

    public Collection<WorkOrder> getAll() {
        return workOrderRepository.findAll();
    }

    @Transactional
    protected void delete(WorkOrder workOrder, Company company) {
        Request parentRequest = workOrder.getParentRequest();
        if (parentRequest != null) {
            WorkOrder requestWorkOrder = parentRequest.getWorkOrder();
            if (requestWorkOrder != null && requestWorkOrder.getId().equals(workOrder.getId())) {
                parentRequest.setWorkOrder(null);
            }
        }
        Map<String, Object> webhookPayload = new HashMap<>();
        webhookPayload.put("workOrderId", workOrder.getId());
        webhookPayload.put("workOrderTitle", workOrder.getTitle());
        Object serializedWorkOrder = workOrderMapper.toShowDto(workOrder);
        webhookDispatchService.dispatchWebhook(company, WebhookEvent.WORK_ORDER_DELETE, webhookPayload,
                "deleteWorkOrder", serializedWorkOrder, null, null, null, null, null);
        workOrderRepository.deleteById(workOrder.getId());
    }

    public Optional<WorkOrder> findById(Long id) {
        return workOrderRepository.findById(id);
    }

    public WorkOrder checkAccessToWorkOrderId(Long workOrderId, User user) {
        WorkOrder workOrder = findById(workOrderId).orElseThrow(() -> new CustomException("Work Order not found",
                HttpStatus.NOT_FOUND));
        if (!workOrder.canBeViewedBy(user))
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        return workOrder;
    }

    public Optional<WorkOrder> findByIdAndCompany(Long id, Long companyId) {
        return workOrderRepository.findByIdAndCompany_Id(id, companyId);
    }

    public Collection<WorkOrder> findByIdsAndCompany(List<Long> ids, Long companyId) {
        return workOrderRepository.findByIdInAndCompany_Id(ids, companyId);
    }

    /** Import already owns a transaction; lock in ID order before changing shared status decisions. */
    public Collection<WorkOrder> findByIdsAndCompanyForUpdate(List<Long> ids, Long companyId) {
        List<Long> ordered = ids.stream().distinct().sorted().toList();
        List<WorkOrder> result = new ArrayList<>();
        int batchSize = 500;
        for (int start = 0; start < ordered.size(); start += batchSize)
            result.addAll(workOrderRepository.findAllForUpdate(
                    ordered.subList(start, Math.min(start + batchSize, ordered.size())), companyId));
        return result;
    }

    public Collection<WorkOrder> findByCompany(Long id) {
        return workOrderRepository.findByCompany_Id(id);
    }

    public Page<WorkOrder> findByCompanyForExport(Long companyId, Pageable pageable) {
        return workOrderRepository.findByCompanyForExport(companyId, pageable);
    }

    public void notify(WorkOrder workOrder, Locale locale) {
        notify(workOrder, locale, workOrder.getUsers());
    }

    private void notify(WorkOrder workOrder, Locale locale, Collection<User> users) {
        String title = messageSource.getMessage("new_wo", null, locale);
        String message = messageSource.getMessage("notification_wo_assigned", new Object[]{workOrder.getTitle()},
                locale);
        notificationService.createMultiple(users.stream().map(user -> new Notification(message, user,
                NotificationType.WORK_ORDER, workOrder.getId())).collect(Collectors.toList()), true, title);

        Map<String, Object> mailVariables = new HashMap<String, Object>() {{
            put("workOrderLink", frontendUrl + "/app/work-orders/" + workOrder.getId());
            put("workOrderTitle", workOrder.getTitle());
        }};
        Collection<User> usersToMail =
                users.stream().filter(user -> user.isEnabled() && user.getUserSettings().shouldEmailUpdatesForWorkOrders()).collect(Collectors.toList());
        if (!usersToMail.isEmpty()) {
            mailServiceFactory.getMailService().sendMessageUsingThymeleafTemplate(usersToMail.stream().map(User::getEmail).toArray(String[]::new), messageSource.getMessage("new_wo", null, locale), mailVariables, "new-work-order.html", Helper.getLocale(users.stream().findFirst().get()));
        }
    }

    public void patchNotify(WorkOrder oldWorkOrder, WorkOrder newWorkOrder, Locale locale) {
        String title = messageSource.getMessage("new_assignment", null, locale);
        String message = messageSource.getMessage("notification_wo_assigned", new Object[]{newWorkOrder.getTitle()},
                Helper.getLocale(newWorkOrder.getCompany()));
        List<User> usersToNotify = oldWorkOrder.getNewUsersToNotify(newWorkOrder.getUsers());
        notificationService.createMultiple(usersToNotify.stream().map(user ->
                new Notification(message, user, NotificationType.WORK_ORDER, newWorkOrder.getId())).collect(Collectors.toList()), true, title);

        Map<String, Object> mailVariables = new HashMap<String, Object>() {{
            put("workOrderLink", frontendUrl + "/app/work-orders/" + newWorkOrder.getId());
            put("workOrderTitle", newWorkOrder.getTitle());
        }};
        Collection<User> usersToMail =
                usersToNotify.stream().filter(user -> user.isEnabled() && user.getUserSettings().shouldEmailUpdatesForWorkOrders()).collect(Collectors.toList());
        if (!usersToMail.isEmpty()) {
            mailServiceFactory.getMailService().sendMessageUsingThymeleafTemplate(usersToMail.stream().map(User::getEmail).toArray(String[]::new), messageSource.getMessage("new_wo", null, locale), mailVariables, "new-work-order.html", Helper.getLocale(usersToMail.stream().findFirst().get()));
        }
    }

    public Collection<WorkOrder> findByAsset(Long id) {
        return workOrderRepository.findByAsset_Id(id);
    }

    public Collection<WorkOrder> findByAssetAndCreatedAtBetween(Long id, Date start, Date end) {
        return workOrderRepository.findByAsset_IdAndCreatedAtBetween(id, start, end);
    }

    public Page<WorkOrder> findLastByPM(Long id, int count) {
        return workOrderRepository.findByParentPreventiveMaintenance_Id(id, PageRequest.of(0, count,
                Sort.by(Sort.Direction.DESC, "createdAt")));
    }

    public Collection<WorkOrder> findByLocation(Long id) {
        return workOrderRepository.findByLocation_Id(id);
    }

    public Page<WorkOrder> findBySearchCriteria(SearchCriteria searchCriteria) {
        locationFilterService.expandLocationFilters(searchCriteria);
        SpecificationBuilder<WorkOrder> builder = new SpecificationBuilder<>();
        searchCriteria.getFilterFields().forEach(builder::with);
        Pageable page = PageRequest.of(searchCriteria.getPageNum(), searchCriteria.getPageSize(),
                searchCriteria.getDirection(), searchCriteria.getSortField());
        return workOrderRepository.findAll(builder.build(), page);
    }

    public Page<WorkOrder> findBySearchCriteriaWithEntityGraph(SearchCriteria searchCriteria) {
        locationFilterService.expandLocationFilters(searchCriteria);
        SpecificationBuilder<WorkOrder> builder = new SpecificationBuilder<>();
        searchCriteria.getFilterFields().forEach(builder::with);
        Pageable page = PageRequest.of(searchCriteria.getPageNum(), searchCriteria.getPageSize(),
                searchCriteria.getDirection(), searchCriteria.getSortField());
        Specification<WorkOrder> baseSpec = builder.build();
        Specification<WorkOrder> fetchSpec = (root, query, criteriaBuilder) -> {
            if (query.getResultType() != Long.class && query.getResultType() != long.class) {
                root.fetch(WorkOrder_.asset, JoinType.LEFT);
                root.fetch(WorkOrder_.location, JoinType.LEFT);
                root.fetch(WorkOrder_.category, JoinType.LEFT);
                root.fetch(WorkOrder_.primaryUser, JoinType.LEFT);
                root.fetch(WorkOrder_.team, JoinType.LEFT);
                root.fetch(WorkOrder_.image, JoinType.LEFT);
                root.fetch(WorkOrder_.completedBy, JoinType.LEFT);
                root.fetch(WorkOrder_.parentPreventiveMaintenance, JoinType.LEFT);
                root.fetch(WorkOrder_.parentRequest, JoinType.LEFT);
            }
            return baseSpec == null ? null : baseSpec.toPredicate(root, query, criteriaBuilder);
        };
        return workOrderRepository.findAll(fetchSpec, page);
    }

    public WorkOrder save(WorkOrder workOrder) {
        return workOrderRepository.save(workOrder);
    }

    public List<WorkOrder> saveAll(List<WorkOrder> workOrders) {
        return workOrderRepository.saveAll(workOrders);
    }


    @Transactional
    public WorkOrder saveAndFlushWithWebhook(WorkOrder workOrder, Company company, WorkOrder originalWorkOrder) {
        return saveAndFlushWithWebhook(workOrder, company, originalWorkOrder, (name, action) -> action.run());
    }

    private WorkOrder saveAndFlushWithWebhook(WorkOrder workOrder, Company company, WorkOrder originalWorkOrder,
                                             BiConsumer<String, Runnable> effects) {
        Long originalCategoryId = originalWorkOrder.getCategory() != null ? originalWorkOrder.getCategory().getId() :
                null;
        return saveAndFlushWithWebhook(workOrder, company, originalWorkOrder.getStatus(), originalCategoryId,
                detectChangedFieldsFromEntity(originalWorkOrder, workOrder), effects);
    }

    private WorkOrder saveAndFlushWithWebhook(WorkOrder workOrder, Company company, Status originalStatus,
                                             Long originalCategoryId, Collection<WOField> changedFields,
                                             BiConsumer<String, Runnable> effects) {
        boolean statusChanged = !Objects.equals(originalStatus, workOrder.getStatus());
        Long newCategoryId = workOrder.getCategory() != null ? workOrder.getCategory().getId() : null;
        boolean categoryChanged = !Objects.equals(originalCategoryId, newCategoryId);
        WorkOrder updatedWorkOrder = workOrderRepository.saveAndFlush(workOrder);
        em.refresh(updatedWorkOrder);
        Object serializedWorkOrder = workOrderMapper.toShowDto(updatedWorkOrder);
        Map<String, Object> webhookPayload = new HashMap<>();
        webhookPayload.put("workOrderId", updatedWorkOrder.getId());
        webhookPayload.put("workOrderTitle", updatedWorkOrder.getTitle());
        webhookPayload.put("previousStatus", originalStatus);
        webhookPayload.put("newStatus", updatedWorkOrder.getStatus());

        Map<String, Object> changePayload = new HashMap<>(webhookPayload);
        effects.accept("work-order-webhook", () -> webhookDispatchService.dispatchWebhook(company, WebhookEvent.WORK_ORDER_CHANGE, changePayload,
                "changedWorkOrder", serializedWorkOrder, changedFields, null, null, null, null));

        if (statusChanged) {
            Status status = updatedWorkOrder.getStatus();
            Map<String, Object> statusPayload = new HashMap<>(webhookPayload);
            effects.accept("status-webhook", () -> webhookDispatchService.dispatchWebhook(company, WebhookEvent.WORK_ORDER_STATUS_CHANGE, statusPayload,
                    "changedWorkOrder", serializedWorkOrder, changedFields, null, status, null, null));
        }

        if (categoryChanged) {
            webhookPayload.put("previousCategoryId", originalCategoryId);
            webhookPayload.put("newCategoryId", newCategoryId);
            webhookPayload.put("newCategoryName", updatedWorkOrder.getCategory() != null ?
                    updatedWorkOrder.getCategory().getName() : null);
            WorkOrderCategory newCategory = updatedWorkOrder.getCategory();
            Collection<WorkOrderCategory> categories = newCategory != null ? Collections.singletonList(newCategory) :
                    Collections.emptyList();
            Map<String, Object> categoryPayload = new HashMap<>(webhookPayload);
            effects.accept("category-webhook", () -> webhookDispatchService.dispatchWebhook(company, WebhookEvent.NEW_CATEGORY_ON_WORK_ORDER, categoryPayload,
                    "changedWorkOrder", serializedWorkOrder, changedFields, null, null, categories, null));
        }

        return updatedWorkOrder;
    }

    public WorkOrderPostDTO getWorkOrderFromWorkOrderBase(WorkOrderBase workOrderBase) {
        WorkOrderPostDTO workOrder = new WorkOrderPostDTO();
        workOrder.setTitle(workOrderBase.getTitle());
        workOrder.setDescription(workOrderBase.getDescription());
        workOrder.setPriority(workOrderBase.getPriority());
        workOrder.setImage(workOrderBase.getImage());
        workOrder.setCompany(workOrderBase.getCompany());
        workOrder.getFiles().addAll(workOrderBase.getFiles());
        workOrder.setAsset(workOrderBase.getAsset());
        workOrder.setLocation(workOrderBase.getLocation());
        workOrder.setPrimaryUser(workOrderBase.getPrimaryUser());
        workOrder.setTeam(workOrderBase.getTeam());
        workOrder.setCategory(workOrderBase.getCategory());
        workOrder.setRequiredSignature(workOrderBase.isRequiredSignature());
        workOrder.getAssignedTo().addAll(workOrderBase.getAssignedTo());
        workOrder.setEstimatedDuration(workOrderBase.getEstimatedDuration());
        workOrder.getCustomFieldValues().addAll(workOrderBase.getCustomFieldValues());
        workOrder.setCustomFields(workOrderBase.getCustomFieldValues().stream().map(customFieldValue -> {
            CustomFieldValuePostDTO customFieldValuePostDTO = new CustomFieldValuePostDTO();
            customFieldValuePostDTO.setId(customFieldValue.getCustomField().getId());
            customFieldValuePostDTO.setValue(customFieldValue.getValue());
            return customFieldValuePostDTO;
        }).collect(Collectors.toList()));
        return workOrder;
    }

    public Collection<WorkOrder> findByAssignedToUser(Long id) {
        return workOrderRepository.findByAssignedToUser(id);
    }

    public Collection<WorkOrder> findByCompletedBy(Long id) {
        return workOrderRepository.findByCompletedBy_Id(id);
    }

    public Collection<WorkOrder> findByPriorityAndCompanyAndCreatedAtBetween(Priority priority, Long companyId,
                                                                             Date start, Date end) {
        return workOrderRepository.findByPriorityAndCompany_IdAndCreatedAtBetween(priority, companyId, start, end);
    }

    public Collection<WorkOrder> findByCategoryAndCreatedAtBetween(Long id, Date start, Date end) {
        return workOrderRepository.findByCategory_IdAndCreatedAtBetween(id, start, end);
    }

    public Collection<WorkOrder> findByCompletedOnBetweenAndCompany(Date date1, Date date2, Long companyId) {
        return workOrderRepository.findByCompletedOnBetweenAndCompany_Id(date1, date2, companyId);
    }

    public Pair<Long, Long> getLaborCostAndTime(Collection<WorkOrder> workOrders) {
        Collection<Long> laborCostsArray = new ArrayList<>();
        Collection<Long> laborTimesArray = new ArrayList<>();
        workOrders.forEach(workOrder -> {
                    Collection<Labor> labors = laborService.findByWorkOrder(workOrder.getId());
                    long laborsCosts =
                            labors.stream().mapToLong(labor -> labor.getHourlyRate() * labor.getDuration() / 3600).sum();
                    long laborTimes = labors.stream().mapToLong(Labor::getDuration).sum();
                    laborCostsArray.add(laborsCosts);
                    laborTimesArray.add(laborTimes);
                }
        );
        long laborCost = laborCostsArray.stream().mapToLong(value -> value).sum();
        long laborTimes = laborTimesArray.stream().mapToLong(value -> value).sum();

        return Pair.of(laborCost, laborTimes);
    }

    public double getAdditionalCost(Collection<WorkOrder> workOrders) {
        Collection<Double> costs = workOrders.stream().map(workOrder -> {
                    Collection<AdditionalCost> additionalCosts =
                            additionalCostService.findByWorkOrder(workOrder.getId());
                    return additionalCosts.stream().mapToDouble(Cost::getCost).sum();
                }
        ).collect(Collectors.toList());
        return costs.stream().mapToDouble(value -> value).sum();
    }

    public double getPartCost(Collection<WorkOrder> workOrders) {
        Collection<Double> costs = workOrders.stream().map(workOrder -> {
                    Collection<PartQuantity> partQuantities = partQuantityService.findByWorkOrder(workOrder.getId());
                    return partQuantities.stream().mapToDouble(partQuantity -> partQuantity.getPart().getCost() * partQuantity.getQuantity()).sum();
                }
        ).collect(Collectors.toList());
        return costs.stream().mapToDouble(value -> value).sum();
    }

    public double getAllCost(Collection<WorkOrder> workOrders, boolean includeLaborCost) {
        return getPartCost(workOrders) + getAdditionalCost(workOrders) + (includeLaborCost ?
                getLaborCostAndTime(workOrders).getFirst() : 0);
    }

    public Collection<WorkOrder> findByCreatedBy(Long id) {
        return workOrderRepository.findByCreatedBy(id);
    }

    public Collection<WorkOrder> findByDueDateBetweenAndCompany(Date date1, Date date2, Long id) {
        return workOrderRepository.findByDueDateBetweenAndCompany_Id(date1, date2, id);
    }

    public void importWorkOrder(WorkOrder workOrder, WorkOrderImportDTO dto, Company company) {
        Status previousStatus = workOrder.getStatus();
        String previousFeedback = workOrder.getFeedback();
        String previousSignature = workOrder.getSignature();
        Date previousCompletedOn = workOrder.getCompletedOn();
        Long previousCompletedBy = workOrder.getCompletedBy() == null ? null : workOrder.getCompletedBy().getId();
        boolean previousRequiredSignature = workOrder.isRequiredSignature();
        checkUsageBasedLimit(company);
        Helper.populateWorkOrderBaseFromImportDTO(workOrder, dto, company, locationService, teamService, userService,
                assetService, workOrderCategoryService);
        workOrder.setCompany(company);
        workOrder.setDueDate(Helper.getDateFromExcelDate(dto.getDueDate()));
        workOrder.setCustomId(getWorkOrderNumber(company));
        workOrder.setRequiredSignature(Helper.getBooleanFromString(dto.getRequiredSignature()));

        Optional<User> optionalCompletedBy = userService.findByEmailAndCompany(dto.getCompletedByEmail(),
                company.getId());
        optionalCompletedBy.ifPresent(workOrder::setCompletedBy);
        workOrder.setCompletedOn(dto.getCompletedOn() == null ? null : Helper.addSeconds(new Date(), 60 * 10));
        workOrder.setArchived(Helper.getBooleanFromString(dto.getArchived()));
        Status importedStatus = Status.getStatusFromString(dto.getStatus());
        workOrder.setStatus(importedStatus);
        workOrder.setFeedback(dto.getFeedback());
        List<Customer> customers = new ArrayList<>();
        dto.getCustomersNames().forEach(name -> {
            Optional<Customer> optionalCustomer = customerService.findByNameIgnoreCaseAndCompany(name, company.getId());
            optionalCustomer.ifPresent(customers::add);
        });
        workOrder.setCustomers(customers);
        Sanitizer.sanitizeWorkOrder(workOrder);
        Long completedBy = workOrder.getCompletedBy() == null ? null : workOrder.getCompletedBy().getId();
        if (workOrder.getId() != null && (previousStatus != workOrder.getStatus()
                || !Objects.equals(previousFeedback, workOrder.getFeedback())
                || !Objects.equals(previousSignature, workOrder.getSignature())
                || !Objects.equals(previousCompletedOn, workOrder.getCompletedOn())
                || !Objects.equals(previousCompletedBy, completedBy)
                || previousRequiredSignature != workOrder.isRequiredSignature()))
            workOrder.setTimerStatusRevision(Math.addExact(workOrder.getTimerStatusRevision(), 1));
    }

    public Collection<WorkOrder> findByCreatedByAndCreatedAtBetween(Long id, Date date1, Date date2) {
        return workOrderRepository.findByCreatedByAndCreatedAtBetween(id, date1, date2);
    }

    public Collection<WorkOrder> findByCompletedByAndCreatedAtBetween(Long id, Date date1, Date date2) {
        return workOrderRepository.findByCompletedBy_IdAndCreatedAtBetween(id, date1, date2);
    }

    public SearchCriteria getSearchCriteria(User user, SearchCriteria searchCriteria) {
        if (user.getRole().getRoleType().equals(RoleType.ROLE_CLIENT)) {
            if (!user.getSuperAccountRelations().isEmpty()) {
                List<Long> childCompanyIds = user.getSuperAccountRelations().stream()
                        .map(rel -> rel.getChildUser().getCompany().getId())
                        .distinct()
                        .toList();
                searchCriteria.getFilterFields().add(FilterField.builder()
                        .field("company")
                        .operation("inm")
                        .joinType(JoinType.LEFT)
                        .value("")
                        .values(new ArrayList<>(childCompanyIds))
                        .build());
            } else {
                searchCriteria.filterCompany(user);
            }
            if (user.getRole().getViewPermissions().contains(PermissionEntity.WORK_ORDERS)) {
                boolean canViewOthers = user.getRole().getViewOtherPermissions().contains(PermissionEntity.WORK_ORDERS);
                if (!canViewOthers) {
                    searchCriteria.getFilterFields().add(FilterField.builder()
                            .field("createdBy")
                            .value(user.getId())
                            .operation("eq")
                            .values(new ArrayList<>())
                            .alternatives(Arrays.asList(
                                    FilterField.builder()
                                            .field("assignedTo")
                                            .operation("inm")
                                            .joinType(JoinType.LEFT)
                                            .value("")
                                            .values(Collections.singletonList(user.getId())).build(),
                                    FilterField.builder()
                                            .field("primaryUser")
                                            .operation("eq")
                                            .value(user.getId())
                                            .values(Collections.singletonList(user.getId())).build(),
                                    FilterField.builder()
                                            .field("team")
                                            .operation("in")
                                            .value("")
                                            .values(teamService.findByUser(user.getId()).stream().map(Team::getId).collect(Collectors.toList())).build()
                            )).build());
                } else if (searchCriteria.getFilterFields().stream().anyMatch(filterField -> filterField.getField().equals("assignedToUser"))) {
                    searchCriteria.getFilterFields().add(
                            FilterField.builder()
                                    .field("assignedTo")
                                    .operation("inm")
                                    .joinType(JoinType.LEFT)
                                    .value("")
                                    .values(Collections.singletonList(user.getId()))
                                    .alternatives(
                                            Arrays.asList(FilterField.builder()
                                                            .field("primaryUser")
                                                            .operation("eq")
                                                            .value(user.getId())
                                                            .values(Collections.singletonList(user.getId())).build(),
                                                    FilterField.builder()
                                                            .field("team")
                                                            .operation("in")
                                                            .value("")
                                                            .values(teamService.findByUser(user.getId()).stream().map(Team::getId).collect(Collectors.toList())).build()

                                            )).build());
                }

            } else if (user.getRole().getCode().equals(RoleCode.REQUESTER)) {
                searchCriteria.getFilterFields().add(FilterField.builder()
                        .field("parentRequest.createdBy")
                        .value(user.getId())
                        .operation("eq")
                        .values(new ArrayList<>()).build());
            }
            else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
            searchCriteria.getFilterFields().
                    removeIf(filterField -> filterField.getField().equals("assignedToUser"));
        }
        return searchCriteria;
    }

    public Integer countUrgent(User user) {
        SpecificationBuilder<WorkOrder> builder = new SpecificationBuilder<>();
        SearchCriteria searchCriteria = new SearchCriteria();
        searchCriteria.getFilterFields().addAll(Arrays.asList(FilterField.builder()
                        .field("dueDate")
                        .value(Helper.addSeconds(new Date(), 2 * 24 * 3600))
                        .operation("le").build(),
                FilterField.builder().field("status")
                        .value(Status.COMPLETE)
                        .operation("ne")
                        .build()));
        searchCriteria = getSearchCriteria(user, searchCriteria);
        searchCriteria.getFilterFields().forEach(builder::with);
        return Math.toIntExact(workOrderRepository.count(builder.build()));
    }

    public Collection<WorkOrder> findByCompanyAndCreatedAtBetween(Long id, Date start, Date end) {
        return workOrderRepository.findByCompany_IdAndCreatedAtBetween(id, start, end);
    }

    public List<Object[]> findTopNAssetsByIncompleteWO(Long companyId, Date start, Date end, int limit) {
        return workOrderRepository.findTopNAssetsByIncompleteWO(companyId, start, end, limit);
    }

    public List<Object[]> findTopNAssetsTimeCost(Long companyId, Date start, Date end, int limit) {
        return workOrderRepository.findTopNAssetsTimeCost(companyId, start, end, limit);
    }

    public List<Object[]> findWOCostsByDateRange(Long companyId, Date start, Date end) {
        return workOrderRepository.findWOCostsByDateRange(companyId, start, end);
    }

    public List<Object[]> findTopNAssetsRepairTime(Long companyId, Date start, Date end, int limit) {
        return workOrderRepository.findTopNAssetsRepairTime(companyId, start, end, limit);
    }

    public List<Object[]> findTotalWOCosts(Long companyId, Date start, Date end) {
        return workOrderRepository.findTotalWOCosts(companyId, start, end);
    }

    public Collection<WorkOrder> findByAssignedToUserAndCreatedAtBetween(Long id, Date start, Date end) {
        return workOrderRepository.findByAssignedToUserAndCreatedAtBetween(id, start, end);
    }

    @Autowired
    public void setWebhookDispatchService(WebhookDispatchService webhookDispatchService) {
        this.webhookDispatchService = webhookDispatchService;
    }

    Collection<WOField> detectPatchDTOChangedFields(WorkOrder original, WorkOrderPatchDTO patch) {
        Collection<WOField> changedFields = new ArrayList<>();

        if (!Objects.equals(
                patch.getAsset() != null ? patch.getAsset().getId() : null,
                original.getAsset() != null ? original.getAsset().getId() : null)) {
            changedFields.add(WOField.ASSET);
        }
        if (!collectionsMatch(patch.getAssignedTo(), original.getAssignedTo(), User::getId)) {
            changedFields.add(WOField.ASSIGNEES);
        }
        if (!Objects.equals(
                patch.getCategory() != null ? patch.getCategory().getId() : null,
                original.getCategory() != null ? original.getCategory().getId() : null)) {
            changedFields.add(WOField.CATEGORY);
        }
        if (!Objects.equals(patch.getDescription(), original.getDescription())) {
            changedFields.add(WOField.DESCRIPTION);
        }
        if (!Objects.equals(patch.getDueDate(), original.getDueDate())) {
            changedFields.add(WOField.DUE_DATE);
        }
        if (!Objects.equals(patch.getEstimatedDuration(), original.getEstimatedDuration())) {
            changedFields.add(WOField.ESTIMATED_DURATION);
        }
        if (!Objects.equals(
                patch.getLocation() != null ? patch.getLocation().getId() : null,
                original.getLocation() != null ? original.getLocation().getId() : null)) {
            changedFields.add(WOField.LOCATION);
        }
        if (!Objects.equals(patch.getPriority(), original.getPriority())) {
            changedFields.add(WOField.PRIORITY);
        }
        if (!Objects.equals(patch.getTitle(), original.getTitle())) {
            changedFields.add(WOField.TITLE);
        }
        if (!Objects.equals(
                patch.getTeam() != null ? patch.getTeam().getId() : null,
                original.getTeam() != null ? original.getTeam().getId() : null)) {
            changedFields.add(WOField.TEAM);
        }
        if (!collectionsMatch(patch.getCustomers(), original.getCustomers(), Customer::getId)) {
            changedFields.add(WOField.CUSTOMERS);
        }

        return changedFields;
    }

    Collection<WOField> detectChangedFieldsFromEntity(WorkOrder original, WorkOrder updated) {
        Collection<WOField> changedFields = new ArrayList<>();

        if (!Objects.equals(
                original.getAsset() != null ? original.getAsset().getId() : null,
                updated.getAsset() != null ? updated.getAsset().getId() : null)) {
            changedFields.add(WOField.ASSET);
        }
        if (!collectionsMatch(original.getAssignedTo(), updated.getAssignedTo(), User::getId)) {
            changedFields.add(WOField.ASSIGNEES);
        }
        if (!Objects.equals(
                original.getCategory() != null ? original.getCategory().getId() : null,
                updated.getCategory() != null ? updated.getCategory().getId() : null)) {
            changedFields.add(WOField.CATEGORY);
        }
        if (!Objects.equals(original.getDescription(), updated.getDescription())) {
            changedFields.add(WOField.DESCRIPTION);
        }
        if (!Objects.equals(original.getDueDate(), updated.getDueDate())) {
            changedFields.add(WOField.DUE_DATE);
        }
        if (original.getEstimatedDuration() != updated.getEstimatedDuration()) {
            changedFields.add(WOField.ESTIMATED_DURATION);
        }
        if (!Objects.equals(
                original.getLocation() != null ? original.getLocation().getId() : null,
                updated.getLocation() != null ? updated.getLocation().getId() : null)) {
            changedFields.add(WOField.LOCATION);
        }
        if (!Objects.equals(original.getPriority(), updated.getPriority())) {
            changedFields.add(WOField.PRIORITY);
        }
        if (!Objects.equals(original.getTitle(), updated.getTitle())) {
            changedFields.add(WOField.TITLE);
        }
        if (!Objects.equals(
                original.getTeam() != null ? original.getTeam().getId() : null,
                updated.getTeam() != null ? updated.getTeam().getId() : null)) {
            changedFields.add(WOField.TEAM);
        }
        if (!Objects.equals(original.getStatus(), updated.getStatus())) {
            changedFields.add(WOField.STATUS);
        }
        if (!collectionsMatch(original.getCustomers(), updated.getCustomers(), Customer::getId)) {
            changedFields.add(WOField.CUSTOMERS);
        }

        return changedFields;
    }

    <T> boolean collectionsMatch(Collection<T> a, Collection<T> b, Function<T, Long> idExtractor) {
        if (a == null && b == null) return true;
        if (a == null || b == null) return false;
        if (a.size() != b.size()) return false;
        return a.stream().allMatch(aItem ->
                b.stream().anyMatch(bItem ->
                        idExtractor.apply(bItem).equals(idExtractor.apply(aItem))));
    }

    public Page<WorkOrder> findByCompany(Long id, Pageable pageable) {
        return workOrderRepository.findByCompany_Id(id, pageable);
    }

    public Page<WorkOrder> findByCompanyWithTimeAndCost(Long id, Pageable pageable) {
        return workOrderRepository.findByCompany_IdWithTimeAndCost(id, pageable);
    }

    public static List<String> requiredClosureFields(User user) {
        var settings = user.getCompany().getCompanySettings();
        if (settings == null || settings.getWorkOrderConfiguration() == null) return List.of();
        return settings.getWorkOrderConfiguration().getWorkOrderFieldConfigurations().stream()
                .filter(field -> field.getFieldType() == FieldType.REQUIRED)
                .map(FieldConfiguration::getFieldName).filter(name -> name.startsWith("complete")).sorted().toList();
    }

    public List<WorkOrderTimerRun> activeTimerRuns(long id) {
        return timerRuns(laborService.findRunningByWorkOrder(id));
    }

    private List<WorkOrderTimerRun> timerRuns(List<Labor> running) {
        return running.stream()
                .map(labor -> new WorkOrderTimerRun(labor.getId(), labor.getTimerRunId())).toList();
    }

    /** Every expected refusal is checked before the shared mutation, so offline can persist a refusal receipt. */
    private String statusError(WorkOrder wo, WorkOrderChangeStatusDTO dto, User user, boolean requireGuards,
                               List<WorkOrderTimerRun> running) {
        if (dto.getStatus() == null) return "INVALID_STATUS";
        if (!wo.canBeEditedBy(user)) return "ACCESS_REVOKED";
        if (requireGuards || dto.getBaseRevision() != null || dto.getActiveTimerRuns() != null) {
            if (dto.getBaseRevision() == null) return "STATUS_REVISION_REQUIRED";
            if (dto.getBaseRevision() != wo.getTimerStatusRevision()) return "STATUS_REVISION_CONFLICT";
            if (dto.getActiveTimerRuns() == null || dto.getActiveTimerRuns().stream().anyMatch(run -> run == null
                    || run.laborId() == null || run.timerRunId() == null)) return "STATUS_TIMER_RUNS_REQUIRED";
            if (dto.getStatus() != Status.IN_PROGRESS && !new HashSet<>(dto.getActiveTimerRuns()).equals(new HashSet<>(running)))
                return "STATUS_TIMER_RUNS_CHANGED";
        }
        if (dto.getSignature() != null && (!licenseService.hasEntitlement(LicenseEntitlement.SIGNATURE_CAPTURE)
                || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.SIGNATURE)))
            return "SIGNATURE_CAPTURE_REQUIRED";
        if (dto.getSignature() != null && !dto.getSignature().trim().isEmpty() && !dto.getSignature().trim().startsWith("data:image/"))
            return "INVALID_SIGNATURE";
        if (dto.getStatus() == Status.COMPLETE && wo.isRequiredSignature()
                && (dto.getSignature() == null || dto.getSignature().trim().isEmpty())) return "REQUIRED_SIGNATURE";
        if (dto.getStatus() == Status.COMPLETE) {
            var settings = user.getCompany().getCompanySettings();
            String feedback = Sanitizer.cleanText(dto.getFeedback());
            if (settings != null && settings.getGeneralPreferences() != null && settings.getGeneralPreferences().isAskFeedBackOnWOClosed()
                    && (feedback == null || feedback.isBlank())) return "REQUIRED_FEEDBACK";
            List<String> required = requiredClosureFields(user);
            if (!required.isEmpty()) {
                var presence = workOrderRepository.closurePresence(wo.getId());
                if (required.contains("completeFiles") && !presence.getHasFiles()) return "required_files_on_completion";
                if (required.contains("completeTasks") && presence.getHasUnansweredTasks()) return "required_tasks_on_completion";
                if (required.contains("completeTime") && !presence.getHasTime()) return "required_labor_on_completion";
                if (required.contains("completeParts") && !presence.getHasParts()) return "required_part_on_completion";
                if (required.contains("completeCost") && !presence.getHasCosts()) return "required_cost_on_completion";
            }
        }
        return null;
    }

    @Transactional
    public WorkOrder changeStatus(WorkOrderChangeStatusDTO dto, Long id, User user, String platform) {
        WorkOrder wo = workOrderRepository.findForUpdate(id, user.getCompany().getId())
                .orElseThrow(() -> new CustomException("Not found", HttpStatus.NOT_FOUND));
        em.refresh(wo);
        List<Labor> running = dto.getStatus() == null || dto.getStatus() == Status.IN_PROGRESS
                ? List.of() : laborService.findRunningByWorkOrder(id);
        String error = statusError(wo, dto, user, false, timerRuns(running));
        if (error != null) throw new CustomException(error, error.equals("INVALID_STATUS") ? HttpStatus.NOT_ACCEPTABLE
                : error.startsWith("STATUS_") ? HttpStatus.CONFLICT : error.equals("ACCESS_REVOKED") || error.equals("SIGNATURE_CAPTURE_REQUIRED") ? HttpStatus.FORBIDDEN : HttpStatus.BAD_REQUEST);
        return mutateStatus(dto, wo, running, user, platform, null);
    }

    public record OfflineStatusOutcome(WorkOrder workOrder, List<WorkOrderTimerRun> stoppedTimerRuns, String error, boolean conflict) {}

    @Transactional
    public OfflineStatusOutcome applyOfflineStatus(long id, MobileOfflineStatusChange change, long revision,
                                                   List<WorkOrderTimerRun> expectedRuns, User user, String platform, UUID operationId) {
        WorkOrder wo = workOrderRepository.findForUpdate(id, user.getCompany().getId()).orElse(null);
        if (wo == null) return new OfflineStatusOutcome(null, List.of(), "TARGET_NOT_FOUND", false);
        em.refresh(wo);
        WorkOrderChangeStatusDTO dto = new WorkOrderChangeStatusDTO();
        dto.setStatus(change.status()); dto.setFeedback(change.feedback()); dto.setSignature(change.signature());
        dto.setBaseRevision(revision); dto.setActiveTimerRuns(expectedRuns);
        List<Labor> running = dto.getStatus() == Status.IN_PROGRESS ? List.of() : laborService.findRunningByWorkOrder(id);
        var stopped = timerRuns(running);
        String error = statusError(wo, dto, user, true, stopped);
        if (error != null) return new OfflineStatusOutcome(wo, List.of(), error, error.startsWith("STATUS_"));
        if (wo.getStatus() == Status.COMPLETE && change.status() == Status.COMPLETE)
            return new OfflineStatusOutcome(wo, List.of(), "ALREADY_COMPLETED", true);
        WorkOrder result = mutateStatus(dto, wo, running, user, platform, operationId);
        return new OfflineStatusOutcome(result, stopped, null, false);
    }

    /** Connected delivery stays immediate; only offline delivery waits for its receipt transaction. */
    private void offlineEffect(UUID operationId, long workOrderId, String name, Runnable action) {
        if (operationId == null) { action.run(); return; }
        if (!org.springframework.transaction.support.TransactionSynchronizationManager.isSynchronizationActive())
            throw new IllegalStateException("Offline effects require the receipt transaction");
        org.springframework.transaction.support.TransactionSynchronizationManager.registerSynchronization(
                new org.springframework.transaction.support.TransactionSynchronization() {
                    @Override public void afterCommit() {
                        try { action.run(); }
                        catch (Exception failure) {
                            log.error("OFFLINE_EFFECT_FAILED operation={} workOrder={} effect={}", operationId, workOrderId, name, failure);
                        }
                    }
                });
    }

    private WorkOrder mutateStatus(WorkOrderChangeStatusDTO dto, WorkOrder mutableWO, List<Labor> running,
                                   User user, String platform, UUID operationId) {
        Long id = mutableWO.getId();
        BiConsumer<String, Runnable> effects = (name, action) -> offlineEffect(operationId, id, name, action);
        if (mutableWO.getFirstTimeToReact() == null && !dto.getStatus().equals(Status.ON_HOLD))
            mutableWO.setFirstTimeToReact(new Date());
        Status savedWorkOrderStatusBefore = mutableWO.getStatus();
        Long categoryId = mutableWO.getCategory() == null ? null : mutableWO.getCategory().getId();
        mutableWO.setSignature(dto.getSignature());
        mutableWO.setStatus(dto.getStatus());
        mutableWO.setFeedback(Sanitizer.cleanText(dto.getFeedback()));

        if (dto.getStatus() != Status.COMPLETE) {
            mutableWO.setCompletedOn(null);
            mutableWO.setCompletedBy(null);
        }
        // Reaffirming a pause is still an explicit decision that a delayed start must respect.
        mutableWO.setTimerStatusRevision(Math.addExact(mutableWO.getTimerStatusRevision(), 1));
        if (!dto.getStatus().equals(Status.IN_PROGRESS)) {
            if (dto.getStatus().equals(Status.COMPLETE)) {
                mutableWO.setCompletedBy(user);
                mutableWO.setCompletedOn(new Date());
                if (mutableWO.getAsset() != null) {
                    Asset asset = mutableWO.getAsset();
                    Collection<WorkOrder> workOrdersOfSameAsset = findByAsset(asset.getId());
                    if (workOrdersOfSameAsset.stream().noneMatch(workOrder1 -> !workOrder1.getId().equals(id) && !workOrder1.getStatus().equals(Status.COMPLETE))) {
                        if (operationId == null) assetService.stopDownTime(asset.getId(), Helper.getLocale(user));
                        else assetService.stopDownTime(asset.getId(), Helper.getLocale(user), effects);
                    }
                }
                if (mutableWO.getParentPreventiveMaintenance() != null
                        && (operationId != null || mutableWO.getAsset() != null)
                        && savedWorkOrderStatusBefore != Status.COMPLETE
                        && isLatestWorkOrderOfPM(mutableWO)) {
                    Long scheduleId = mutableWO.getParentPreventiveMaintenance().getSchedule().getId();
                    Date completedDate = new Date(mutableWO.getCompletedOn().getTime());
                    if (operationId == null)
                        scheduleService.scheduleNextWorkOrderJobAfterCompletion(scheduleId, completedDate);
                    else
                        scheduleService.scheduleNextWorkOrderJobForOfflineCompletion(scheduleId, completedDate);
                }
            }
            running.forEach(laborService::stopUnderWorkOrderLock);
        }
        List<WOField> changed = savedWorkOrderStatusBefore == mutableWO.getStatus()
                ? List.of() : List.of(WOField.STATUS);
        WorkOrder patchedWorkOrder = saveAndFlushWithWebhook(mutableWO, user.getCompany(),
                savedWorkOrderStatusBefore, categoryId, changed, effects);

        if (patchedWorkOrder.getStatus().equals(Status.COMPLETE) && !savedWorkOrderStatusBefore.equals(Status.COMPLETE)) {
            List<User> admins =
                    userService.findWorkersByCompany(user.getCompany().getId()).stream().filter(ownUser -> ownUser.getRole().getViewPermissions().contains(PermissionEntity.SETTINGS) && ownUser.isEnabled() && ownUser.getUserSettings().shouldEmailUpdatesForWorkOrders()).collect(Collectors.toList());
            List<Notification> completionNotifications = admins.stream().map(admin -> new Notification(messageSource.getMessage("complete_work_order_content", new String[]{patchedWorkOrder.getTitle(), user.getFullName()}, Helper.getLocale(admin)), admin,
                    NotificationType.WORK_ORDER, id)).collect(Collectors.toList());
            String completionTitle = messageSource.getMessage("complete_work_order", null, Helper.getLocale(user));
            effects.accept("completion-notifications", () -> notificationService.createMultiple(completionNotifications, true, completionTitle));
            Collection<Workflow> workflows =
                    workflowService.findByMainConditionAndCompany(WFMainCondition.WORK_ORDER_CLOSED,
                            user.getCompany().getId());
            workflows.forEach(workflow -> workflowService.runWorkOrder(workflow, patchedWorkOrder));

            if ("ios".equalsIgnoreCase(platform) || "android".equalsIgnoreCase(platform)) {
                reviewEligibilityService.incrementWorkOrder(reviewEligibilityService.getOrCreate(user));
            }
        }
        if (user.getCompany().getCompanySettings().getGeneralPreferences().isWoUpdateForRequesters()
                && savedWorkOrderStatusBefore != patchedWorkOrder.getStatus()
                && patchedWorkOrder.getParentRequest() != null) {
            Long requesterId = patchedWorkOrder.getParentRequest().getCreatedBy();
            String requesterEmail = null;
            User requester = null;
            if (requesterId == null) {
                String contact = patchedWorkOrder.getParentRequest().getContact();
                if (contact != null && Helper.isValidEmailAddress(contact)) {
                    requesterEmail = contact;
                }
            } else {
                // The requester may have deleted their account since creating the request.
                requester = userService.findById(requesterId).orElse(null);
                if (requester != null) requesterEmail = requester.getEmail();
            }
            Locale locale = Helper.getLocale(user);
            String message = messageSource.getMessage("notification_wo_request",
                    new Object[]{patchedWorkOrder.getTitle(),
                            messageSource.getMessage(patchedWorkOrder.getStatus().toString(), null, locale)},
                    locale);
            if (requester != null) {
                Notification requesterNotification = new Notification(message, requester, NotificationType.WORK_ORDER, id);
                effects.accept("requester-notification", () -> notificationService.create(requesterNotification));
            }
            if ((requester != null && requester.getUserSettings().shouldEmailUpdatesForRequests() && requester.isEnabled()) || requesterEmail != null) {
                Map<String, Object> mailVariables = new HashMap<String, Object>() {{
                    put("workOrderLink", frontendUrl + "/app/work-orders/" + id);
                    put("message", message);
                }};
                if (operationId != null) {
                    mailVariables.put("offlineOperationId", operationId.toString());
                    mailVariables.put("workOrderId", id);
                }
                String email = requesterEmail;
                String subject = messageSource.getMessage("request_update", null, locale);
                effects.accept("requester-email", () -> mailServiceFactory.getMailService().sendMessageUsingThymeleafTemplate(new String[]{email},
                        subject, mailVariables, "requester-update.html", locale, null));
            }
        }
        return patchedWorkOrder;
    }

    /**
     * Only the newest work order of a preventive maintenance drives a completion-based schedule. Completing an
     * older one (or a reopened one) after the next work order was already generated must not schedule another.
     */
    private boolean isLatestWorkOrderOfPM(WorkOrder workOrder) {
        Page<WorkOrder> latest = findLastByPM(workOrder.getParentPreventiveMaintenance().getId(), 1);
        return latest.hasContent() && latest.getContent().get(0).getId().equals(workOrder.getId());
    }

    public void generatePdfStream(Long id, User user, ReportConfig config, OutputStream outputStream) {
        Optional<WorkOrder> optionalWorkOrder = findById(id);
        if (optionalWorkOrder.isPresent()) {
            WorkOrder savedWorkOrder = optionalWorkOrder.get();
            if (savedWorkOrder.canBeViewedBy(user)) {
                generatePdfStream(savedWorkOrder, user, config, outputStream);
            } else throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    public void generatePdfStream(WorkOrder savedWorkOrder, User user, ReportConfig config, OutputStream outputStream) {
        StorageService storageService = storageServiceFactory.getStorageService();
        Context thymeleafContext = new Context();
        thymeleafContext.setLocale(Helper.getLocale(user));
        Optional<User> creator = savedWorkOrder.getCreatedBy() == null ? Optional.empty() :
                userService.findById(savedWorkOrder.getCreatedBy());
        List<Task> tasks = taskService.findByWorkOrder(savedWorkOrder.getId());
        Map<Long, String[]> tasksImagesPaths = tasks.stream()
                .collect(Collectors.toMap(
                        Task::getId,
                        task -> task.getImages().stream()
                                .map(PdfReportUtils::getImageReportStoragePath)
                                .filter(Objects::nonNull)
                                .toArray(String[]::new)
                ));
        Collection<PartQuantity> partQuantities = config.isCost() ?
                partQuantityService.findByWorkOrder(savedWorkOrder.getId()) :
                Collections.emptyList();
        Collection<Labor> labors = config.isCost() ? laborService.findByWorkOrder(savedWorkOrder.getId()) :
                Collections.emptyList();
        Collection<Relation> relations = config.isRelations() ?
                relationService.findByWorkOrder(savedWorkOrder.getId()) :
                Collections.emptyList();
        Collection<AdditionalCost> additionalCosts = config.isCost() ?
                additionalCostService.findByWorkOrder(savedWorkOrder.getId()) : Collections.emptyList();
        Collection<WorkOrderHistory> workOrderHistories = config.isWorkOrderHistory() ?
                workOrderHistoryService.findByWorkOrder(savedWorkOrder.getId()) : Collections.emptyList();
        List<Comment> comments = config.isComments() ? commentService.findByCriteria(
                new CommentCriteria() {{
                    setWorkOrderId(savedWorkOrder.getId());
                }}, user) : Collections.emptyList();
        Map<Long, String[]> commentFilesPaths = comments.stream()
                .collect(Collectors.toMap(
                        Comment::getId,
                        comment -> comment.getFiles().stream()
                                .map(PdfReportUtils::getImageReportStoragePath)
                                .filter(Objects::nonNull)
                                .toArray(String[]::new)
                ));
        String[] workOrderFilesPaths = config.isFiles() ? savedWorkOrder.getFiles().stream()
                .map(PdfReportUtils::getImageReportStoragePath)
                .filter(Objects::nonNull)
                .toArray(String[]::new) : new String[0];
        String reportColor = PdfReportUtils.resolveReportColor(
                user.getCompany().getCompanySettings().getGeneralPreferences().getColor(),
                brandingService.getMailBackgroundColor());
        Map<String, Object> variables = new HashMap<String, Object>() {{
            put("companyName", user.getCompany().getName());
            put("companyPhone", user.getCompany().getPhone());
            put("companyLogo", user.getCompany().getLogo() == null ? null :
                    PdfReportUtils.getImageReportStoragePath(user.getCompany().getLogo()));
            put("currency",
                    user.getCompany().getCompanySettings().getGeneralPreferences().getCurrency().getCode());
            put("dateFormat", user.getCompany().getCompanySettings().getGeneralPreferences().getDateFormat());
            put("timeZone", user.getCompany().getCompanySettings().getGeneralPreferences().getTimeZone());
            put("assignedTo",
                    Helper.enumerate(savedWorkOrder.getAssignedTo().stream().map(User::getFullName).collect(Collectors.toList())));
            put("customers",
                    Helper.enumerate(savedWorkOrder.getCustomers().stream().map(Customer::getName).collect(Collectors.toList())));
            put("workOrder", savedWorkOrder);
            put("primaryUserName", savedWorkOrder.getPrimaryUser() == null ? null :
                    savedWorkOrder.getPrimaryUser().getFullName());
            put("createdBy", creator.<Object>map(User::getFullName).orElse(null));
            put("tasks", tasks);
            put("labors", labors);
            put("relations", relations);
            put("additionalCosts", additionalCosts);
            put("workOrderHistories", workOrderHistories);
            put("partQuantities", partQuantities);
            put("environment", environment);
            put("tasksImagesPaths", tasksImagesPaths);
            put("messageSource", messageSource);
            put("locale", Helper.getLocale(user));
            put("dir", Helper.isRtl(user.getCompany()) ? "rtl" : "ltr");
            put("reportConfig", config);
            put("comments", comments);
            put("commentFilesPaths", commentFilesPaths);
            put("workOrderFilesPaths", workOrderFilesPaths);
            put("backgroundColor", reportColor);
            put("workOrderImagePath", savedWorkOrder.getImage() == null ? null :
                    PdfReportUtils.getImageReportStoragePath(savedWorkOrder.getImage()));
        }};
        thymeleafContext.setVariables(variables);

        String reportHtml = thymeleafTemplateEngine.process("work-order-report.html", thymeleafContext);

        String reportHtmlTransformed = variables.get("dir") == "rtl" ?
                TextDirectionUtils.transformHtmlText(reportHtml) : reportHtml;

        HtmlConverter.convertToPdf(reportHtmlTransformed, outputStream,
                PdfReportUtils.createReportConverterProperties(storageService::download));
    }

    @Deprecated
    public byte[] generatePdfBytes(WorkOrder savedWorkOrder, User user, ReportConfig config) {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        generatePdfStream(savedWorkOrder, user, config, baos);
        return baos.toByteArray();
    }

    @Deprecated
    public String generateReport(Long id, User user, ReportConfig config) {
        Optional<WorkOrder> optionalWorkOrder = findById(id);
        if (optionalWorkOrder.isPresent()) {
            WorkOrder savedWorkOrder = optionalWorkOrder.get();
            if (savedWorkOrder.canBeViewedBy(user)) {
                byte[] bytes = generatePdfBytes(savedWorkOrder, user, config);
                MultipartFile file = new MultipartFileImpl(bytes, "Work Order Report.pdf");
                return storageServiceFactory.getStorageService().uploadAndSign(file,
                        "reports/" + user.getCompany().getId());
            } else throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }


    @Transactional
    public void deleteByIdAndUser(Long id, User user) {
        Optional<WorkOrder> optionalWorkOrder = findById(id);
        if (optionalWorkOrder.isPresent()) {
            WorkOrder savedWorkOrder = optionalWorkOrder.get();
            if (savedWorkOrder.canBeDeletedBy(user)) {
                Map<String, Object> mailVariables = new HashMap<String, Object>() {{
                    put("workOrdersLink", frontendUrl + "/app/work-orders");
                    put("workOrderTitle", savedWorkOrder.getTitle());
                    put("deleter", user.getFullName());
                }};
                String title = messageSource.getMessage("deleted_wo", null, Helper.getLocale(user));

                List<User> usersToMail =
                        userService.findByCompany(user.getCompany().getId()).stream().filter(user1 -> user1.getRole()
                                        .getViewPermissions().contains(PermissionEntity.SETTINGS))
                                .filter(user1 -> user1.isEnabled() && user1.getUserSettings().isEmailNotified()).toList();

                mailServiceFactory.getMailService().sendMessageUsingThymeleafTemplate(usersToMail.stream().map(User::getEmail)
                                .toArray(String[]::new), title, mailVariables, "deleted-work-order.html",
                        Helper.getLocale(user), null);

                delete(savedWorkOrder, user.getCompany());
            } else throw new CustomException("Forbidden", HttpStatus.FORBIDDEN);
        } else throw new CustomException("WorkOrder not found", HttpStatus.NOT_FOUND);
    }

    @Transactional
    public WorkOrder createByUser(WorkOrderPostDTO workOrderReq, User user) {
        return createByUser(workOrderReq, user, null);
    }

    @Transactional
    public WorkOrder createByUser(WorkOrderPostDTO workOrderReq, User user, UUID operationId) {
        if (!(user.getRole().getCreatePermissions().contains(PermissionEntity.WORK_ORDERS)
                && (workOrderReq.getSignature() == null ||
                user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.SIGNATURE))))
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        if (user.getCompany().getCompanySettings().getGeneralPreferences().isAutoAssignWorkOrders()) {
            User primaryUser = workOrderReq.getPrimaryUser();
            workOrderReq.setPrimaryUser(primaryUser == null ? user : primaryUser);
        }
        workOrderTemplateService.validateSelection(user, workOrderReq.getTemplateId());
        if (workOrderReq.getTemplateId() == null
                && ((workOrderReq.getTemplateTasks() != null && !workOrderReq.getTemplateTasks().isEmpty())
                    || (workOrderReq.getPlannedParts() != null && !workOrderReq.getPlannedParts().isEmpty()))) {
            throw new CustomException("Select a template before submitting template tasks or parts",
                    HttpStatus.BAD_REQUEST);
        }
        WorkOrder createdWorkOrder = create(workOrderReq, user.getCompany(), user, operationId,
                workOrderReq.getTemplateId() != null);

        if (!user.getCompany().isFirstWorkOrderCreated()) {
            user.getCompany().setFirstWorkOrderCreated(true);
            companyService.update(user.getCompany());
            Map<String, Object> metadata = new HashMap<>();
            metadata.put("work_order_id", createdWorkOrder.getId());
            metadata.put("work_order_title", createdWorkOrder.getTitle());
            offlineEffect(operationId, createdWorkOrder.getId(), "company-activation",
                    () -> intercomService.createCompanyActivationEvent(
                    "first-work-order-created",
                    user.getCompany().getId(),
                    user.getEmail(),
                    metadata
            ));
        }

        return createdWorkOrder;
    }

    public List<WorkOrder> getWorkOrdersByPart(Long partId) {
        Collection<PartQuantity> partQuantities = partQuantityService.findByPart(partId).stream()
                .filter(partQuantity -> partQuantity.getWorkOrder() != null).toList();
        Collection<WorkOrder> workOrders =
                partQuantities.stream().map(PartQuantity::getWorkOrder).toList();
        return workOrders.stream().collect(Collectors.collectingAndThen(
                Collectors.toCollection(() -> new TreeSet<>(Comparator.comparingLong(WorkOrder::getId))),
                ArrayList::new));
    }

    public void sendReport(Long id, WorkOrderSendReportDTO request, User user) {
        Optional<WorkOrder> optionalWorkOrder = findById(id);
        if (optionalWorkOrder.isEmpty()) {
            throw new CustomException("Not found", HttpStatus.NOT_FOUND);
        }
        WorkOrder savedWorkOrder = optionalWorkOrder.get();

        if (!savedWorkOrder.canBeViewedBy(user)) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }

        List<Customer> customersInDb =
                customerService.findByCompanyAndIdIn(user.getCompany().getId(),
                        request.getCustomers().stream().map(Customer::getId).toList());

        List<String> customerEmails = customersInDb.stream()
                .map(Customer::getEmail)
                .filter(email -> email != null && !email.isBlank())
                .toList();

        if (customerEmails.isEmpty()) {
            throw new CustomException("No contractors with email addresses found", HttpStatus.BAD_REQUEST);
        }

        ReportConfig config = request.getConfig() != null ? request.getConfig() : new ReportConfig();
        byte[] pdfBytes = generatePdfBytes(savedWorkOrder, user, config);

        Set<String> allRecipients = new HashSet<>(customerEmails);
        allRecipients.add(user.getEmail());

        Locale locale = Helper.getLocale(user);
        String subject = messageSource.getMessage("workOrderReportSubject",
                null, locale);

        String customMessage = request.getMessage() != null ? Sanitizer.cleanText(request.getMessage()) : "";
        String messageBody = messageSource.getMessage("workOrderReportBody",
                new Object[]{user.getFullName(), customMessage, savedWorkOrder.getTitle()},
                locale);

        Map<String, Object> mailVariables = new HashMap<>();
        mailVariables.put("messageBody", messageBody);

        List<EmailAttachmentDTO> attachments = Collections.singletonList(
                EmailAttachmentDTO.builder()
                        .attachmentName(emailMessageSource.getMessage("workOrderReport", null, locale) + ".pdf")
                        .attachmentData(pdfBytes)
                        .attachmentType("application/pdf")
                        .build()
        );

        mailServiceFactory.getMailService().sendMessageUsingThymeleafTemplate(
                allRecipients.toArray(new String[0]),
                subject,
                mailVariables,
                "work-order-report-email.html",
                locale,
                attachments
        );
    }

    private Specification<WorkOrder> buildDateRangeSpec(Date start, Date end) {
        return (root, query, cb) -> {
            Predicate estimatedStartInRange = cb.and(
                    cb.greaterThanOrEqualTo(root.get("estimatedStartDate"), start),
                    cb.lessThanOrEqualTo(root.get("estimatedStartDate"), end)
            );
            Predicate dueDateInRange = cb.and(
                    cb.isNull(root.get("estimatedStartDate")),
                    cb.greaterThanOrEqualTo(root.get("dueDate"), start),
                    cb.lessThanOrEqualTo(root.get("dueDate"), end)
            );
            return cb.or(estimatedStartInRange, dueDateInRange);
        };
    }

    public Collection<CalendarEvent<WorkOrderBaseMiniDTO>> getEvents(@Valid DateRange dateRange, Long companyId,
                                                                     User user) {
        if (user.getRole().getViewPermissions().contains(PermissionEntity.WORK_ORDERS)) {
            return TenantAspectUtils.executeWithDisabledCompanyCheck(() -> {
                List<Long> companyIds = user.getSuperAccountRelations().isEmpty()
                        ? Collections.singletonList(user.getCompany().getId())
                        : user.getSuperAccountRelations().stream()
                        .map(rel -> rel.getChildUser().getCompany().getId())
                        .distinct()
                        .toList();
                if (companyId != null) {
                    if (!companyIds.contains(companyId))
                        throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
                    companyIds = Collections.singletonList(companyId);
                }

                List<CalendarEvent<WorkOrderBaseMiniDTO>> result = new ArrayList<>();
                for (Long compId : companyIds) {
                    SearchCriteria pmSearchCriteria = new SearchCriteria();
                    pmSearchCriteria.getFilterFields().add(FilterField.builder()
                            .field("company")
                            .value(compId)
                            .operation("eq")
                            .values(new ArrayList<>()).build());
                    pmSearchCriteria.getFilterFields().add(FilterField.builder()
                            .field("createdAt")
                            .operation("le")
                            .value(dateRange.getEnd())
                            .values(new ArrayList<>()).build());
                    if (dateRange.getFilterFields() != null) {
                        Set<String> pmFields = Set.of(
                                "dueDate", "priority", "estimatedDuration", "estimatedStartDate",
                                "description", "title", "requiredSignature", "image",
                                "category", "location", "team", "primaryUser",
                                "assignedTo", "customers", "files", "asset",
                                "company", "createdBy", "createdAt", "updatedAt"
                        );
                        dateRange.getFilterFields().stream()
                                .filter(f -> pmFields.contains(f.getField()))
                                .forEach(pmSearchCriteria.getFilterFields()::add);
                    }
                    result.addAll(preventiveMaintenanceService.getEventsByCriteria(pmSearchCriteria).stream()
                            .filter(calendarEvent -> calendarEvent.getDate().after(new Date()))
                            .filter(calendarEvent -> canViewWorkOrderBase(user, calendarEvent.getEvent()))
                            .map(calendarEvent -> new CalendarEvent<>(calendarEvent.getType(),
                                    preventiveMaintenanceMapper.toBaseMiniDto(calendarEvent.getEvent()),
                                    calendarEvent.getDate(),
                                    calendarEvent.getEndDate()))
                            .toList());

                    SearchCriteria woSearchCriteria = new SearchCriteria();
                    if (dateRange.getFilterFields() != null) {
                        woSearchCriteria.getFilterFields().addAll(dateRange.getFilterFields());
                    }
                    woSearchCriteria = getSearchCriteria(user, woSearchCriteria);
                    SpecificationBuilder<WorkOrder> builder = new SpecificationBuilder<>();
                    woSearchCriteria.getFilterFields().forEach(builder::with);
                    Specification<WorkOrder> spec = builder.build();
                    Specification<WorkOrder> dateSpec = buildDateRangeSpec(dateRange.getStart(), dateRange.getEnd());
                    spec = spec != null ? spec.and(dateSpec) : dateSpec;
                    workOrderRepository.findAll(spec).stream()
                            .filter(workOrder -> canViewWorkOrderBase(user, workOrder))
                            .map(workOrder -> {
                                WorkOrderBaseMiniDTO miniDto = workOrderMapper.toBaseMiniDto(workOrder);
                                long durationMillis = workOrder.getEstimatedDuration() > 0
                                        ? (long) (workOrder.getEstimatedDuration() * 3600_000)
                                        : 3600_000L;
                                Date eventDate;
                                Date eventEndDate;
                                if (workOrder.getEstimatedStartDate() != null) {
                                    eventDate = workOrder.getEstimatedStartDate();
                                    eventEndDate = new Date(eventDate.getTime() + durationMillis);
                                } else {
                                    eventEndDate = workOrder.getDueDate();
                                    eventDate = new Date(eventEndDate.getTime() - durationMillis);
                                }
                                return new CalendarEvent<>("WORK_ORDER", miniDto, eventDate, eventEndDate);
                            })
                            .forEach(result::add);
                }
                return result;
            });
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    private boolean canViewWorkOrderBase(User user, WorkOrderBase workOrderBase) {
        boolean canViewOthers =
                user.getRole().getViewOtherPermissions().contains(workOrderBase instanceof PreventiveMaintenance ?
                        PermissionEntity.PREVENTIVE_MAINTENANCES : PermissionEntity.WORK_ORDERS);
        return canViewOthers || (workOrderBase.getCreatedBy() != null && workOrderBase.getCreatedBy().equals(user.getId())) || workOrderBase.isAssignedTo(user);

    }

    private WorkOrderPatchDTO attachmentOnlyPatch(WorkOrder current, WorkOrderPatchDTO requested) {
        if (!requested.isImagePresent() && !requested.isFilesPresent())
            throw new CustomException("ATTACHMENTS_REQUIRED", HttpStatus.BAD_REQUEST);
        WorkOrderPatchDTO effective = workOrderMapper.toPatchDto(current);
        if (requested.isImagePresent()) effective.setImage(requested.getImage());
        if (requested.isFilesPresent()) effective.setFiles(requested.getFiles());
        // MapStruct calls the setters when copying the current model. Presence must
        // describe the incoming mutation, not the complete business-field snapshot.
        effective.setImagePresent(requested.isImagePresent());
        effective.setFilesPresent(requested.isFilesPresent());
        effective.setAttachmentsBase(requested.getAttachmentsBase());
        effective.setCustomFields(Collections.emptyList());
        return effective;
    }

    /** All attachment writes share the work-order row lock, including ordinary connected edits. */
    void applyAttachmentPatch(WorkOrder workOrder, WorkOrderPatchDTO patch, User user) {
        var base = patch.getAttachmentsBase();
        if (patch.isImagePresent()) {
            Long current = workOrder.getImage() == null ? null : workOrder.getImage().getId();
            Long requestedImage = patch.getImage() == null ? null : patch.getImage().getId();
            if (base != null && !Objects.equals(current, base.imageId()))
                throw new CustomException("ATTACHMENTS_CONFLICT", HttpStatus.CONFLICT);
            // Keeping the intervention's current image is not a catalogue lookup.
            if (!Objects.equals(current, requestedImage))
                workOrder.setImage(patch.getImage() == null ? null : checkedAttachmentForWrite(requestedImage, user));
        }
        if (patch.isFilesPresent()) {
            List<File> requested = patch.getFiles() == null ? List.of() : patch.getFiles();
            Set<Long> requestedIds = new LinkedHashSet<>();
            for (File file : requested) {
                if (file == null || file.getId() == null)
                    throw new CustomException("FILE_NOT_FOUND", HttpStatus.BAD_REQUEST);
                requestedIds.add(file.getId());
            }
            Set<Long> current = workOrder.getFiles().stream().map(File::getId).collect(Collectors.toSet());
            if (base != null && base.fileIds() == null) {
                if (!current.equals(requestedIds))
                    throw new CustomException("ATTACHMENTS_BASE_REQUIRED", HttpStatus.CONFLICT);
            } else {
                // Older connected clients submit a replacement list. Guarded clients submit a delta from their baseline.
                Set<Long> initial = base == null ? current : new HashSet<>(base.fileIds());
                List<File> additions = new ArrayList<>();
                for (Long id : requestedIds) {
                    // Current associations need no catalogue permission. An old baseline
                    // item removed elsewhere is not reattached by an unchanged form value.
                    if (!initial.contains(id) && !current.contains(id)) additions.add(checkedAttachmentForWrite(id, user));
                }
                workOrder.getFiles().removeIf(file -> initial.contains(file.getId()) && !requestedIds.contains(file.getId()));
                workOrder.getFiles().addAll(additions);
            }
        }
    }

    private File findAttachment(Long id, User user) {
        if (id == null) throw new CustomException("FILE_NOT_FOUND", HttpStatus.BAD_REQUEST);
        return fileRepository.findByIdAndCompany_Id(id, user.getCompany().getId())
                .orElseThrow(() -> new CustomException("FILE_NOT_FOUND", HttpStatus.NOT_FOUND));
    }

    File checkedAttachmentForWrite(Long id, User user) {
        File file = findAttachment(id, user);
        if (file.canBeViewedBy(user)) return file;
        // Connected form uploads are identified by immutable server audit ownership,
        // not the caller's File DTO or a guessable id. Keep the upload's current
        // creation/license/plan checks without consuming another upload allowance.
        if (file.getCreatedBy() == null || !file.getCreatedBy().equals(user.getId()))
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        fileService.checkUploadAccess(user, false);
        return file;
    }

    private File checkedAttachment(Long id, User user) {
        File file = findAttachment(id, user);
        if (!file.canBeViewedBy(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        return file;
    }

    public record OfflineAttachmentOutcome(WorkOrder workOrder, String error, boolean conflict) {}

    @Transactional
    public OfflineAttachmentOutcome applyOfflineAttachments(long id, List<File> additions, File image,
                                                              Long baseImageId, boolean changesImage, User user) {
        var found = workOrderRepository.findForUpdate(id, user.getCompany().getId());
        if (found.isEmpty()) return new OfflineAttachmentOutcome(null, "TARGET_NOT_FOUND", false);
        WorkOrder workOrder = found.get();
        em.refresh(workOrder);
        if (!workOrder.canBeEditedBy(user)) return new OfflineAttachmentOutcome(null, "ACCESS_REVOKED", false);
        Long currentImage = workOrder.getImage() == null ? null : workOrder.getImage().getId();
        if (changesImage && !Objects.equals(currentImage, baseImageId))
            return new OfflineAttachmentOutcome(workOrder, "ATTACHMENTS_CONFLICT", true);
        if (changesImage && (image == null || image.getType() != FileType.IMAGE))
            return new OfflineAttachmentOutcome(workOrder, "INVALID_FILE_TARGET", false);
        Set<Long> current = workOrder.getFiles().stream().map(File::getId).collect(Collectors.toSet());
        additions.forEach(file -> { if (current.add(file.getId())) workOrder.getFiles().add(file); });
        if (changesImage) workOrder.setImage(image);
        workOrderRepository.saveAndFlush(workOrder);
        return new OfflineAttachmentOutcome(workOrder, null, false);
    }

    public record OfflineAttachmentsChanged(long workOrderId, long companyId) {}

    @org.springframework.transaction.event.TransactionalEventListener(phase = org.springframework.transaction.event.TransactionPhase.AFTER_COMMIT)
    @org.springframework.transaction.annotation.Transactional(propagation = org.springframework.transaction.annotation.Propagation.REQUIRES_NEW)
    public void afterOfflineAttachmentsChanged(OfflineAttachmentsChanged event) {
        workOrderRepository.findByIdAndCompany_Id(event.workOrderId(), event.companyId()).ifPresent(workOrder -> {
            Map<String, Object> payload = new HashMap<>();
            payload.put("workOrderId", workOrder.getId());
            payload.put("workOrderTitle", workOrder.getTitle());
            webhookDispatchService.dispatchWebhook(workOrder.getCompany(), WebhookEvent.WORK_ORDER_CHANGE, payload,
                    "changedWorkOrder", workOrderMapper.toShowDto(workOrder), List.of(), null, null, null, null);
        });
    }

    @Transactional
    public List<File> addFiles(Long workOrderId, List<File> files, User user) {
        WorkOrder workOrder = workOrderRepository.findForUpdate(workOrderId, user.getCompany().getId())
                .orElseThrow(() -> new CustomException("Not found", HttpStatus.NOT_FOUND));
        em.refresh(workOrder);
        if (!workOrder.canBeEditedBy(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        List<File> checked = files.stream().map(file -> checkedAttachment(file.getId(), user)).toList();
        Set<Long> current = workOrder.getFiles().stream().map(File::getId).collect(Collectors.toSet());
        checked.forEach(file -> { if (current.add(file.getId())) workOrder.getFiles().add(file); });
        save(workOrder);
        return workOrder.getFiles();
    }

    @Transactional
    public List<File> removeFile(Long workOrderId, Long fileId, User user) {
        WorkOrder workOrder = workOrderRepository.findForUpdate(workOrderId, user.getCompany().getId())
                .orElseThrow(() -> new CustomException("Not found", HttpStatus.NOT_FOUND));
        em.refresh(workOrder);
        if (!workOrder.canBeEditedBy(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        workOrder.getFiles().removeIf(file -> file.getId().equals(fileId));
        save(workOrder);
        return workOrder.getFiles();
    }
}
