package com.grash.model;

import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.Date;
import java.util.List;

import static org.junit.jupiter.api.Assertions.assertEquals;

class LaborTest {

    private static Labor labor(long startSeconds, long durationSeconds) {
        Labor labor = new Labor();
        labor.setStartedAt(new Date(startSeconds * 1000));
        labor.setDuration(durationSeconds);
        return labor;
    }

    @Test
    void laborContainedInAnotherOneAddsNothing() {
        // 0-100, 10-20 (contained), 50-120 (20 seconds beyond the first one)
        List<Labor> labors = new ArrayList<>(List.of(labor(0, 100), labor(10, 10), labor(50, 70)));

        assertEquals(120, Labor.getTotalWorkDuration(labors));
    }
}
