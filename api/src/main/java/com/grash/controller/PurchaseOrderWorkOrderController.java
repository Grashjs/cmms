package com.grash.controller;

import com.grash.service.PurchaseOrderWorkOrderService;
import com.grash.service.UserService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequiredArgsConstructor
@PreAuthorize("hasRole('ROLE_CLIENT')")
public class PurchaseOrderWorkOrderController {
    private final PurchaseOrderWorkOrderService links;
    private final UserService users;

    @GetMapping("/purchase-orders/{poId}/work-orders")
    public List<PurchaseOrderWorkOrderService.LinkedWorkOrder> workOrders(@PathVariable Long poId,
                                                                         HttpServletRequest request) {
        return links.workOrders(poId, users.whoami(request));
    }

    @GetMapping("/work-orders/{woId}/purchase-orders")
    public List<PurchaseOrderWorkOrderService.LinkedPurchaseOrder> purchaseOrders(@PathVariable Long woId,
                                                                                 HttpServletRequest request) {
        return links.purchaseOrders(woId, users.whoami(request));
    }

    @PutMapping("/purchase-orders/{poId}/work-orders/{woId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void link(@PathVariable Long poId, @PathVariable Long woId, HttpServletRequest request) {
        links.link(poId, woId, users.whoami(request));
    }

    @DeleteMapping("/purchase-orders/{poId}/work-orders/{woId}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void unlink(@PathVariable Long poId, @PathVariable Long woId, HttpServletRequest request) {
        links.unlink(poId, woId, users.whoami(request));
    }
}
