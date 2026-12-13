package com.grash.model.enums;

public enum ImportEntity {
    WORK_ORDER,
    ASSET,
    LOCATION,
    PART,
    METER,
    PREVENTIVE_MAINTENANCE;

    public CustomFieldEntityType customFieldEntityType() {
        return this == PREVENTIVE_MAINTENANCE ? CustomFieldEntityType.WORK_ORDER : CustomFieldEntityType.valueOf(name());
    }
}
