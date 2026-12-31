package com.grash.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.grash.service.SavedWorkOrderViewService;
import com.grash.service.SavedWorkOrderViewService.View;
import com.grash.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/work-orders/saved-views")
@PreAuthorize("hasRole('ROLE_CLIENT')")
@RequiredArgsConstructor
public class SavedWorkOrderViewController {
    private final SavedWorkOrderViewService service;
    private final UserService userService;

    public record CreateRequest(String name, JsonNode configuration) {}
    public record RenameRequest(String name) {}

    @GetMapping
    public List<View> list(HttpServletRequest request) {
        return service.list(userService.whoami(request));
    }

    @PostMapping
    @ResponseStatus(HttpStatus.CREATED)
    public View create(@RequestBody CreateRequest body, HttpServletRequest request) {
        return service.create(userService.whoami(request), body.name(), body.configuration());
    }

    @PatchMapping("/{id}")
    public View rename(@PathVariable Long id, @RequestBody RenameRequest body, HttpServletRequest request) {
        return service.rename(userService.whoami(request), id, body.name());
    }

    @DeleteMapping("/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void delete(@PathVariable Long id, HttpServletRequest request) {
        service.delete(userService.whoami(request), id);
    }
}
