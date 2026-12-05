package com.grash.model;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.grash.model.abstracts.CompanyAudit;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;
import org.springframework.context.MessageSource;

import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OneToMany;
import jakarta.persistence.OneToOne;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

@Entity
@Data
@NoArgsConstructor
@Builder
@AllArgsConstructor
@Schema(description = "Task entity representing individual steps within a work order or preventive maintenance")
public class Task extends CompanyAudit {
    @ManyToOne(fetch = FetchType.LAZY)
    @NotNull
    private TaskBase taskBase;

    @Schema(description = "Notes for the task")
    private String notes;

    @Schema(description = "Value of the task (status, measurement, etc.)")
    private String value;

    @OneToOne(fetch = FetchType.LAZY)
    @JsonIgnore
    private Reading reading;

    @OneToMany(mappedBy = "task", fetch = FetchType.LAZY)
    private List<File> images = new ArrayList<>();

    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
    private WorkOrder workOrder;

    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
    private PreventiveMaintenance preventiveMaintenance;

    public Task(TaskBase taskBase, WorkOrder workOrder, PreventiveMaintenance preventiveMaintenance, String value) {
        this.taskBase = taskBase;
        this.workOrder = workOrder;
        this.value = value;
        this.preventiveMaintenance = preventiveMaintenance;
    }

    public String getValue() {
        if (reading == null) return value;
        BigDecimal readingValue = BigDecimal.valueOf(reading.getValue()).stripTrailingZeros();
        String decimal = readingValue.toPlainString();
        return decimal.length() <= 255 ? decimal : readingValue.toString();
    }

    public void setReading(Reading reading) {
        this.reading = reading;
        if (reading != null) value = getValue();
    }

    @JsonIgnore
    public String getTranslatedValue(Locale locale, MessageSource messageSource) {
        String value = getValue();
        List<String> taskOptions = Arrays.asList("OPEN", "ON_HOLD", "IN_PROGRESS", "COMPLETE", "PASS", "FLAG", "FAIL");
        if (taskOptions.contains(value)) {
            return messageSource.getMessage(value, null, locale);
        } else return value;
    }
}


