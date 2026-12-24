package com.grash.service;

import com.grash.exception.CustomException;
import com.grash.model.PurchaseOrder;
import com.grash.model.User;
import com.grash.model.WorkOrder;
import com.grash.model.enums.ApprovalStatus;
import com.grash.model.enums.PlanFeatures;
import com.grash.repository.PurchaseOrderRepository;
import com.grash.repository.WorkOrderRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
@RequiredArgsConstructor
public class PurchaseOrderWorkOrderService {
    private final PurchaseOrderRepository purchaseOrderRepository;
    private final WorkOrderRepository workOrderRepository;

    public record LinkedWorkOrder(Long id, String title, boolean canUnlink) {}
    public record LinkedPurchaseOrder(Long id, String name, boolean canUnlink) {}

    @Transactional(readOnly = true)
    public List<LinkedWorkOrder> workOrders(Long poId, User user) {
        requireFeature(user);
        PurchaseOrder po = purchaseOrder(poId, user);
        List<Long> ids = purchaseOrderRepository.findLinkedWorkOrderIds(poId);
        if (ids.isEmpty()) return List.of();
        return workOrderRepository.findLinkedCandidates(ids, user.getCompany().getId()).stream()
                .filter(wo -> wo.canBeViewedBy(user))
                .map(wo -> new LinkedWorkOrder(wo.getId(), wo.getTitle(), canChange(po, wo, user))).toList();
    }

    @Transactional(readOnly = true)
    public List<LinkedPurchaseOrder> purchaseOrders(Long woId, User user) {
        requireFeature(user);
        WorkOrder wo = workOrder(woId, user);
        List<Long> ids = purchaseOrderRepository.findLinkedPurchaseOrderIds(woId);
        if (ids.isEmpty()) return List.of();
        return purchaseOrderRepository.findLinkedCandidates(ids, user.getCompany().getId()).stream()
                .filter(po -> po.canBeViewedBy(user))
                .map(po -> new LinkedPurchaseOrder(po.getId(), po.getName(), canChange(po, wo, user))).toList();
    }

    @Transactional
    public void link(Long poId, Long woId, User user) {
        requireChange(poId, woId, user);
        purchaseOrderRepository.insertWorkOrderLink(poId, woId);
    }

    @Transactional
    public void unlink(Long poId, Long woId, User user) {
        requireChange(poId, woId, user);
        purchaseOrderRepository.deleteWorkOrderLink(poId, woId);
    }

    private void requireChange(Long poId, Long woId, User user) {
        requireFeature(user);
        if (purchaseOrderRepository.lockForLinkChange(poId, user.getCompany().getId()).isEmpty()) {
            throw new CustomException("Purchase order not found", HttpStatus.NOT_FOUND);
        }
        PurchaseOrder po = purchaseOrder(poId, user);
        if (workOrderRepository.lockForPurchaseOrderLink(woId, user.getCompany().getId()).isEmpty()) {
            throw new CustomException("Work order not found", HttpStatus.NOT_FOUND);
        }
        WorkOrder wo = workOrder(woId, user);
        if (!po.canBeEditedBy(user) || !wo.canBeEditedBy(user)) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }
        if (po.getStatus() != ApprovalStatus.PENDING) {
            throw new CustomException("Only pending purchase orders can change links", HttpStatus.CONFLICT);
        }
    }

    private boolean canChange(PurchaseOrder po, WorkOrder wo, User user) {
        return po.getStatus() == ApprovalStatus.PENDING && po.canBeEditedBy(user) && wo.canBeEditedBy(user);
    }

    private PurchaseOrder purchaseOrder(Long id, User user) {
        PurchaseOrder po = purchaseOrderRepository.findByIdAndCompany_Id(id, user.getCompany().getId())
                .orElseThrow(() -> new CustomException("Purchase order not found", HttpStatus.NOT_FOUND));
        if (!po.canBeViewedBy(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        return po;
    }

    private WorkOrder workOrder(Long id, User user) {
        WorkOrder wo = workOrderRepository.findByIdAndCompany_Id(id, user.getCompany().getId())
                .orElseThrow(() -> new CustomException("Work order not found", HttpStatus.NOT_FOUND));
        if (!wo.canBeViewedBy(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        return wo;
    }

    private void requireFeature(User user) {
        if (!user.getCompany().getSubscription().getSubscriptionPlan().getFeatures().contains(PlanFeatures.PURCHASE_ORDER)) {
            throw new CustomException("Purchase orders are unavailable", HttpStatus.FORBIDDEN);
        }
    }
}
