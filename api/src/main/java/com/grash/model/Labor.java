package com.grash.model;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.grash.model.abstracts.Time;
import com.grash.model.enums.TimeStatus;
import com.grash.utils.Helper;
import io.swagger.v3.oas.annotations.media.Schema;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.hibernate.annotations.OnDelete;
import org.hibernate.annotations.OnDeleteAction;

import jakarta.persistence.*;
import jakarta.validation.constraints.NotNull;

import java.util.Comparator;
import java.util.Date;
import java.util.List;
import java.util.UUID;
import java.util.stream.Collectors;

@Entity
@Data
@NoArgsConstructor
@Schema(description = "Labor entity tracking work hours and costs on work orders")
public class Labor extends Time {
    @Id
    @GeneratedValue(strategy = GenerationType.AUTO)
    @Schema(description = "Unique identifier", accessMode = Schema.AccessMode.READ_ONLY)
    private Long id;

    @Version
    @Column(nullable = false)
    @JsonProperty(access = JsonProperty.Access.READ_ONLY)
    private long version;

    /** Identifies one running generation, not an interval history. */
    @JsonProperty(access = JsonProperty.Access.READ_ONLY)
    private UUID timerRunId;

    @ManyToOne(fetch = FetchType.LAZY)
    private User assignedTo;

    @Schema(description = "Whether to include this labor in the total time")
    private boolean includeToTotalTime = true;

    @Schema(description = "Whether the labor is logged")
    private boolean logged = false;

    @Schema(description = "Hourly rate for labor")
    private long hourlyRate;

    @Schema(description = "Indicates whether this is a demo record")
    private boolean isDemo;

    @NotNull
    @Schema(description = "Start date and time", requiredMode = Schema.RequiredMode.REQUIRED)
    private Date startedAt;

    @Schema(description = "Current status of the labor")
    private TimeStatus status = TimeStatus.STOPPED;

    @ManyToOne(fetch = FetchType.LAZY)
    private TimeCategory timeCategory;

    @ManyToOne(fetch = FetchType.LAZY)
    @OnDelete(action = OnDeleteAction.CASCADE)
    @JsonProperty(access = JsonProperty.Access.WRITE_ONLY)
    @NotNull
    private WorkOrder workOrder;

    public long getCost() {
        return hourlyRate * this.getDuration() / 3600;
    }

    public Date getEndedAt() {
        return Helper.addSeconds(startedAt, Math.toIntExact(this.getDuration()));
    }

    public Labor(User user, long hourlyRate, Date startedAt, WorkOrder workOrder, boolean logged,
                 TimeStatus status) {
        this.assignedTo = user;
        this.hourlyRate = hourlyRate;
        this.startedAt = startedAt;
        this.workOrder = workOrder;
        this.status = status;
        this.logged = logged;
    }

    public static long getTotalWorkDuration(List<Labor> labors) {
        // Sort labors by their start time
        labors = labors.stream().filter(labor -> labor.getStartedAt() != null).collect(Collectors.toList());
        labors.sort(Comparator.comparing(Labor::getStartedAt));

        long totalDuration = 0;
        Date previousEnd = null;

        for (Labor labor : labors) {
            Date currentStart = labor.getStartedAt();
            Date currentEnd = labor.getEndedAt();

            // If there is an overlap with the previous labor
            if (previousEnd != null && currentStart.before(previousEnd)) {
                // Count only the part not already covered (nothing, if fully contained)
                totalDuration += Math.max(0, (currentEnd.getTime() - previousEnd.getTime()) / 1000);
            } else {
                // No overlap, add the duration of the current labor
                totalDuration += labor.getDuration();
            }

            // Update previousEnd for the next iteration
            if (previousEnd == null || currentEnd.after(previousEnd)) previousEnd = currentEnd;
        }

        return totalDuration;
    }
}


