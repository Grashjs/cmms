package com.grash.dto;

import com.grash.model.User;

import java.util.Date;

/** Scalar state used to validate a locally cached user against committed database state. */
public record UserCacheState(String email, Date userUpdatedAt, Date sessionInvalidatedAt,
                             boolean enabled, boolean enabledInSubscription, boolean ownsCompany,
                             Long roleId, Long roleVersion, Long companyId, Date companyUpdatedAt,
                             Long subscriptionId, Date subscriptionUpdatedAt, Long planId, Long planVersion) {

    public UserCacheState {
        userUpdatedAt = copy(userUpdatedAt);
        sessionInvalidatedAt = copy(sessionInvalidatedAt);
        companyUpdatedAt = copy(companyUpdatedAt);
        subscriptionUpdatedAt = copy(subscriptionUpdatedAt);
    }

    public static UserCacheState of(User user) {
        var company = user.getCompany();
        var role = user.getRole();
        var subscription = company.getSubscription();
        var plan = subscription == null ? null : subscription.getSubscriptionPlan();
        return new UserCacheState(user.getEmail(), user.getUpdatedAt(), user.getSessionInvalidatedAt(),
                user.isEnabled(), user.isEnabledInSubscription(), user.isOwnsCompany(),
                role.getId(), role.getVersion(), company.getId(), company.getUpdatedAt(),
                subscription == null ? null : subscription.getId(), subscription == null ? null : subscription.getUpdatedAt(),
                plan == null ? null : plan.getId(), plan == null ? null : plan.getVersion());
    }

    // Hibernate can return java.sql.Timestamp for a date in a projection. Compare at
    // the same precision as the entity's Date fields, not via Timestamp.equals(Date).
    private static Date copy(Date date) { return date == null ? null : new Date(date.getTime()); }
}
