package com.grash.service;

import com.grash.dto.SchedulePatchDTO;
import com.grash.exception.CustomException;
import com.grash.job.PreventiveMaintenanceNotificationJob;
import com.grash.job.WorkOrderCreationJob;
import com.grash.mapper.ScheduleMapper;
import com.grash.model.PreventiveMaintenance;
import com.grash.model.Schedule;
import com.grash.model.WorkOrder;
import com.grash.model.enums.RecurrenceType;
import com.grash.model.enums.Status;
import com.grash.repository.ScheduleRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.quartz.*;
import org.quartz.impl.matchers.GroupMatcher;
import org.springframework.data.domain.Page;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.*;

import com.grash.model.enums.RecurrenceBasedOn;
import org.quartz.CronScheduleBuilder;
import org.quartz.SimpleScheduleBuilder; // Added import for SimpleScheduleBuilder

import java.util.Calendar;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
@Transactional
@Slf4j
public class ScheduleService {
    private final ScheduleRepository scheduleRepository;
    private final ScheduleMapper scheduleMapper;
    private final WorkOrderService workOrderService;

    // Quartz Scheduler
    private final Scheduler scheduler;

    public Schedule create(Schedule Schedule) {
        return scheduleRepository.save(Schedule);
    }

    public Schedule update(Long id, SchedulePatchDTO schedule) {
        if (scheduleRepository.existsById(id)) {
            Schedule savedSchedule = scheduleRepository.findById(id).get();
            return scheduleRepository.save(scheduleMapper.updateSchedule(savedSchedule, schedule));
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    public Collection<Schedule> getAll() {
        return scheduleRepository.findAll();
    }

    public void delete(Long id) {
        // Ensure jobs are killed before deleting data
        stopScheduleJobs(id);
        scheduleRepository.deleteById(id);
    }

    public Optional<Schedule> findById(Long id) {
        return scheduleRepository.findById(id);
    }

    public Collection<Schedule> findByCompany(Long id) {
        return scheduleRepository.findByCompany_Id(id);
    }

    public void scheduleWorkOrder(Schedule schedule) {
        scheduleWorkOrder(schedule, true);
    }

    /**
     * @param pauseIfStale whether to pause (disable) the schedule when its last work orders were all left
     *                     untouched. Pass false when a user edits the preventive maintenance: editing is how a
     *                     paused one is reactivated, and those old work orders would pause it again right away.
     */
    public void scheduleWorkOrder(Schedule schedule, boolean pauseIfStale) {
        int limit = 5;
        PreventiveMaintenance preventiveMaintenance = schedule.getPreventiveMaintenance();
        Page<WorkOrder> workOrdersPage = workOrderService.findLastByPM(preventiveMaintenance.getId(), limit);
        TimeZone timeZone = TimeZone.getTimeZone(preventiveMaintenance.getCompany()
                .getCompanySettings().getGeneralPreferences().getTimeZone());
        boolean isStale = false;
        if (pauseIfStale && workOrdersPage.getTotalElements() >= limit && workOrdersPage.getContent().stream().allMatch(workOrder -> workOrder.getFirstTimeToReact() == null)) {
            isStale = true;
            schedule.setDisabled(true);
            scheduleRepository.save(schedule);
        }

        boolean shouldSchedule =
                !schedule.isDisabled() && (schedule.getEndsOn() == null || schedule.getEndsOn().after(new Date())) && !isStale;

        if (shouldSchedule) {
            try {
                ScheduleBuilder<?> scheduleBuilder = null;
                Date startsOn = schedule.getStartsOn();

                if (schedule.getRecurrenceBasedOn() == RecurrenceBasedOn.COMPLETED_DATE) {
                    if (workOrdersPage.isEmpty()) {
                        scheduleBuilder = SimpleScheduleBuilder.simpleSchedule()
                                .withRepeatCount(0);
                    } else {
                        // The page is sorted by createdAt desc. If the latest work order is still open,
                        // its completion will schedule the next one; chaining from an older completion
                        // here would create an extra work order.
                        WorkOrder latestWorkOrder = workOrdersPage.getContent().get(0);
                        if (!Status.COMPLETE.equals(latestWorkOrder.getStatus())
                                || latestWorkOrder.getCompletedOn() == null) return;
                        scheduleNextWorkOrderJobAfterCompletion(schedule.getId(),
                                latestWorkOrder.getCompletedOn());
                        return; // Exit after scheduling completion-based job
                    }
                } else { // SCHEDULED_DATE
                    Calendar cal = Calendar.getInstance(timeZone);
                    cal.setTime(startsOn);
                    int hour = cal.get(Calendar.HOUR_OF_DAY);
                    int minute = cal.get(Calendar.MINUTE);

                    switch (schedule.getRecurrenceType()) {
                        case DAILY:
                            scheduleBuilder = SimpleScheduleBuilder.simpleSchedule()
                                    .withIntervalInHours(24 * schedule.getFrequency())
                                    .repeatForever()
                                    .withMisfireHandlingInstructionFireNow();
                            break;

                        case WEEKLY:
                            if (schedule.getDaysOfWeek() == null || schedule.getDaysOfWeek().isEmpty()) {
                                throw new CustomException("Days of week are required for weekly recurrence.",
                                        HttpStatus.BAD_REQUEST);
                            }

                            // Convert ISO days to Quartz format
                            String daysOfWeekCron = schedule.getDaysOfWeek().stream()
                                    .map(d -> (d + 1) % 7 + 1) // 0-based (Mon=0) to Calendar (Sun=1, Mon=2)
                                    .map(String::valueOf)
                                    .collect(Collectors.joining(","));

                            String cronExpression = String.format("0 %d %d ? * %s", minute, hour, daysOfWeekCron);
                            scheduleBuilder = CronScheduleBuilder.cronSchedule(cronExpression)
                                    .withMisfireHandlingInstructionFireAndProceed()
                                    .inTimeZone(timeZone);

                            // Store the frequency in the job data so the job can handle it
                            // The cron will fire every week on specified days, but the job will check frequency
                            break;

                        case MONTHLY:
                            scheduleBuilder = CalendarIntervalScheduleBuilder.calendarIntervalSchedule()
                                    .withIntervalInMonths(schedule.getFrequency())
                                    .withMisfireHandlingInstructionFireAndProceed()
                                    .preserveHourOfDayAcrossDaylightSavings(true);
                            break;

                        case YEARLY:
                            scheduleBuilder = CalendarIntervalScheduleBuilder.calendarIntervalSchedule()
                                    .withIntervalInYears(schedule.getFrequency())
                                    .withMisfireHandlingInstructionFireAndProceed()
                                    .preserveHourOfDayAcrossDaylightSavings(true);
                            break;

                        default:
                            throw new CustomException("Unsupported recurrence type: " + schedule.getRecurrenceType(),
                                    HttpStatus.BAD_REQUEST);
                    }
                }

                // ---------------------------------------------------------
                // JOB 1: Work Order Creation (FIXED)
                // ---------------------------------------------------------

                // Validate that end date is after start date
                if (schedule.getEndsOn() != null && !schedule.getEndsOn().after(startsOn)) {
                    log.warn("Schedule {} has endsOn date {} that is not after effective start date {}. Skipping " +
                                    "scheduling.",
                            schedule.getId(), schedule.getEndsOn(), startsOn);
                    return;
                }

                JobDetail woJob = JobBuilder.newJob(WorkOrderCreationJob.class)
                        .withIdentity("wo-job-" + schedule.getId(), "wo-group")
                        .usingJobData("scheduleId", schedule.getId())
                        .storeDurably()
                        .build();

                Trigger woTrigger = TriggerBuilder.newTrigger()
                        .withIdentity("wo-trigger-" + schedule.getId(), "wo-group")
                        .startAt(startsOn) // Now points to the original startsOn
                        .withSchedule(scheduleBuilder)
                        .endAt(schedule.getEndsOn())
                        .build();

                scheduler.scheduleJob(woJob, woTrigger);

                // ---------------------------------------------------------
                // JOB 2: Notification (Shared Method Call - FIXED CALL SITE)
                // ---------------------------------------------------------
                int daysBeforePMNotification = preventiveMaintenance.getCompany()
                        .getCompanySettings().getGeneralPreferences().getDaysBeforePrevMaintNotification();

                if (daysBeforePMNotification > 0) {
                    Date trueStartsOnForNotif = preventiveMaintenance.getEstimatedStartDate() == null ? startsOn :
                            preventiveMaintenance.getEstimatedStartDate();

                    scheduleNotificationJob(
                            trueStartsOnForNotif, // Pass the date the WO is scheduled to run
                            scheduleBuilder,
                            schedule,
                            daysBeforePMNotification,
                            timeZone
                    );
                }

            } catch (SchedulerException e) {
                throw new CustomException("Error scheduling quartz job for schedule " + schedule.getId(),
                        HttpStatus.INTERNAL_SERVER_ERROR);
            }
        }
    }

    public void reScheduleWorkOrder(Schedule newSchedule) {
        reScheduleWorkOrder(newSchedule, true);
    }

    public void reScheduleWorkOrder(Schedule newSchedule, boolean pauseIfStale) {
        // Quartz "reschedule" is best handled by deleting and recreating
        // to ensure all parameters (trigger times, data map) are fresh.
        stopScheduleJobs(newSchedule.getId());
        scheduleWorkOrder(newSchedule, pauseIfStale);
    }

    public void stopScheduleJobs(Long scheduleId) {
        try {
            // Delete Work Order Job
            scheduler.deleteJob(new JobKey("wo-job-" + scheduleId, "wo-group"));

            // Delete Notification Job (it might not exist, but Quartz handles that gracefully usually, or returns
            // false)
            scheduler.deleteJob(new JobKey("notif-job-" + scheduleId, "notif-group"));

            // Completion-based jobs used to get a unique key per run ("wo-job-chained-{id}-{time}") and were
            // never deleted, so they kept firing after the schedule changed.
            String legacyChainedPrefix = "wo-job-chained-" + scheduleId + "-";
            for (JobKey jobKey : scheduler.getJobKeys(GroupMatcher.jobGroupEquals("wo-group"))) {
                if (jobKey.getName().startsWith(legacyChainedPrefix)) scheduler.deleteJob(jobKey);
            }

        } catch (SchedulerException e) {
            log.error("Error stopping quartz jobs for schedule " + scheduleId, e);
        }
    }

    private void scheduleNotificationJob(
            Date woStartOn,
            ScheduleBuilder<?> woScheduleBuilder,
            Schedule schedule,
            int daysBeforeNotification, TimeZone timeZone) throws SchedulerException {
        Long scheduleId = schedule.getId();
        Date endsOn = schedule.getEndsOn();
        // 1. Calculate the actual start date for the FIRST notification
        Calendar notifCal = Calendar.getInstance(timeZone);
        notifCal.setTime(woStartOn);
        notifCal.add(Calendar.DATE, -daysBeforeNotification);
        Date notificationStart = notifCal.getTime();

        // 2. Determine if we should schedule
        boolean shouldScheduleNotification = endsOn == null || notificationStart.before(endsOn);

        if (!shouldScheduleNotification) {
            log.debug("Skipping notification scheduling for schedule {}. First trigger date {} is after endsOn date " +
                            "{}.",
                    scheduleId, notificationStart, endsOn);
            return;
        }

        ScheduleBuilder<?> notificationScheduleBuilder;
        if (schedule.getRecurrenceBasedOn() == RecurrenceBasedOn.COMPLETED_DATE) {
            notificationScheduleBuilder = SimpleScheduleBuilder.simpleSchedule().withRepeatCount(0);
        } else if (schedule.getRecurrenceType() == RecurrenceType.WEEKLY) {
            // WEEKLY needs special handling because notification days differ from WO days
            if (schedule.getDaysOfWeek() == null || schedule.getDaysOfWeek().isEmpty()) {
                throw new CustomException("Days of week are required for weekly recurrence.",
                        HttpStatus.BAD_REQUEST);
            }

            // Extract hour and minute from the notification start date
            Calendar notifTimeCal = Calendar.getInstance(timeZone);
            notifTimeCal.setTime(notificationStart);
            int notifHour = notifTimeCal.get(Calendar.HOUR_OF_DAY);
            int notifMinute = notifTimeCal.get(Calendar.MINUTE);

            // Calculate notification days by subtracting daysBeforeNotification from each WO day
            Set<Integer> notificationDays = new HashSet<>();
            for (Integer woDay : schedule.getDaysOfWeek()) {
                // Subtract the notification offset
                int notifDay = (woDay - daysBeforeNotification) % 7;
                // Handle negative wraparound (e.g., Mon-3days = Fri of previous week)
                if (notifDay < 0) {
                    notifDay += 7;
                }
                notificationDays.add(notifDay);
            }

            // Convert to Quartz cron format (Sun=1, Mon=2, ..., Sat=7)
            String notifDaysOfWeekCron = notificationDays.stream()
                    .map(d -> (d + 1) % 7 + 1)
                    .sorted()
                    .map(String::valueOf)
                    .collect(Collectors.joining(","));

            String cronExpression = String.format("0 %d %d ? * %s", notifMinute, notifHour, notifDaysOfWeekCron);
            notificationScheduleBuilder = CronScheduleBuilder.cronSchedule(cronExpression)
                    .withMisfireHandlingInstructionFireAndProceed()
                    .inTimeZone(timeZone);
        } else {
            // For DAILY, MONTHLY, YEARLY: use the same recurrence pattern as the WO
            // The different startAt() date will handle the offset
            notificationScheduleBuilder = woScheduleBuilder;
        }

        JobDetail notifJob = JobBuilder.newJob(PreventiveMaintenanceNotificationJob.class)
                .withIdentity("notif-job-" + scheduleId, "notif-group")
                .usingJobData("scheduleId", scheduleId)
                .build();

        Trigger notifTrigger = TriggerBuilder.newTrigger()
                .withIdentity("notif-trigger-" + scheduleId, "notif-group")
                .startAt(notificationStart) // Offset start date for all types
                .withSchedule(notificationScheduleBuilder)
                .endAt(endsOn)
                .build();

        scheduler.scheduleJob(notifJob, notifTrigger);
    }

    // =========================================================================================
    // CHAINING METHOD (Updated to use the shared notification method)
    // =========================================================================================

    /** The JDBC Quartz job store shares the work order and receipt transaction. */
    @Transactional(propagation = org.springframework.transaction.annotation.Propagation.MANDATORY)
    public void scheduleNextWorkOrderJobForOfflineCompletion(Long scheduleId, Date completedDate) {
        scheduleNextWorkOrderJobAfterCompletion(scheduleId, completedDate, true);
    }

    public void scheduleNextWorkOrderJobAfterCompletion(Long scheduleId, Date completedDate) {
        scheduleNextWorkOrderJobAfterCompletion(scheduleId, completedDate, false);
    }

    private void scheduleNextWorkOrderJobAfterCompletion(Long scheduleId, Date completedDate, boolean requireScheduling) {
        Optional<Schedule> scheduleOpt = scheduleRepository.findById(scheduleId);
        if (scheduleOpt.isEmpty()) return;

        Schedule schedule = scheduleOpt.get();
        PreventiveMaintenance pm = schedule.getPreventiveMaintenance();
        TimeZone timeZone = TimeZone.getTimeZone(pm.getCompany()
                .getCompanySettings().getGeneralPreferences().getTimeZone());

        // Only applies to COMPLETED_DATE schedules
        if (schedule.getRecurrenceBasedOn() != RecurrenceBasedOn.COMPLETED_DATE) return;

        // 1. Calculate the next run date based on Frequency
        Calendar cal = Calendar.getInstance(timeZone);
        cal.setTime(completedDate);

        switch (schedule.getRecurrenceType()) {
            case DAILY:
                cal.add(Calendar.DAY_OF_YEAR, schedule.getFrequency());
                break;
            case WEEKLY:
                cal.add(Calendar.WEEK_OF_YEAR, schedule.getFrequency());
                break;
            case MONTHLY:
                cal.add(Calendar.MONTH, schedule.getFrequency());
                break;
            case YEARLY:
                cal.add(Calendar.YEAR, schedule.getFrequency());
                break;
        }
        Date nextRunDate = cal.getTime();

        if (schedule.getEndsOn() != null && nextRunDate.after(schedule.getEndsOn())) {
            log.info("Not chaining schedule {}: next run {} is after endsOn {}", schedule.getId(), nextRunDate,
                    schedule.getEndsOn());
            return;
        }

        // The one-shot schedule for the chained job
        ScheduleBuilder<SimpleTrigger> oneShotSchedule = SimpleScheduleBuilder.simpleSchedule().withRepeatCount(0);

        // 2. Schedule a "One-Shot" Job for that date
        try {
            // Same keys as scheduleWorkOrder(): a schedule has at most one pending work order job, a new
            // completion replaces it, and stopScheduleJobs() removes it.
            stopScheduleJobs(schedule.getId());
            JobDetail woJob = JobBuilder.newJob(WorkOrderCreationJob.class)
                    .withIdentity("wo-job-" + schedule.getId(), "wo-group")
                    .usingJobData("scheduleId", schedule.getId())
                    .storeDurably()
                    .build();

            Trigger woTrigger = TriggerBuilder.newTrigger()
                    .withIdentity("wo-trigger-" + schedule.getId(), "wo-group")
                    .startAt(nextRunDate)
                    .withSchedule(oneShotSchedule) // Run Once
                    .build();

            scheduler.scheduleJob(woJob, woTrigger);
            log.info("Chained next schedule for Schedule ID {} at {}", schedule.getId(), nextRunDate);

            int daysBeforePMNotification = pm.getCompany()
                    .getCompanySettings().getGeneralPreferences().getDaysBeforePrevMaintNotification();

            if (daysBeforePMNotification > 0) {
                try {
                    scheduleNotificationJob(nextRunDate, oneShotSchedule, schedule,
                            daysBeforePMNotification, timeZone);
                } catch (ObjectAlreadyExistsException alreadyScheduled) {
                    if (!requireScheduling) throw alreadyScheduled;
                    // The existing schedule reminder does not block the next work order.
                    log.warn("A preventive maintenance reminder is already scheduled for {}", scheduleId);
                }
            }

        } catch (SchedulerException e) {
            log.error("Failed to chain next schedule for ID " + schedule.getId(), e);
            if (requireScheduling)
                throw new CustomException("MAINTENANCE_SCHEDULING_UNAVAILABLE", HttpStatus.SERVICE_UNAVAILABLE);
        }
    }

    public Schedule save(Schedule schedule) {
        return scheduleRepository.saveAndFlush(schedule);
    }

    public void deleteByCompanyIdAndIsDemoTrue(Long companyId) {
        scheduleRepository.deleteByPreventiveMaintenanceCompany_IdAndIsDemoTrue(companyId);
    }

    public boolean checkIfWeeklyShouldRun(Schedule schedule) {
        // Completion-based runs are already offset by the frequency; checking the week parity against
        // startsOn would skip them and, since nothing gets completed, stop the chain for good.
        if (schedule.getRecurrenceBasedOn() == RecurrenceBasedOn.COMPLETED_DATE) return true;
        if (schedule.getRecurrenceType() == RecurrenceType.WEEKLY && schedule.getFrequency() > 1) {
            String tzId = schedule.getPreventiveMaintenance()
                    .getCompany().getCompanySettings()
                    .getGeneralPreferences().getTimeZone();
            ZoneId zoneId = ZoneId.of(tzId);

            long daysSinceStart = ChronoUnit.DAYS.between(
                    schedule.getStartsOn().toInstant().atZone(zoneId).toLocalDate(),
                    new Date().toInstant().atZone(zoneId).toLocalDate()
            );
            long weeksSinceStart = daysSinceStart / 7;

            if (weeksSinceStart % schedule.getFrequency() != 0) {
                log.info("Skipping execution - not on correct week interval for schedule {}", schedule.getId());
                return false;
            }
        }
        return true;
    }

    public Collection<Schedule> findActive() {
        return scheduleRepository.findByActive();
    }

    public void disableByCompany(Long companyId) {
        scheduleRepository.updateDisabledTrueByCompanyId(companyId);
    }
}
