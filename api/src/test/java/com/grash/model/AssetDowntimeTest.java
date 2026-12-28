package com.grash.model;

import com.grash.dto.DateRange;
import org.junit.jupiter.api.Test;

import java.util.Date;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;

class AssetDowntimeTest {

    @Test
    void longDowntime_endsAfterItStartsAndCountsInFull() {
        Date start = new Date(TimeUnit.DAYS.toMillis(20_000));
        AssetDowntime downtime = new AssetDowntime();
        downtime.setStartsOn(start);
        downtime.setDuration(TimeUnit.DAYS.toSeconds(30));

        assertEquals(new Date(start.getTime() + TimeUnit.DAYS.toMillis(30)), downtime.getEndsOn());

        DateRange dateRange = new DateRange();
        dateRange.setStart(new Date(start.getTime() - TimeUnit.DAYS.toMillis(10)));
        dateRange.setEnd(new Date(start.getTime() + TimeUnit.DAYS.toMillis(60)));
        assertEquals(TimeUnit.DAYS.toSeconds(30), downtime.getDateRangeDuration(dateRange));
    }
}
