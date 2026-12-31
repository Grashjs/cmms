package com.grash.model;

import com.grash.model.abstracts.Audit;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

import jakarta.persistence.*;
import jakarta.validation.constraints.NotNull;

@Entity
// Hibernate hashes collection elements during flush. Keep identity equality so that
// hashing a value does not traverse its definition or the owner's back-reference.
@Getter
@Setter
@NoArgsConstructor
@AllArgsConstructor
@Schema(description = "Custom field value for entities")
public class CustomFieldValue extends Audit {

    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    @Schema(description = "Unique identifier", accessMode = Schema.AccessMode.READ_ONLY)
    private Long id;

    @NotNull
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    @Schema(description = "Custom field definition", requiredMode = Schema.RequiredMode.REQUIRED)
    private CustomField customField;

    @Schema(description = "Value of the custom field")
    @Column(columnDefinition = "TEXT")
    private String value;

    @Schema(description = "Work order this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private WorkOrder workOrder;

    @Schema(description = "Asset this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Asset asset;

    @Schema(description = "Location this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Location location;

    @Schema(description = "Customer this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Customer customer;

    @Schema(description = "Vendor this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Vendor vendor;

    @Schema(description = "Part this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Part part;

    @Schema(description = "Meter this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Meter meter;

    @Schema(description = "Preventive maintenance this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private PreventiveMaintenance preventiveMaintenance;

    @Schema(description = "Request this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private Request request;

    @Schema(description = "Work Order Meter trigger this value belongs to")
    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private WorkOrderMeterTrigger workOrderMeterTrigger;

    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    private PurchaseOrder purchaseOrder;

    public void setWorkOrder(WorkOrder workOrder) {
        this.workOrder = workOrder;
        if (workOrder != null) {
            this.asset = null;
            this.location = null;
            this.customer = null;
            this.vendor = null;
            this.part = null;
            this.meter = null;
            this.preventiveMaintenance = null;
            this.request = null;
            this.purchaseOrder = null;
            this.workOrderMeterTrigger = null;
        }
    }
}
