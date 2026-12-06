package com.grash.dto.imports;

import java.util.Map;

public record ImportIssue(Integer row, Integer index, String field, String column, String message,
                          String code, Map<String, Object> params) {
    public ImportIssue(int row, String field, String column, String message) {
        this(row, null, field, column, message, null, null);
    }
}
