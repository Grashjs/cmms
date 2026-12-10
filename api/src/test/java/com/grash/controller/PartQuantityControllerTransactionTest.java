package com.grash.controller;

import com.grash.dto.PartQuantityPatchDTO;
import com.grash.exception.CustomException;
import com.grash.mapper.PartQuantityMapper;
import com.grash.model.*;
import com.grash.model.enums.Language;
import com.grash.service.*;
import jakarta.servlet.http.HttpServletRequest;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.junit.jupiter.SpringJUnitConfig;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.annotation.EnableTransactionManagement;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/**
 * Checks that the stock change and the part line change of each endpoint run in one transaction, so a failure after
 * the stock was changed rolls both back.
 */
@SpringJUnitConfig(PartQuantityControllerTransactionTest.Config.class)
class PartQuantityControllerTransactionTest {

    @Configuration
    @EnableTransactionManagement(proxyTargetClass = true)
    static class Config {
        @Bean
        PlatformTransactionManager transactionManager() {
            PlatformTransactionManager transactionManager = mock(PlatformTransactionManager.class);
            when(transactionManager.getTransaction(any())).thenReturn(mock(TransactionStatus.class));
            return transactionManager;
        }

        @Bean
        PartQuantityController partQuantityController(PartQuantityService partQuantityService,
                                                      UserService userService, PartService partService) {
            return new PartQuantityController(partQuantityService, mock(PartQuantityMapper.class), userService,
                    mock(WorkOrderService.class), partService, mock(PurchaseOrderService.class));
        }
    }

    @Autowired
    private PartQuantityController controller;
    @Autowired
    private PlatformTransactionManager transactionManager;
    @MockitoBean
    private PartQuantityService partQuantityService;
    @MockitoBean
    private UserService userService;
    @MockitoBean
    private PartService partService;

    private final HttpServletRequest req = mock(HttpServletRequest.class);

    @BeforeEach
    void setUp() {
        clearInvocations(transactionManager);
        User user = new User();
        user.setId(1L);
        user.setLanguage(Language.EN);
        when(userService.whoami(req)).thenReturn(user);
    }

    @Test
    void patch_failureAfterStockChange_rollsBackTheStockChange() {
        WorkOrder workOrder = mock(WorkOrder.class);
        when(workOrder.canBeEditedBy(any())).thenReturn(true);
        Part part = new Part();
        part.setId(1L);
        PartQuantity saved = new PartQuantity(part, workOrder, null, 2);
        saved.setId(100L);
        when(partQuantityService.findById(100L)).thenReturn(Optional.of(saved));
        when(partQuantityService.update(eq(100L), any()))
                .thenThrow(new CustomException("boom", HttpStatus.INTERNAL_SERVER_ERROR));
        PartQuantityPatchDTO dto = new PartQuantityPatchDTO();
        dto.setQuantity(5);

        assertThrows(CustomException.class, () -> controller.patch(dto, 100L, req));

        verify(partService).consumePart(eq(1L), eq(3d), eq(workOrder), any());
        verify(transactionManager).rollback(any());
        verify(transactionManager, never()).commit(any());
    }

    @Test
    void delete_failureAfterStockReturn_rollsBackTheStockReturn() {
        WorkOrder workOrder = mock(WorkOrder.class);
        when(workOrder.canBeEditedBy(any())).thenReturn(true);
        Part part = new Part();
        part.setId(1L);
        PartQuantity saved = new PartQuantity(part, workOrder, null, 4);
        saved.setId(100L);
        when(partQuantityService.findById(100L)).thenReturn(Optional.of(saved));
        doThrow(new CustomException("boom", HttpStatus.INTERNAL_SERVER_ERROR)).when(partQuantityService).delete(100L);

        assertThrows(CustomException.class, () -> controller.delete(100L, req));

        verify(partService).consumePart(eq(1L), eq(-4d), eq(workOrder), any());
        verify(transactionManager).rollback(any());
        verify(transactionManager, never()).commit(any());
    }

    @Test
    void patchWorkOrder_runsInATransaction() throws NoSuchMethodException {
        org.junit.jupiter.api.Assertions.assertNotNull(PartQuantityController.class
                .getMethod("patchWorkOrder", java.util.List.class, Long.class, HttpServletRequest.class)
                .getAnnotation(org.springframework.transaction.annotation.Transactional.class));
    }
}
