package com.grash.service;

import com.grash.dto.SuccessResponse;
import com.grash.dto.imports.*;
import com.grash.exception.CustomException;
import com.grash.exception.ImportValidationException;
import com.grash.model.User;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.PlanFeatures;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.messaging.simp.SimpMessageSendingOperations;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Service;

import java.util.List;

@Service
@RequiredArgsConstructor
@Slf4j
public class AsyncImportService {

    private final ImportService importService;
    private final CompanyService companyService;
    private final IntercomService intercomService;
    private final SimpMessageSendingOperations messagingTemplate;

    private void sendFailure(User user, String uuid, Exception error) {
        ImportFailure failure = error instanceof ImportValidationException invalid
                ? new ImportFailure("invalid_data", invalid.getIssues())
                : new ImportFailure("failed");
        messagingTemplate.convertAndSendToUser(user.getEmail(), "/imports/" + uuid, failure);
    }

    private void sendForbidden(User user, String uuid) {
        messagingTemplate.convertAndSendToUser(user.getEmail(), "/imports/" + uuid, new ImportFailure("forbidden"));
    }

    private void sendResult(User user, String uuid, ImportResponse response) {
        try {
            messagingTemplate.convertAndSendToUser(user.getEmail(), "/imports/" + uuid, response);
        } catch (Exception e) {
            log.error("Import committed, but the result could not be sent, uuid: {}", uuid, e);
        }
    }

    private void checkImportPermission(User user, PermissionEntity permission) {
        if (!user.getRole().getCreatePermissions().contains(permission)
                || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
            throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
        }
    }

    public SuccessResponse importWorkOrders(User user, List<WorkOrderImportDTO> toImport, String uuid) {
        checkImportPermission(user, PermissionEntity.WORK_ORDERS);
        importWorkOrdersAsync(user, toImport, uuid);
        return new SuccessResponse(true, uuid);
    }

    public SuccessResponse importAssets(User user, List<AssetImportDTO> toImport, String uuid) {
        checkImportPermission(user, PermissionEntity.ASSETS);
        importAssetsAsync(user, toImport, uuid);
        return new SuccessResponse(true, uuid);
    }

    public SuccessResponse importLocations(User user, List<LocationImportDTO> toImport, String uuid) {
        checkImportPermission(user, PermissionEntity.LOCATIONS);
        importLocationsAsync(user, toImport, uuid);
        return new SuccessResponse(true, uuid);
    }

    public SuccessResponse importMeters(User user, List<MeterImportDTO> toImport, String uuid) {
        checkImportPermission(user, PermissionEntity.METERS);
        importMetersAsync(user, toImport, uuid);
        return new SuccessResponse(true, uuid);
    }

    public SuccessResponse importParts(User user, List<PartImportDTO> toImport, String uuid) {
        checkImportPermission(user, PermissionEntity.PARTS_AND_MULTIPARTS);
        importPartsAsync(user, toImport, uuid);
        return new SuccessResponse(true, uuid);
    }

    public SuccessResponse importPreventiveMaintenances(User user, List<PreventiveMaintenanceImportDTO> toImport, String uuid) {
        checkImportPermission(user, PermissionEntity.PREVENTIVE_MAINTENANCES);
        importPreventiveMaintenancesAsync(user, toImport, uuid);
        return new SuccessResponse(true, uuid);
    }

    @Async
    public void importWorkOrdersAsync(User user, List<WorkOrderImportDTO> toImport, String uuid) {
        try {
            if (!user.getRole().getCreatePermissions().contains(PermissionEntity.WORK_ORDERS)
                    || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
                sendForbidden(user, uuid);
                return;
            }

            ImportResponse response = importService.importWorkOrders(toImport, user.getCompany());
            sendResult(user, uuid, response);
            log.info("Import completed for work-orders, uuid: {}, created: {}, updated: {}", uuid,
                    response.getCreated(), response.getUpdated());
        } catch (Exception e) {
            log.error("Import failed for work-orders, uuid: {}", uuid, e);
            sendFailure(user, uuid, e);
        }
    }

