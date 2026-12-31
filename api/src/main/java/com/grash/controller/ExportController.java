package com.grash.controller;

import com.grash.advancedsearch.SearchCriteria;
import com.grash.dto.SuccessResponse;
import com.grash.exception.CustomException;
import com.grash.model.User;
import com.grash.model.enums.PermissionEntity;
import com.grash.service.*;
import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import jakarta.servlet.http.HttpServletRequest;

@RestController
@RequestMapping("/export")
@Tag(name = "Export", description = "Operations for exporting data")
@RequiredArgsConstructor
@Slf4j
public class ExportController {
    private final UserService userService;
    private final AsyncExportService asyncExportService;
    private final WorkOrderService workOrderService;
    private final LocationFilterService locationFilterService;

    @GetMapping("/work-orders")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportWorkOrders(HttpServletRequest req, @Parameter(description = "Unique " +
            "identifier for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.WORK_ORDERS)) {
            asyncExportService.exportWorkOrders(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @PostMapping("/work-orders/filtered")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportFilteredWorkOrders(HttpServletRequest req,
                                                                    @Parameter(description = "Unique identifier " +
                                                                            "for tracking the export job") @RequestParam String uuid,
                                                                    @Parameter(description = "Same search criteria " +
                                                                            "as the work orders list (filters, " +
                                                                            "search and sorting)") @RequestBody SearchCriteria searchCriteria) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.WORK_ORDERS)) {
            // Scope the criteria exactly like the list does (company, super account children...)
            SearchCriteria scopedCriteria = workOrderService.getSearchCriteria(user, searchCriteria);
            // the list expands the location filter to sub-locations in WorkOrderService.findBySearchCriteria*
            locationFilterService.expandLocationFilters(scopedCriteria);
            asyncExportService.exportFilteredWorkOrders(user, uuid, scopedCriteria);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/assets")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportAssets(HttpServletRequest req, @Parameter(description = "Unique " +
            "identifier for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.ASSETS)) {
            asyncExportService.exportAssets(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/locations")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportLocations(HttpServletRequest req, @Parameter(description = "Unique " +
            "identifier for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.LOCATIONS)) {
            asyncExportService.exportLocations(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/parts")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportParts(HttpServletRequest req, @Parameter(description = "Unique " +
            "identifier for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.PARTS_AND_MULTIPARTS)) {
            asyncExportService.exportParts(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/part-transactions")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportPartTransactions(HttpServletRequest req,
                                                                   @Parameter(description = "Unique identifier " +
                                                                           "for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.PARTS_AND_MULTIPARTS)) {
            asyncExportService.exportPartTransactions(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/meters")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportMeters(HttpServletRequest req, @Parameter(description = "Unique " +
            "identifier for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.METERS)) {
            asyncExportService.exportMeters(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/preventive-maintenances")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportPreventiveMaintenances(HttpServletRequest req,
                                                                        @Parameter(description = "Unique identifier " +
                                                                                "for tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);

        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.PREVENTIVE_MAINTENANCES)) {
            asyncExportService.exportPreventiveMaintenances(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }

    @GetMapping("/costs-times")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> exportCostsAndTimes(HttpServletRequest req,
                                                               @Parameter(description = "Unique identifier for " +
                                                                       "tracking the export job") @RequestParam String uuid) {
        User user = userService.whoami(req);
        if (user.getRole().getViewOtherPermissions().contains(PermissionEntity.WORK_ORDERS)) {
            asyncExportService.exportCostsAndTimes(user, uuid);
            return ResponseEntity.ok()
                    .body(new SuccessResponse(true, uuid));
        } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
    }
}

