package com.grash.service;

import com.grash.exception.CustomException;
import com.grash.model.PurchaseOrder;
import com.grash.model.User;
import com.grash.model.WorkOrder;
import com.grash.model.enums.ApprovalStatus;
import com.grash.model.enums.PlanFeatures;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
@RequiredArgsConstructor
public class PurchaseOrderWorkOrderService {
    private final JdbcTemplate jdbc;
    private final EntityManager entities;

    public record LinkedWorkOrder(Long id, String title, boolean canUnlink) {}
    public record LinkedPurchaseOrder(Long id, String name, boolean canUnlink) {}

    @Transactional(readOnly = true)
    public List<LinkedWorkOrder> workOrders(Long poId, User user) {
        requireFeature(user);
        PurchaseOrder po = purchaseOrder(poId, user);
        return entities.createQuery("""
                select wo from WorkOrder wo where wo.company.id = :company
                and wo.id in :ids order by wo.id
                """, WorkOrder.class)
                .setParameter("company", user.getCompany().getId())
                .setParameter("ids", jdbc.queryForList("""
                        select work_order_id from purchase_order_work_order where purchase_order_id = ?
                        """, Long.class, poId))
                .getResultList().stream().filter(wo -> wo.canBeViewedBy(user))
                .map(wo -> new LinkedWorkOrder(wo.getId(), wo.getTitle(), canChange(po, wo, user))).toList();
    }

    @Transactional(readOnly = true)
    public List<LinkedPurchaseOrder> purchaseOrders(Long woId, User user) {
        requireFeature(user);
        WorkOrder wo = workOrder(woId, user);
        return entities.createQuery("""
                select po from PurchaseOrder po where po.company.id = :company
                and po.id in :ids order by po.id
                """, PurchaseOrder.class)
                .setParameter("company", user.getCompany().getId())
                .setParameter("ids", jdbc.queryForList("""
                        select purchase_order_id from purchase_order_work_order where work_order_id = ?
                        """, Long.class, woId))
                .getResultList().stream().filter(po -> po.canBeViewedBy(user))
                .map(po -> new LinkedPurchaseOrder(po.getId(), po.getName(), canChange(po, wo, user))).toList();
    }

    @Transactional
    public void link(Long poId, Long woId, User user) {
        requireChange(poId, woId, user);
        jdbc.update("""
                insert into purchase_order_work_order (purchase_order_id, work_order_id)
                values (?, ?) on conflict (purchase_order_id, work_order_id) do nothing
                """, poId, woId);
    }

    @Transactional
    public void unlink(Long poId, Long woId, User user) {
        requireChange(poId, woId, user);
        jdbc.update("""
                delete from purchase_order_work_order where purchase_order_id = ? and work_order_id = ?
                """, poId, woId);
    }

    private void requireChange(Long poId, Long woId, User user) {
        requireFeature(user);
        if (jdbc.queryForList("""
                select id from purchase_order where id = ? and company_id = ? for update
                """, Long.class, poId, user.getCompany().getId()).isEmpty()) {
            throw new CustomException("Purchase order not found", HttpStatus.NOT_FOUND);
        }
        PurchaseOrder po = purchaseOrder(poId, user);
        if (jdbc.queryForList("""
                select id from work_order where id = ? and company_id = ? for key share
                """, Long.class, woId, user.getCompany().getId()).isEmpty()) {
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
        PurchaseOrder po = entities.createQuery("""
                select po from PurchaseOrder po where po.id = :id and po.company.id = :company
                """, PurchaseOrder.class).setParameter("id", id)
                .setParameter("company", user.getCompany().getId()).getResultList().stream().findFirst()
                .orElseThrow(() -> new CustomException("Purchase order not found", HttpStatus.NOT_FOUND));
        if (!po.canBeViewedBy(user)) throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        return po;
    }

    private WorkOrder workOrder(Long id, User user) {
        WorkOrder wo = entities.createQuery("""
                select wo from WorkOrder wo where wo.id = :id and wo.company.id = :company
                """, WorkOrder.class).setParameter("id", id)
                .setParameter("company", user.getCompany().getId()).getResultList().stream().findFirst()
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
