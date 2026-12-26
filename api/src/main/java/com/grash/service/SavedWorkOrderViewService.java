package com.grash.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.grash.exception.CustomException;
import com.grash.model.SavedWorkOrderView;
import com.grash.model.User;
import com.grash.model.enums.PermissionEntity;
import com.grash.repository.SavedWorkOrderViewRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.function.Predicate;

@Service
@RequiredArgsConstructor
public class SavedWorkOrderViewService {
    private static final int MAX_CONFIGURATION_BYTES = 16 * 1024;
    private final SavedWorkOrderViewRepository repository;

    public record View(Long id, String name, JsonNode configuration) {
        private static View from(SavedWorkOrderView view) {
            return new View(view.getId(), view.getName(), view.getConfiguration());
        }
    }

    @Transactional(readOnly = true)
    public List<View> list(User user) {
        checkPermission(user);
        return repository.findAllByUserIdAndCompanyIdOrderByNameAscIdAsc(user.getId(), user.getCompany().getId())
                .stream().map(View::from).toList();
    }

    @Transactional
    public View create(User user, String name, JsonNode configuration) {
        checkPermission(user);
        var view = new SavedWorkOrderView();
        view.setName(validateName(name));
        validateConfiguration(configuration);
        view.setConfiguration(configuration);
        view.setUserId(user.getId());
        view.setCompanyId(user.getCompany().getId());
        return View.from(repository.save(view));
    }

    @Transactional
    public View rename(User user, Long id, String name) {
        var view = findOwned(user, id);
        view.setName(validateName(name));
        return View.from(view);
    }

    @Transactional
    public void delete(User user, Long id) {
        repository.delete(findOwned(user, id));
    }

    private SavedWorkOrderView findOwned(User user, Long id) {
        checkPermission(user);
        return repository.findByIdAndUserIdAndCompanyId(id, user.getId(), user.getCompany().getId())
                .orElseThrow(() -> new CustomException("Saved view not found", HttpStatus.NOT_FOUND));
    }

    private static void checkPermission(User user) {
        if (!user.getRole().getViewPermissions().contains(PermissionEntity.WORK_ORDERS)) {
            throw new CustomException("Cannot view work orders", HttpStatus.FORBIDDEN);
        }
    }

    private static String validateName(String name) {
        if (name == null || name.isBlank() || name.strip().length() > 80 || name.indexOf(0) >= 0) {
            throw new CustomException("Enter a saved view name of 1 to 80 characters", HttpStatus.BAD_REQUEST);
        }
        return name.strip();
    }

    private static void validateConfiguration(JsonNode configuration) {
        if (configuration == null || !configuration.isObject()
                || configuration.toString().getBytes(StandardCharsets.UTF_8).length > MAX_CONFIGURATION_BYTES
                || !configuration.path("version").isIntegralNumber()
                || !configuration.path("version").canConvertToInt() || configuration.path("version").intValue() != 1
                || !isArrayOf(configuration.path("filterFields"), SavedWorkOrderViewService::isFilter)
                || !isArrayOf(configuration.path("sorting"),
                        sort -> sort.isObject() && isText(sort.path("id")) && sort.path("desc").isBoolean())
                || !isArrayOf(configuration.path("columnOrder"), SavedWorkOrderViewService::isText)
                || !configuration.path("columnSizing").isObject()
                || !allMatch(configuration.path("columnSizing"),
                        width -> width.isNumber() && Double.isFinite(width.doubleValue()) && width.doubleValue() > 0)
                || !configuration.path("columnVisibility").isObject()
                || !allMatch(configuration.path("columnVisibility"), JsonNode::isBoolean)
                || !isArrayOf(configuration.path("pinnedColumns"), SavedWorkOrderViewService::isText)
                || containsNullCharacter(configuration)) {
            throw new CustomException("Invalid saved view configuration", HttpStatus.BAD_REQUEST);
        }
    }

    private static boolean isFilter(JsonNode filter) {
        return filter.isObject() && isText(filter.path("field")) && isText(filter.path("operation"))
                && (!filter.has("values") || filter.path("values").isArray())
                && (!filter.has("alternatives")
                || isArrayOf(filter.path("alternatives"), SavedWorkOrderViewService::isFilter));
    }

    private static boolean isText(JsonNode node) {
        return node.isTextual() && !node.textValue().isBlank();
    }

    private static boolean isArrayOf(JsonNode node, Predicate<JsonNode> condition) {
        return node.isArray() && allMatch(node, condition);
    }

    private static boolean allMatch(JsonNode node, Predicate<JsonNode> condition) {
        for (JsonNode child : node) {
            if (!condition.test(child)) return false;
        }
        return true;
    }

    private static boolean containsNullCharacter(JsonNode node) {
        if (node.isTextual()) return node.textValue().indexOf(0) >= 0;
        var keys = node.fieldNames();
        while (keys.hasNext()) {
            if (keys.next().indexOf(0) >= 0) return true;
        }
        return !allMatch(node, child -> !containsNullCharacter(child));
    }
}
