package com.grash.controller;

import com.grash.dto.workOrder.WorkOrderTemplateDTO;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.Requirement;
import com.grash.dto.workOrder.WorkOrderTemplateDTO.TemplateList;
import com.grash.service.UserService;
import com.grash.service.WorkOrderTemplateService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/work-order-templates")
@PreAuthorize("hasRole('ROLE_CLIENT')")
@RequiredArgsConstructor
public class WorkOrderTemplateController {
    private final WorkOrderTemplateService templates;
    private final UserService users;

    @GetMapping
    public TemplateList list(HttpServletRequest request) {
        return templates.list(users.whoami(request));
    }

    @PostMapping
    public TemplateList create(@Valid @RequestBody WorkOrderTemplateDTO template, HttpServletRequest request) {
        return templates.save(users.whoami(request), null, template);
    }

    @PutMapping("/{id}")
    public TemplateList edit(@PathVariable Long id, @Valid @RequestBody WorkOrderTemplateDTO template,
                             HttpServletRequest request) {
        return templates.save(users.whoami(request), id, template);
    }

    @DeleteMapping("/{id}")
    public TemplateList delete(@PathVariable Long id, HttpServletRequest request) {
        return templates.delete(users.whoami(request), id);
    }

    @PutMapping("/requirement")
    public TemplateList setRequired(@Valid @RequestBody Requirement requirement, HttpServletRequest request) {
        return templates.setRequired(users.whoami(request), requirement.required());
    }
}
