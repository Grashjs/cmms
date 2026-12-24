package com.grash.integration;

import com.grash.exception.CustomException;
import com.grash.model.*;
import com.grash.model.enums.ApprovalStatus;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.PlanFeatures;
import com.grash.service.PurchaseOrderWorkOrderService;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;

@Transactional
class PurchaseOrderWorkOrderIntegrationTest extends AbstractIntegrationTest {
    @Autowired private EntityManager em;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PurchaseOrderWorkOrderService links;
    private User user;
    private PurchaseOrder po;
    private WorkOrder wo;

    @BeforeEach
    void setUp() {
        var plan = SubscriptionPlan.builder().name("PO link test").monthlyCostPerUser(10.0)
                .yearlyCostPerUser(100.0).features(new HashSet<>(Set.of(PlanFeatures.PURCHASE_ORDER))).build();
        em.persist(plan);
        var subscription = Subscription.builder().usersCount(5).subscriptionPlan(plan).build();
        em.persist(subscription);
        var company = new Company("PO link test", 10, subscription);
        em.persist(company);
        var permissions = Set.of(PermissionEntity.PURCHASE_ORDERS, PermissionEntity.WORK_ORDERS);
        user = new User();
        user.setId(-1L);
        user.setCompany(company);
        user.setRole(Role.builder().viewPermissions(new HashSet<>(permissions))
                .viewOtherPermissions(new HashSet<>(permissions)).editOtherPermissions(new HashSet<>(permissions))
                .build());
        po = purchaseOrder("PO");
        wo = workOrder("WO");
        em.flush();
    }

    @Test
    void linksManyToManyAndIgnoresRetries() {
        var secondPo = purchaseOrder("Second PO");
        var secondWo = workOrder("Second WO");
        em.flush();
        assertTrue(links.workOrders(po.getId(), user).isEmpty());
        links.link(po.getId(), wo.getId(), user);
        links.link(po.getId(), wo.getId(), user);
        links.link(po.getId(), secondWo.getId(), user);
        links.link(secondPo.getId(), wo.getId(), user);
        assertEquals(2, links.workOrders(po.getId(), user).size());
        assertEquals(2, links.purchaseOrders(wo.getId(), user).size());
        assertTrue(links.workOrders(po.getId(), user).stream().allMatch(
                PurchaseOrderWorkOrderService.LinkedWorkOrder::canUnlink));
        links.unlink(po.getId(), wo.getId(), user);
        links.unlink(po.getId(), wo.getId(), user);
        assertEquals(secondWo.getId(), links.workOrders(po.getId(), user).get(0).id());
        assertEquals(secondPo.getId(), links.purchaseOrders(wo.getId(), user).get(0).id());
    }

    @Test
    void enforcesPermissionsCompanyAndPendingStatus() {
        links.link(po.getId(), wo.getId(), user);
        user.getRole().getViewOtherPermissions().remove(PermissionEntity.WORK_ORDERS);
        assertTrue(links.workOrders(po.getId(), user).isEmpty());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> links.link(po.getId(), wo.getId(), user)).getHttpStatus());
        user.getRole().getViewOtherPermissions().add(PermissionEntity.WORK_ORDERS);
        user.getRole().getEditOtherPermissions().remove(PermissionEntity.PURCHASE_ORDERS);
        assertFalse(links.purchaseOrders(wo.getId(), user).get(0).canUnlink());
        assertEquals(HttpStatus.FORBIDDEN, assertThrows(CustomException.class,
                () -> links.unlink(po.getId(), wo.getId(), user)).getHttpStatus());
        user.getRole().getEditOtherPermissions().add(PermissionEntity.PURCHASE_ORDERS);
        po.setStatus(ApprovalStatus.APPROVED);
        em.flush();
        assertFalse(links.workOrders(po.getId(), user).get(0).canUnlink());
        assertEquals(HttpStatus.CONFLICT, assertThrows(CustomException.class,
                () -> links.unlink(po.getId(), wo.getId(), user)).getHttpStatus());
    }

    @Test
    void rejectsCrossCompanyTargetsAndCascadesOnlyTheLink() {
        var subscription = Subscription.builder().usersCount(5)
                .subscriptionPlan(user.getCompany().getSubscription().getSubscriptionPlan()).build();
        em.persist(subscription);
        var otherCompany = new Company("Other PO link company", 10, subscription);
        em.persist(otherCompany);
        var foreignWo = new WorkOrder();
        foreignWo.setTitle("Foreign WO");
        foreignWo.setCompany(otherCompany);
        em.persist(foreignWo);
        em.flush();
        links.link(po.getId(), wo.getId(), user);
        assertEquals(HttpStatus.NOT_FOUND, assertThrows(CustomException.class,
                () -> links.link(po.getId(), foreignWo.getId(), user)).getHttpStatus());
        em.remove(wo);
        em.flush();
        assertEquals(0L, jdbc.queryForObject("select count(*) from purchase_order_work_order where purchase_order_id = ?",
                Long.class, po.getId()));
        assertNotNull(em.find(PurchaseOrder.class, po.getId()));
    }

    private PurchaseOrder purchaseOrder(String name) {
        var order = new PurchaseOrder();
        order.setName(name);
        order.setCompany(user.getCompany());
        em.persist(order);
        return order;
    }

    private WorkOrder workOrder(String title) {
        var order = new WorkOrder();
        order.setTitle(title);
        order.setCompany(user.getCompany());
        em.persist(order);
        return order;
    }
}
