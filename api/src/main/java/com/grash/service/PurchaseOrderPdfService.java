package com.grash.service;

import com.grash.exception.CustomException;
import com.grash.model.PartQuantity;
import com.grash.model.PurchaseOrder;
import com.grash.model.User;
import com.grash.model.enums.Language;
import com.grash.model.enums.PlanFeatures;
import com.grash.utils.PdfReportUtils;
import com.itextpdf.html2pdf.HtmlConverter;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.thymeleaf.context.Context;
import org.thymeleaf.spring6.SpringTemplateEngine;

import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.ResourceBundle;

@Service
@RequiredArgsConstructor
public class PurchaseOrderPdfService {
    private final PurchaseOrderService purchaseOrderService;
    private final PartQuantityService partQuantityService;
    private final SpringTemplateEngine thymeleafTemplateEngine;
    private final BrandingService brandingService;

    @Transactional(readOnly = true)
    public byte[] generate(Long id, User user) {
        if (!user.getCompany().getSubscription().getSubscriptionPlan().getFeatures()
                .contains(PlanFeatures.PURCHASE_ORDER)) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }
        PurchaseOrder order = purchaseOrderService.findById(id)
                .orElseThrow(() -> new CustomException("Not found", HttpStatus.NOT_FOUND));
        if (!user.getCompany().getId().equals(order.getCompany().getId()) || !order.canBeViewedBy(user)) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }

        List<Line> lines = new ArrayList<>();
        BigDecimal total = BigDecimal.ZERO;
        for (PartQuantity quantity : partQuantityService.findByPurchaseOrder(id)) {
            // Part.cost is the current catalog price; purchase orders do not yet store a price snapshot.
            BigDecimal unitPrice = BigDecimal.valueOf(quantity.getPart().getCost());
            BigDecimal lineTotal = unitPrice.multiply(BigDecimal.valueOf(quantity.getQuantity()));
            lines.add(new Line(quantity.getPart().getName(), quantity.getQuantity(), unitPrice, lineTotal));
            total = total.add(lineTotal);
        }

        Context context = new Context();
        Language language = user.getLanguage();
        if (language == null) {
            language = user.getCompany().getCompanySettings().getGeneralPreferences().getLanguage();
        }
        if (language == null) {
            language = Language.EN;
        }
        // The app exposes PT and ZH as aliases of its available regional locales.
        String localeCode = switch (language) {
            case PT -> "pt-BR";
            case ZH -> "zh-CN";
            default -> language.name().replace('_', '-');
        };
        ResourceBundle bundle = ResourceBundle.getBundle("purchase-order-pdf",
                Locale.forLanguageTag(localeCode));
        Map<String, String> labels = new HashMap<>();
        for (String key : bundle.keySet()) {
            labels.put(key, bundle.getString(key));
        }
        context.setVariable("labels", labels);
        context.setVariable("reportFont", switch (language) {
            case AR -> "'Noto Sans Arabic', Inter, Arial, sans-serif";
            case JA, ZH, ZH_CN -> "'Noto Sans CJK SC', Inter, Arial, sans-serif";
            default -> "Inter, Arial, sans-serif";
        });
        context.setVariable("approvalStatus", labels.get("status." + order.getStatus().name().toLowerCase(Locale.ROOT)));
        context.setVariable("order", order);
        context.setVariable("lines", lines);
        context.setVariable("total", total);
        context.setVariable("currency", user.getCompany().getCompanySettings()
                .getGeneralPreferences().getCurrency().getCode());
        context.setVariable("companyName", user.getCompany().getName());
        context.setVariable("companyPhone", user.getCompany().getPhone());
        context.setVariable("reportColor", PdfReportUtils.resolveReportColor(
                user.getCompany().getCompanySettings().getGeneralPreferences().getColor(),
                brandingService.getMailBackgroundColor()));
        String html = thymeleafTemplateEngine.process("purchase-order-report.html", context);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        HtmlConverter.convertToPdf(html, output, PdfReportUtils.createReportConverterProperties(path -> new byte[0]));
        return output.toByteArray();
    }

    public record Line(String name, double quantity, BigDecimal unitPrice, BigDecimal total) {
    }
}
