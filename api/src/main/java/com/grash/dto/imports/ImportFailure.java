package com.grash.dto.imports;

import java.util.List;

public record ImportFailure(String code, List<ImportIssue> issues) {
    public ImportFailure(String code) {
        this(code, List.of());
    }
}