    @Async
    public void importAssetsAsync(User user, List<AssetImportDTO> toImport, String uuid) {
        try {
            if (!user.getRole().getCreatePermissions().contains(PermissionEntity.ASSETS)
                    || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
                sendForbidden(user, uuid);
                return;
            }

            ImportResponse response = importService.importAssets(toImport, user.getCompany());
            sendResult(user, uuid, response);

            // Fire Intercom event for first asset import
            try {
                if (!user.getCompany().isImportedAssets() && response.getCreated() > 0) {
                    user.getCompany().setImportedAssets(true);
                    companyService.update(user.getCompany());
                    intercomService.createCompanyActivationEvent(
                            "first-assets-imported", user.getCompany().getId(), user.getEmail(),
                            java.util.Map.of("imported_count", response.getCreated()));
                }
            } catch (Exception e) {
                log.warn("Could not record first asset import, uuid: {}", uuid, e);
            }

            log.info("Import completed for assets, uuid: {}, created: {}, updated: {}", uuid, response.getCreated(),
                    response.getUpdated());
        } catch (Exception e) {
            log.error("Import failed for assets, uuid: {}", uuid, e);
            sendFailure(user, uuid, e);
        }
    }

    @Async
    public void importLocationsAsync(User user, List<LocationImportDTO> toImport, String uuid) {
        try {
            if (!user.getRole().getCreatePermissions().contains(PermissionEntity.LOCATIONS)
                    || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
                sendForbidden(user, uuid);
                return;
            }

            ImportResponse response = importService.importLocations(toImport, user.getCompany());
            sendResult(user, uuid, response);
            log.info("Import completed for locations, uuid: {}, created: {}, updated: {}", uuid,
                    response.getCreated(), response.getUpdated());
        } catch (Exception e) {
            log.error("Import failed for locations, uuid: {}", uuid, e);
            sendFailure(user, uuid, e);
        }
    }

    @Async
    public void importMetersAsync(User user, List<MeterImportDTO> toImport, String uuid) {
        try {
            if (!user.getRole().getCreatePermissions().contains(PermissionEntity.METERS)
                    || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
                sendForbidden(user, uuid);
                return;
            }

            ImportResponse response = importService.importMeters(toImport, user.getCompany());
            sendResult(user, uuid, response);
            log.info("Import completed for meters, uuid: {}, created: {}, updated: {}", uuid, response.getCreated(),
                    response.getUpdated());
        } catch (Exception e) {
            log.error("Import failed for meters, uuid: {}", uuid, e);
            sendFailure(user, uuid, e);
        }
    }

    @Async
    public void importPartsAsync(User user, List<PartImportDTO> toImport, String uuid) {
        try {
            if (!user.getRole().getCreatePermissions().contains(PermissionEntity.PARTS_AND_MULTIPARTS)
                    || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
                sendForbidden(user, uuid);
                return;
            }

            ImportResponse response = importService.importParts(toImport, user.getCompany());
            sendResult(user, uuid, response);
            log.info("Import completed for parts, uuid: {}, created: {}, updated: {}", uuid, response.getCreated(),
                    response.getUpdated());
        } catch (Exception e) {
            log.error("Import failed for parts, uuid: {}", uuid, e);
            sendFailure(user, uuid, e);
        }
    }

    @Async
    public void importPreventiveMaintenancesAsync(User user, List<PreventiveMaintenanceImportDTO> toImport, String uuid) {
        try {
            if (!user.getRole().getCreatePermissions().contains(PermissionEntity.PREVENTIVE_MAINTENANCES)
                    || !user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.IMPORT_CSV)) {
                sendForbidden(user, uuid);
                return;
            }

            ImportResponse response = importService.importPreventiveMaintenances(toImport, user.getCompany());
            sendResult(user, uuid, response);
            log.info("Import completed for preventive-maintenances, uuid: {}, created: {}, updated: {}", uuid,
                    response.getCreated(), response.getUpdated());
        } catch (Exception e) {
            log.error("Import failed for preventive-maintenances, uuid: {}", uuid, e);
            sendFailure(user, uuid, e);
        }
    }
}
