package com.grash.service;

import com.grash.model.CustomField;
import com.grash.utils.Sanitizer;
import java.math.BigDecimal;
import java.net.URI;
import java.time.LocalDate;
import java.time.OffsetDateTime;

final class CustomFieldValueNormalizer {
    private CustomFieldValueNormalizer() {}

    static String normalize(CustomField field, String rawValue) {
        String value = rawValue.strip();
        return switch (field.getFieldType()) {
            case SHORT_TEXT, LONG_TEXT -> {
                String cleaned = Sanitizer.cleanText(value);
                if (cleaned.isBlank()) throw new IllegalArgumentException();
                yield cleaned;
            }
            case NUMBER -> {
                if (!Double.isFinite(new BigDecimal(value).doubleValue())) throw new IllegalArgumentException();
                yield value;
            }
            case SINGLE_CHOICE -> {
                if (field.getOptions() != null && field.getOptions().contains(rawValue)) yield rawValue;
                if (field.getOptions() == null || !field.getOptions().contains(value)) {
                    throw new IllegalArgumentException();
                }
                yield value;
            }
            case DATE -> LocalDate.parse(value).toString();
            case DATE_TIME -> OffsetDateTime.parse(value).toInstant().toString();
            case LINK -> {
                URI uri = URI.create(value);
                if (uri.getHost() == null || !("https".equalsIgnoreCase(uri.getScheme())
                        || "http".equalsIgnoreCase(uri.getScheme()))) {
                    throw new IllegalArgumentException();
                }
                yield value;
            }
        };
    }
}
