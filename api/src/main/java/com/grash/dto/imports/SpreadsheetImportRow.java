package com.grash.dto.imports;

import com.grash.dto.cutomField.CustomFieldValuePostDTO;

import java.util.List;

public interface SpreadsheetImportRow {
    Long getId();
    Integer getSpreadsheetRow();
    List<CustomFieldValuePostDTO> getCustomFields();

    default int sourceRow(int index) {
        return getSpreadsheetRow() == null ? index + 2 : getSpreadsheetRow();
    }
}
