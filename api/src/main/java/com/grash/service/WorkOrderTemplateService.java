package com.grash.service;

import com.grash.dto.workOrder.WorkOrderTemplateDTO;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.*;
import com.grash.exception.CustomException;
import com.grash.model.GeneralPreferences;
import com.grash.model.Part;
import com.grash.model.User;
import com.grash.model.WorkOrderTemplate;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.RoleCode;
import com.grash.model.enums.TaskType;
import com.grash.repository.WorkOrderTemplateRepository;
import com.grash.utils.Sanitizer;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Function;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class WorkOrderTemplateService {
    private final WorkOrderTemplateRepository templates;
    private final EntityManager entityManager;

    @Transactional(readOnly = true)
    public TemplateList list(User user) {
        if (!canManage(user) && !user.getRole().getCreatePermissions().contains(PermissionEntity.WORK_ORDERS)) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }
        return readTemplates(user);
    }

    @Transactional
    public TemplateList save(User user, Long templateId, WorkOrderTemplateDTO definition) {
        lockPreferences(user);
        Long companyId = user.getCompany().getId();
        WorkOrderTemplate template = templateId == null ? new WorkOrderTemplate() : find(companyId, templateId);
        template.setCompanyId(companyId);
        validateParts(companyId, definition.parts(), false);
        template.setDefinition(new WorkOrderTemplateDTO(
                cleanRequired(definition.name()), cleanRequired(definition.title()),
                Sanitizer.cleanText(definition.description()), definition.priority(),
                normalizeTasks(definition.tasks()), definition.parts()));
        templates.save(template);
        return readTemplates(user);
    }

    @Transactional
    public TemplateList delete(User user, Long templateId) {
        GeneralPreferences preferences = lockPreferences(user);
        Long companyId = user.getCompany().getId();
        WorkOrderTemplate template = find(companyId, templateId);
        if (preferences.isWorkOrderTemplateRequired() && templates.countByCompanyId(companyId) <= 1) {
            throw new CustomException("Turn off the template requirement before deleting the last template",
                    HttpStatus.CONFLICT);
        }
        templates.delete(template);
        return readTemplates(user);
    }

    @Transactional
    public TemplateList setRequired(User user, boolean required) {
        GeneralPreferences preferences = lockPreferences(user);
        if (required && templates.countByCompanyId(user.getCompany().getId()) == 0) {
            throw new CustomException("Create a template before requiring templates", HttpStatus.CONFLICT);
        }
        templates.updateRequirement(preferences.getId(), required);
        entityManager.refresh(preferences);
        return readTemplates(user);
    }

    public void validateSelection(User user, Long templateId) {
        if (templateId != null) {
            if (!templates.existsByIdAndCompanyId(templateId, user.getCompany().getId())) {
                throw new CustomException("Work order template not found", HttpStatus.NOT_FOUND);
            }
        } else if (templates.isRequired(preferences(user).getId())) {
            throw new CustomException("Select a work order template", HttpStatus.BAD_REQUEST);
        }
    }

    private TemplateList readTemplates(User user) {
        Long companyId = user.getCompany().getId();
        List<WorkOrderTemplate> companyTemplates = templates.findAllByCompanyIdOrderByIdAsc(companyId);
        Set<Long> partIds = companyTemplates.stream()
                .flatMap(template -> template.getDefinition().parts().stream())
                .map(PlannedPart::partId).collect(Collectors.toSet());
        Map<Long, Part> parts = loadParts(companyId, partIds, false);
        List<TemplateView> views = companyTemplates.stream().map(template -> {
            WorkOrderTemplateDTO definition = template.getDefinition();
            List<PartView> partViews = definition.parts().stream()
                    .filter(plannedPart -> parts.containsKey(plannedPart.partId()))
                    .map(plannedPart -> new PartView(plannedPart.partId(),
                            parts.get(plannedPart.partId()).getName(), plannedPart.quantity())).toList();
            return new TemplateView(template.getId(), definition.name(), definition.title(), definition.description(),
                    definition.priority(), definition.tasks(), partViews);
        }).toList();
        return new TemplateList(templates.isRequired(preferences(user).getId()), views);
    }

    public Map<Long, Part> validateParts(Long companyId, List<PlannedPart> plannedParts, boolean lock) {
        Set<Long> partIds = plannedParts.stream().map(PlannedPart::partId).collect(Collectors.toSet());
        if (partIds.size() != plannedParts.size() || plannedParts.stream()
                .anyMatch(plannedPart -> !Double.isFinite(plannedPart.quantity()) || plannedPart.quantity() <= 0)) {
            throw new CustomException("Provide a positive quantity for each distinct part", HttpStatus.BAD_REQUEST);
        }
        Map<Long, Part> parts = loadParts(companyId, partIds, lock);
        if (parts.size() != partIds.size()) {
            throw new CustomException("Part not found", HttpStatus.NOT_FOUND);
        }
        return parts;
    }

    private Map<Long, Part> loadParts(Long companyId, Set<Long> partIds, boolean lock) {
        if (partIds.isEmpty()) return Map.of();
        var query = entityManager.createQuery(
                        "select part from Part part where part.company.id = :companyId and part.id in :partIds order by part.id",
                        Part.class)
                .setParameter("companyId", companyId).setParameter("partIds", partIds);
        if (lock) query.setLockMode(LockModeType.PESSIMISTIC_WRITE);
        return query.getResultList().stream().collect(Collectors.toMap(Part::getId, Function.identity()));
    }

    public List<TemplateTask> normalizeTasks(List<TemplateTask> tasks) {
        return tasks.stream().map(this::normalizeTask).toList();
    }

    TemplateTask normalizeTask(TemplateTask task) {
        List<String> options = task.options().stream().map(WorkOrderTemplateService::cleanRequired).toList();
        if (task.taskType() == TaskType.METER
                || (task.taskType() == TaskType.MULTIPLE && (options.size() < 2
                    || options.stream().distinct().count() != options.size()))
                || (task.taskType() != TaskType.MULTIPLE && !options.isEmpty())) {
            throw new CustomException("Invalid template task type or options", HttpStatus.BAD_REQUEST);
        }
        return new TemplateTask(cleanRequired(task.label()), task.taskType(), options);
    }

    private static String cleanRequired(String text) {
        String cleaned = Sanitizer.cleanText(text);
        if (cleaned == null || cleaned.isBlank()) {
            throw new CustomException("A template field is empty", HttpStatus.BAD_REQUEST);
        }
        return cleaned;
    }

    private WorkOrderTemplate find(Long companyId, Long templateId) {
        return templates.findByIdAndCompanyId(templateId, companyId)
                .orElseThrow(() -> new CustomException("Work order template not found", HttpStatus.NOT_FOUND));
    }

    private GeneralPreferences lockPreferences(User user) {
        if (!canManage(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        GeneralPreferences preferences = entityManager.getReference(GeneralPreferences.class, preferences(user).getId());
        entityManager.refresh(preferences, LockModeType.PESSIMISTIC_WRITE);
        return preferences;
    }

    private static boolean canManage(User user) {
        return user.getRole().getCode() == RoleCode.ADMIN;
    }

    private static GeneralPreferences preferences(User user) {
        return user.getCompany().getCompanySettings().getGeneralPreferences();
    }
}
