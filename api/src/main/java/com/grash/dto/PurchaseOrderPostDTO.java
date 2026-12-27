package com.grash.dto;

import jakarta.validation.constraints.NotNull;

public class PurchaseOrderPostDTO extends PurchaseOrderPatchDTO {
    @Override
    @NotNull
    public String getName() {
        return super.getName();
    }
}
