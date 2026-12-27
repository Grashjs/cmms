package com.grash.service;

import com.grash.exception.CustomException;
import com.grash.model.*;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.PlanFeatures;
import com.grash.model.enums.Language;
import com.itextpdf.kernel.pdf.PdfDocument;
import com.itextpdf.kernel.pdf.PdfReader;
import com.itextpdf.kernel.pdf.canvas.parser.PdfTextExtractor;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.thymeleaf.spring6.SpringTemplateEngine;
import org.thymeleaf.templateresolver.ClassLoaderTemplateResolver;

import java.io.ByteArrayInputStream;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class PurchaseOrderPdfServiceTest {
    private final PurchaseOrderService orders = mock(PurchaseOrderService.class);
    private final PartQuantityService quantities = mock(PartQuantityService.class);
    private final BrandingService branding = mock(BrandingService.class);
    private PurchaseOrderPdfService pdfService;
    private User user;
    private PurchaseOrder order;

    @BeforeEach
    void setUp() {
        ClassLoaderTemplateResolver resolver = new ClassLoaderTemplateResolver();
        resolver.setPrefix("templates/");
        resolver.setSuffix(".html");
        resolver.setTemplateMode("HTML");
        SpringTemplateEngine engine = new SpringTemplateEngine();
        engine.setTemplateResolver(resolver);
        pdfService = new PurchaseOrderPdfService(orders, quantities, engine, branding);

        Company company = mock(Company.class, RETURNS_DEEP_STUBS);
        when(company.getId()).thenReturn(1L);
        when(company.getSubscription().getSubscriptionPlan().getFeatures())
                .thenReturn(Set.of(PlanFeatures.PURCHASE_ORDER));
        when(company.getCompanySettings().getGeneralPreferences().getCurrency().getCode()).thenReturn("USD");
        when(company.getCompanySettings().getGeneralPreferences().getLanguage()).thenReturn(Language.EN);
        when(company.getCompanySettings().getGeneralPreferences().getColor()).thenReturn("#5569ff");
        Role role = mock(Role.class);
        when(role.getViewPermissions()).thenReturn(Set.of(PermissionEntity.PURCHASE_ORDERS));
        when(role.getViewOtherPermissions()).thenReturn(Set.of(PermissionEntity.PURCHASE_ORDERS));
        user = new User();
        user.setId(10L);
        user.setCompany(company);
        user.setRole(role);

        order = new PurchaseOrder();
        order.setId(5L);
        order.setCompany(company);
        order.setName("PO for bearings");
        Vendor vendor = new Vendor();
        vendor.setCompanyName("Acme Supply");
        order.setVendor(vendor);
        order.setShippingAddress("123 Main Street");
        when(orders.findById(5L)).thenReturn(Optional.of(order));
    }

    @Test
    void rendersSupplierShippingPricesAndTotal() throws Exception {
        Part part = new Part();
        part.setName("Bearing");
        part.setCost(12.5);
        PartQuantity line = new PartQuantity();
        line.setPart(part);
        line.setQuantity(2);
        when(quantities.findByPurchaseOrder(5L)).thenReturn(List.of(line));

        byte[] bytes = pdfService.generate(5L, user);
        assertEquals("%PDF", new String(bytes, 0, 4));
        try (PdfDocument document = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            String text = PdfTextExtractor.getTextFromPage(document.getPage(1));
            assertTrue(text.contains("Acme Supply"));
            assertTrue(text.contains("123 Main Street"));
            assertTrue(text.contains("Bearing"));
            assertTrue(text.contains("12.50 USD"));
            assertTrue(text.contains("25.00 USD"));
            assertTrue(text.contains("Pending"));
            assertTrue(text.contains("current part catalog costs"));
        }
    }

    @Test
    void rendersFrenchLabelsForFrenchUser() throws Exception {
        user.setLanguage(Language.FR);
        byte[] bytes = pdfService.generate(5L, user);
        try (PdfDocument document = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
            String text = PdfTextExtractor.getTextFromPage(document.getPage(1));
            assertTrue(text.contains("BON DE COMMANDE"));
            assertTrue(text.contains("Fournisseur et livraison"));
            assertTrue(text.contains("En attente"));
        }
    }

    @Test
    void rendersNonLatinLabels() throws Exception {
        for (Map.Entry<Language, String> locale : Map.of(
                Language.AR, "أمر شراء",
                Language.JA, "発注書",
                Language.ZH_CN, "采购订单").entrySet()) {
            user.setLanguage(locale.getKey());
            byte[] bytes = pdfService.generate(5L, user);
            try (PdfDocument document = new PdfDocument(new PdfReader(new ByteArrayInputStream(bytes)))) {
                String text = PdfTextExtractor.getTextFromPage(document.getPage(1));
                assertTrue(text.contains(locale.getValue()), locale.getKey() + ": " + text);
            }
        }
    }

    @Test
    void rejectsAnotherUsersOrderWithoutViewOthersPermissionBeforeLoadingParts() {
        order.setCreatedBy(20L);
        when(user.getRole().getViewOtherPermissions()).thenReturn(Set.of());

        CustomException exception = assertThrows(CustomException.class, () -> pdfService.generate(5L, user));

        assertEquals(HttpStatus.FORBIDDEN, exception.getHttpStatus());
        verifyNoInteractions(quantities);
    }

    @Test
    void rejectsMissingViewPermissionBeforeLoadingParts() {
        when(user.getRole().getViewPermissions()).thenReturn(Set.of());
        assertThrows(CustomException.class, () -> pdfService.generate(5L, user));
        verifyNoInteractions(quantities);
    }

    @Test
    void rejectsPlanWithoutPurchaseOrders() {
        when(user.getCompany().getSubscription().getSubscriptionPlan().getFeatures()).thenReturn(Set.of());
        assertThrows(CustomException.class, () -> pdfService.generate(5L, user));
        verifyNoInteractions(orders, quantities);
    }
}
