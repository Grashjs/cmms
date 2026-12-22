package com.grash.service;

import com.grash.model.Asset;
import com.grash.model.CustomField;
import com.grash.model.Location;
import com.grash.model.Subscription;
import com.grash.model.Team;
import com.grash.model.WorkOrderCategory;
import com.grash.dto.offline.MobileOfflineWorkOrderCreation;
import com.grash.dto.offline.MobileOfflineClosure;
import com.grash.dto.offline.MobileOfflineTimePermissions;
import com.grash.dto.offline.MobileOfflineLimits;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.model.enums.CustomFieldType;
import com.grash.dto.workOrder.WorkOrderPostDTO;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.FieldType;
import com.grash.model.enums.FileType;
import com.grash.model.enums.Priority;
import com.grash.model.enums.RoleCode;
import com.grash.model.enums.TaskType;
import com.grash.exception.CustomException;
import com.grash.utils.Sanitizer;
import org.springframework.http.HttpStatus;
import com.grash.model.User;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.RoleType;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.HashSet;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class MobileOfflineAccessService {
    private static final String ASSET_VISIBILITY = """
            :viewOthers = true or a.createdBy = :user or primaryUser.id = :user
            or exists (select 1 from Asset direct join direct.assignedTo u where direct.id = a.id and u.id = :user)
            or exists (select 1 from Asset byTeam join byTeam.teams team join team.users u
                       where byTeam.id = a.id and u.id = :user)
            """;

    private final EntityManager em;
    private final LicenseService licenseService;
    private final WorkOrderService workOrders;

    @Value("${cloud-version}")
    private boolean cloudVersion;

    public Optional<Instant> authorizationExpiry(User user, Instant now) {
        if (!user.isEnabled() || user.getCompany() == null || user.getRole() == null
                || user.getRole().getRoleType() != RoleType.ROLE_CLIENT) return Optional.empty();

        Instant maxExpiry = now.plus(Duration.ofDays(30));
        if (!cloudVersion) {
            return licenseService.hasProfessionalOrBusinessLicense(now) ? Optional.of(maxExpiry) : Optional.empty();
        }

        Subscription subscription = user.getCompany().getSubscription();
        if (subscription == null || subscription.getSubscriptionPlan() == null
                || (subscription.getStartsOn() != null && subscription.getStartsOn().toInstant().isAfter(now)))
            return Optional.empty();

        String plan = subscription.getSubscriptionPlan().getCode();
        boolean business = "BUSINESS".equals(plan);
        // Paddle updates the active plan when a paid subscription changes or is paused.
        if (subscription.isActivated() && (business || "PROFESSIONAL".equals(plan))) return Optional.of(maxExpiry);
        if (!business || subscription.getPaddleSubscriptionId() != null || subscription.getEndsOn() == null)
            return Optional.empty();

        Instant trialExpiry = subscription.getEndsOn().toInstant();
        if (!trialExpiry.isAfter(now)) return Optional.empty();
        return Optional.of(trialExpiry.isBefore(maxExpiry) ? trialExpiry : maxExpiry);
    }

    public record CreationAsset(long id, String name, String customId, Long parentId, Long locationId) {}
    public record CreationLocation(long id, String name, String customId) {}
    public record CreationOptions(List<CreationAsset> assets, List<CreationLocation> locations, List<CustomField> customFields,
                                  MobileOfflineTimePermissions timePermissions, MobileOfflineClosure closure, Instant observedAt) {
        public CreationOptions(List<CreationAsset> assets, List<CreationLocation> locations, List<CustomField> customFields) {
            this(assets, locations, customFields, null, null, null);
        }
    }

    public boolean canCreateWorkOrders(User user) {
        return user.getRole().getCreatePermissions().contains(PermissionEntity.WORK_ORDERS);
    }

    private List<CustomField> workOrderFields(User user) {
        return em.createQuery("""
                select f from CustomField f where f.companySettings.id = :settings and f.entityType = :type
                order by f.order, f.id
                """, CustomField.class)
                .setParameter("settings", user.getCompany().getCompanySettings().getId())
                .setParameter("type", CustomFieldEntityType.WORK_ORDER)
                .getResultList();
    }

    public CreationOptions workOrderCreationOptions(User user) {
        if (!canCreateWorkOrders(user)) return new CreationOptions(List.of(), List.of(), List.of());
        long company = user.getCompany().getId();
        // Keep this selection bounded. The connected selectors continue to show the full catalog.
        var assets = user.getRole().getViewPermissions().contains(PermissionEntity.ASSETS) ?
                em.createQuery("""
                        select a.id, a.name, a.customId, parent.id, location.id from Asset a
                        left join a.primaryUser primaryUser left join a.parentAsset parent left join a.location location
                        where a.company.id = :company and (""" + ASSET_VISIBILITY + ") order by a.id desc", Object[].class)
                        .setParameter("company", company).setParameter("user", user.getId())
                        .setParameter("viewOthers", user.getRole().getViewOtherPermissions().contains(PermissionEntity.ASSETS))
                        .setMaxResults(250).getResultList() : List.<Object[]>of();
        var visible = assets.stream().map(row -> (Long) row[0]).collect(java.util.stream.Collectors.toSet());
        var visibleLocations = user.getRole().getViewPermissions().contains(PermissionEntity.LOCATIONS) ?
                em.createQuery("""
                        select l.id, l.name, l.customId from Location l where l.company.id = :company
                        and (:viewOthers = true or l.createdBy = :user
                            or exists (select 1 from Location direct join direct.workers u where direct.id = l.id and u.id = :user)
                            or exists (select 1 from Location byTeam join byTeam.teams team join team.users u where byTeam.id = l.id and u.id = :user))
                        order by l.id desc
                        """, Object[].class)
                        .setParameter("company", company).setParameter("user", user.getId())
                        .setParameter("viewOthers", user.getRole().getViewOtherPermissions().contains(PermissionEntity.LOCATIONS))
                        .setMaxResults(250).getResultList().stream()
                        .map(row -> new CreationLocation((Long) row[0], (String) row[1], (String) row[2])).toList() : List.<CreationLocation>of();
        var locationIds = visibleLocations.stream().map(CreationLocation::id).collect(java.util.stream.Collectors.toSet());
        return new CreationOptions(assets.stream()
                .map(row -> new CreationAsset((Long) row[0], (String) row[1], (String) row[2],
                        visible.contains(row[3]) ? (Long) row[3] : null,
                        locationIds.contains(row[4]) ? (Long) row[4] : null)).toList(),
                visibleLocations,
                workOrderFields(user));
    }

    public WorkOrderPostDTO validateWorkOrderCreation(MobileOfflineWorkOrderCreation input, User user) {
        if (!canCreateWorkOrders(user)) throw creationError("ACCESS_REVOKED");
        if (!validRequiredShortText(input.title())
                || (input.description() != null && input.description().length() > 10000)
                || (input.estimatedDuration() != null && (!Double.isFinite(input.estimatedDuration()) || input.estimatedDuration() < 0)))
            throw creationError("INVALID_OFFLINE_REQUEST");
        String description = Sanitizer.cleanText(input.description());
        if (description != null && description.length() > 10000)
            throw creationError("INVALID_OFFLINE_REQUEST");
        if (input.tasks() != null) {
            if (input.tasks().size() > MobileOfflineLimits.PILOT.tasks())
                throw creationError("OPERATION_LIMIT_EXCEEDED");
            for (var task : input.tasks()) {
                if (task == null || !validRequiredShortText(task.label()) || task.taskType() == null || task.taskType() == TaskType.METER)
                    throw creationError("INVALID_OFFLINE_REQUEST");
                if (task.taskType() == TaskType.MULTIPLE) {
                    if (task.options() == null || task.options().size() < 2 ||
                            task.options().stream().anyMatch(option -> !validRequiredShortText(option)))
                        throw creationError("INVALID_OFFLINE_REQUEST");
                } else if (task.options() != null && !task.options().isEmpty()) {
                    throw creationError("INVALID_OFFLINE_REQUEST");
                }
            }
            long options = input.tasks().stream().mapToLong(task -> task.options() == null ? 0 : task.options().size()).sum();
            if (1 + 2L * input.tasks().size() + options > MobileOfflineLimits.PILOT.snapshotItems())
                throw creationError("OPERATION_LIMIT_EXCEEDED");
        }
        long company = user.getCompany().getId();
        var dto = new WorkOrderPostDTO();
        dto.setTitle(input.title());
        dto.setDescription(input.description());
        dto.setPriority(input.priority() == null ? Priority.NONE : input.priority());
        try {
            dto.setDueDate(input.dueDate() == null ? null : Date.from(input.dueDate()));
            dto.setEstimatedStartDate(input.estimatedStartDate() == null ? null : Date.from(input.estimatedStartDate()));
        } catch (IllegalArgumentException failure) {
            throw creationError("INVALID_OFFLINE_REQUEST");
        }
        dto.setEstimatedDuration(input.estimatedDuration() == null ? 1 : input.estimatedDuration());
        dto.setRequiredSignature(input.requiredSignature());
        if (input.assetId() != null) {
            if (!visibleAssetIds(Set.of(input.assetId()), user).contains(input.assetId()))
                throw creationError("TARGET_UNAVAILABLE");
            dto.setAsset(em.find(Asset.class, input.assetId()));
            if (dto.getAsset() == null) throw creationError("TARGET_UNAVAILABLE");
        }
        if (input.locationId() != null) {
            var location = em.find(Location.class, input.locationId());
            if (location == null || !Objects.equals(location.getCompany().getId(), company) || !location.canBeViewedBy(user))
                throw creationError("TARGET_UNAVAILABLE");
            dto.setLocation(location);
        }
        if (dto.getAsset() != null && dto.getLocation() != null &&
                (dto.getAsset().getLocation() == null || !Objects.equals(dto.getAsset().getLocation().getId(), dto.getLocation().getId())))
            throw creationError("TARGET_UNAVAILABLE");
        if (input.completion() != null) applyCreationCompletion(dto, input.completion(), user);
        var settings = user.getCompany().getCompanySettings();
        for (var rule : settings.getWorkOrderConfiguration().getWorkOrderFieldConfigurations()) {
            if (rule.getFieldType() != FieldType.REQUIRED) continue;
            boolean provided = switch (rule.getFieldName()) {
                case "description" -> description != null && !description.isBlank();
                case "priority" -> input.priority() != null;
                case "asset" -> dto.getAsset() != null;
                case "location" -> dto.getLocation() != null;
                case "dueDate" -> dto.getDueDate() != null;
                case "images" -> dto.getImage() != null;
                case "files" -> !dto.getFiles().isEmpty();
                case "team" -> dto.getTeam() != null;
                case "primaryUser" -> dto.getPrimaryUser() != null;
                case "assignedTo" -> !dto.getAssignedTo().isEmpty();
                case "category" -> dto.getCategory() != null;
                default -> true; // Conditions for closing are evaluated when the work order closes.
            };
            if (!provided) throw creationError("REQUIRED_WORK_ORDER_FIELDS");
        }
        var fields = workOrderFields(user);
        var customFields = input.customFields() == null ? List.<CustomFieldValuePostDTO>of() : input.customFields();
        Set<Long> provided = new HashSet<>();
        for (var value : customFields) {
            if (value == null || value.getId() == null || value.getValue() == null || Sanitizer.cleanText(value.getValue()).isBlank()
                    || !provided.add(value.getId()))
                throw creationError("INVALID_OFFLINE_REQUEST");
            var field = fields.stream().filter(f -> f.getId().equals(value.getId())).findFirst()
                    .orElseThrow(() -> creationError("REQUIRED_WORK_ORDER_FIELDS"));
            if (field.getFieldType() == CustomFieldType.SINGLE_CHOICE
                    && !field.getOptions().contains(value.getValue()))
                throw creationError("REQUIRED_WORK_ORDER_FIELDS");
        }
        if (fields.stream().anyMatch(field -> field.isRequired() && !provided.contains(field.getId())))
            throw creationError("REQUIRED_WORK_ORDER_FIELDS");
        dto.setCustomFields(customFields);
        return dto;
    }

    private void applyCreationCompletion(WorkOrderPostDTO dto, MobileOfflineWorkOrderCreation.Completion input, User user) {
        long company = user.getCompany().getId();
        var assignedIds = creationReferenceIds(input.assignedTo());
        var fileIds = creationReferenceIds(input.files());
        if (assignedIds.size() + fileIds.size() > MobileOfflineLimits.PILOT.snapshotItems())
            throw creationError("OPERATION_LIMIT_EXCEEDED");
        var workerIds = new HashSet<>(assignedIds);
        if (input.primaryUser() != null) workerIds.add(creationReferenceId(input.primaryUser()));
        if (!workerIds.isEmpty()) {
            var workers = em.createQuery("""
                    select u from User u where u.id in :ids and u.company.id = :company
                    and u.enabled = true and u.enabledInSubscription = true and u.role.code not in :excluded
                    """, User.class)
                    .setParameter("ids", workerIds).setParameter("company", company)
                    .setParameter("excluded", List.of(RoleCode.REQUESTER, RoleCode.VIEW_ONLY))
                    .getResultList();
            if (workers.size() != workerIds.size()) throw creationError("TARGET_UNAVAILABLE");
            dto.setAssignedTo(workers.stream().filter(worker -> assignedIds.contains(worker.getId())).toList());
            if (input.primaryUser() != null)
                dto.setPrimaryUser(workers.stream().filter(worker -> Objects.equals(worker.getId(), input.primaryUser().id()))
                        .findFirst().orElseThrow());
        }
        if (input.team() != null)
            dto.setTeam(em.createQuery("select t from Team t where t.id = :id and t.company.id = :company", Team.class)
                    .setParameter("id", creationReferenceId(input.team())).setParameter("company", company)
                    .getResultList().stream().findFirst().orElseThrow(() -> creationError("TARGET_UNAVAILABLE")));
        if (input.category() != null)
            dto.setCategory(em.createQuery("""
                    select c from WorkOrderCategory c where c.id = :id and c.companySettings.id = :settings
                    """, WorkOrderCategory.class).setParameter("id", creationReferenceId(input.category()))
                    .setParameter("settings", user.getCompany().getCompanySettings().getId())
                    .getResultList().stream().findFirst().orElseThrow(() -> creationError("TARGET_UNAVAILABLE")));
        if (input.image() != null) {
            var image = workOrders.checkedAttachmentForWrite(creationReferenceId(input.image()), user);
            if (image.getType() != FileType.IMAGE) throw creationError("INVALID_FILE_TARGET");
            dto.setImage(image);
        }
        dto.setFiles(fileIds.stream().map(id -> workOrders.checkedAttachmentForWrite(id, user)).toList());
    }

    private Set<Long> creationReferenceIds(List<MobileOfflineWorkOrderCreation.Reference> references) {
        if (references == null || references.isEmpty()) return Set.of();
        var ids = new LinkedHashSet<Long>();
        for (var reference : references) ids.add(creationReferenceId(reference));
        return ids;
    }

    private long creationReferenceId(MobileOfflineWorkOrderCreation.Reference reference) {
        if (reference == null || reference.id() <= 0) throw creationError("INVALID_OFFLINE_REQUEST");
        return reference.id();
    }

    private boolean validRequiredShortText(String value) {
        if (value == null || value.length() > 255) return false;
        String cleaned = Sanitizer.cleanText(value);
        return !cleaned.isBlank() && cleaned.length() <= 255;
    }

    private CustomException creationError(String code) {
        return new CustomException(code, HttpStatus.BAD_REQUEST);
    }

    /** Work-order rules evaluated without loading unbounded team memberships. */
    public boolean canView(long id, User user) {
        Object[] owner = owner(id, user);
        if (owner == null) return false;
        if (Objects.equals(owner[1], user.getId())) return true; // Requester of the parent request.
        return user.getRole().getViewPermissions().contains(PermissionEntity.WORK_ORDERS)
                && (user.getRole().getViewOtherPermissions().contains(PermissionEntity.WORK_ORDERS)
                || Objects.equals(owner[0], user.getId()) || assigned(id, user.getId()));
    }

    public boolean canEdit(long id, User user) {
        Object[] owner = owner(id, user);
        return owner != null && (user.getRole().getEditOtherPermissions().contains(PermissionEntity.WORK_ORDERS)
                || Objects.equals(owner[0], user.getId()) || assigned(id, user.getId()));
    }

    public boolean existsInCompany(long id, User user) { return owner(id, user) != null; }

    public Set<Long> visibleAssetIds(Set<Long> ids, User user) {
        if (ids.isEmpty() || !user.getRole().getViewPermissions().contains(PermissionEntity.ASSETS))
            return Set.of();
        return Set.copyOf(em.createQuery("""
                select a.id from Asset a left join a.primaryUser primaryUser
                where a.id in :ids and a.company.id = :company
                and (""" + ASSET_VISIBILITY + ")", Long.class)
                .setParameter("ids", ids).setParameter("company", user.getCompany().getId())
                .setParameter("user", user.getId())
                .setParameter("viewOthers", user.getRole().getViewOtherPermissions().contains(PermissionEntity.ASSETS))
                .getResultList());
    }

    private Object[] owner(long id, User user) {
        List<Object[]> rows = em.createQuery("""
                select w.createdBy, r.createdBy from WorkOrder w left join w.parentRequest r
                where w.id = :id and w.company.id = :company
                """, Object[].class).setParameter("id", id).setParameter("company", user.getCompany().getId())
                .setMaxResults(1).getResultList();
        return rows.isEmpty() ? null : rows.get(0);
    }

    private boolean assigned(long id, long userId) {
        return count("select count(w) from WorkOrder w where w.id = :id and w.primaryUser.id = :user", id, userId) > 0
                || count("select count(w) from WorkOrder w join w.assignedTo u where w.id = :id and u.id = :user", id, userId) > 0
                || count("select count(w) from WorkOrder w join w.team.users u where w.id = :id and u.id = :user", id, userId) > 0;
    }

    private long count(String query, long id, long user) {
        return em.createQuery(query, Long.class).setParameter("id", id).setParameter("user", user).getSingleResult();
    }
}
