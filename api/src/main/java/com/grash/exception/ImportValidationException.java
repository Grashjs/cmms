package com.grash.exception;

import com.grash.dto.imports.ImportIssue;

import java.util.List;

public class ImportValidationException extends IllegalArgumentException {
    private final List<ImportIssue> issues;

    public ImportValidationException(List<ImportIssue> issues) {
        super(describe(issues.get(0)));
        this.issues = List.copyOf(issues);
    }

    public List<ImportIssue> getIssues() {
        return issues;
    }

    private static String describe(ImportIssue issue) {
        return "Row " + issue.row() + (issue.column() == null ? "" : ", column \"" + issue.column() + "\"")
                + ": " + issue.message();
    }
}
