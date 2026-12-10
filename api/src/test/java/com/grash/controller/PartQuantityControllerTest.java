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
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.http.HttpStatus;

import java.util.Arrays;
import java.util.Collections;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class PartQuantityControllerTest {

    @InjectMocks
    private PartQuantityController controller;
    @Mock
    private PartQuantityService partQuantityService;
    @Mock
    private PartQuantityMapper partQuantityMapper;
    @Mock
    private UserService userService;
    @Mock
    private WorkOrderService workOrderService;
    @Mock
    private PartService partService;
    @Mock
    private PurchaseOrderService purchaseOrderService;
    @Mock
    private HttpServletRequest req;
    @Mock
    private WorkOrder workOrder;

    private User user;

    @BeforeEach
    void setUp() {
        user = new User();
        user.setId(1L);
        user.setLanguage(Language.EN);
        when(userService.whoami(req)).thenReturn(user);
    }

    private Part part(long id) {
        Part part = new Part();
        part.setId(id);
        return part;
    }

    private PartQuantity line(long id, Part part, double quantity) {
        PartQuantity partQuantity = new PartQuantity(part, workOrder, null, quantity);
        partQuantity.setId(id);
        return partQuantity;
    }

    @Test
    void patchWorkOrder_removedLine_returnsItsStock() {
        when(workOrderService.findById(10L)).thenReturn(Optional.of(workOrder));
        when(workOrder.canBeEditedBy(user)).thenReturn(true);
        when(workOrder.getFirstTimeToReact()).thenReturn(new java.util.Date());
        PartQuantity kept = line(100L, part(1L), 2);
        PartQuantity removed = line(101L, part(2L), 3);
        when(partQuantityService.findByWorkOrder(10L)).thenReturn(Arrays.asList(kept, removed));

        controller.patchWorkOrder(Collections.singletonList(1L), 10L, req);

        verify(partService).consumePart(eq(2L), eq(-3d), eq(workOrder), any());
        verify(partQuantityService).delete(101L);
        verify(partService, never()).consumePart(eq(1L), anyDouble(), any(), any());
    }

    @Test
    void patchWorkOrder_forbidden_doesNotTouchWorkOrderOrStock() {
        when(workOrderService.findById(10L)).thenReturn(Optional.of(workOrder));
        when(workOrder.canBeEditedBy(user)).thenReturn(false);

        CustomException ex = assertThrows(CustomException.class,
                () -> controller.patchWorkOrder(Collections.singletonList(1L), 10L, req));

        assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        verify(workOrderService, never()).save(any());
        verifyNoInteractions(partService);
    }

    @Test
    void patch_forbidden_doesNotChangeStock() {
        PartQuantity saved = line(100L, part(1L), 2);
        when(partQuantityService.findById(100L)).thenReturn(Optional.of(saved));
        when(workOrder.canBeEditedBy(user)).thenReturn(false);
        PartQuantityPatchDTO dto = new PartQuantityPatchDTO();
        dto.setQuantity(5);

        CustomException ex = assertThrows(CustomException.class, () -> controller.patch(dto, 100L, req));

        assertEquals(HttpStatus.FORBIDDEN, ex.getHttpStatus());
        verifyNoInteractions(partService);
        verify(partQuantityService, never()).update(anyLong(), any());
    }

    @Test
    void patch_allowed_consumesOnlyTheDifference() {
        PartQuantity saved = line(100L, part(1L), 2);
        when(partQuantityService.findById(100L)).thenReturn(Optional.of(saved));
        when(workOrder.canBeEditedBy(user)).thenReturn(true);
        PartQuantityPatchDTO dto = new PartQuantityPatchDTO();
        dto.setQuantity(5);

        controller.patch(dto, 100L, req);

        verify(partService).consumePart(eq(1L), eq(3d), eq(workOrder), any());
        verify(partQuantityService).update(100L, dto);
    }

    @Test
    void delete_returnsStockOfTheLine() {
        PartQuantity saved = line(100L, part(1L), 4);
        when(partQuantityService.findById(100L)).thenReturn(Optional.of(saved));
        when(workOrder.canBeEditedBy(user)).thenReturn(true);

        controller.delete(100L, req);

        verify(partService).consumePart(eq(1L), eq(-4d), eq(workOrder), any());
        verify(partQuantityService).delete(100L);
    }
}
