package com.grash.service;

import com.grash.model.Subscription;
import com.grash.model.User;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.RoleType;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class MobileOfflineAccessService {
    private final EntityManager em;
    private final LicenseService licenseService;

    @Value("${cloud-version}")
    private boolean cloudVersion;

    public Optional<Instant> authorizationExpiry(User user, Instant now) {
        if (!user.isEnabled() || user.getCompany() == null || user.getRole() == null
                || user.getRole().getRoleType() != RoleType.ROLE_CLIENT) return Optional.empty();

        Instant maxExpiry = now.plus(Duration.ofDays(30));
        if (!cloudVersion) {
            return licenseService.hasProfessionalOrBusinessLicense(now) ? Optional.of(maxExpiry) : Optional.empty();
        }

        Subscription subscription = user.getCompany().getSubscription();
        if (subscription == null || subscription.getSubscriptionPlan() == null
                || (subscription.getStartsOn() != null && subscription.getStartsOn().toInstant().isAfter(now)))
            return Optional.empty();

        String plan = subscription.getSubscriptionPlan().getCode();
        boolean business = "BUSINESS".equals(plan);
        // Paddle updates the active plan when a paid subscription changes or is paused.
        if (subscription.isActivated() && (business || "PROFESSIONAL".equals(plan))) return Optional.of(maxExpiry);
        if (!business || subscription.getPaddleSubscriptionId() != null || subscription.getEndsOn() == null)
            return Optional.empty();

        Instant trialExpiry = subscription.getEndsOn().toInstant();
        if (!trialExpiry.isAfter(now)) return Optional.empty();
        return Optional.of(trialExpiry.isBefore(maxExpiry) ? trialExpiry : maxExpiry);
    }

    /** Work-order rules evaluated without loading unbounded team memberships. */
    public boolean canView(long id, User user) {
        Object[] owner = owner(id, user);
        if (owner == null) return false;
        if (Objects.equals(owner[1], user.getId())) return true; // Requester of the parent request.
        return user.getRole().getViewPermissions().contains(PermissionEntity.WORK_ORDERS)
                && (user.getRole().getViewOtherPermissions().contains(PermissionEntity.WORK_ORDERS)
                || Objects.equals(owner[0], user.getId()) || assigned(id, user.getId()));
    }

    public boolean canEdit(long id, User user) {
        Object[] owner = owner(id, user);
        return owner != null && (user.getRole().getEditOtherPermissions().contains(PermissionEntity.WORK_ORDERS)
                || Objects.equals(owner[0], user.getId()) || assigned(id, user.getId()));
    }

    public boolean existsInCompany(long id, User user) { return owner(id, user) != null; }

    public Set<Long> visibleAssetIds(Set<Long> ids, User user) {
        if (ids.isEmpty() || !user.getRole().getViewPermissions().contains(PermissionEntity.ASSETS))
            return Set.of();
        return Set.copyOf(em.createQuery("""
                select a.id from Asset a left join a.primaryUser primaryUser
                where a.id in :ids and a.company.id = :company
                and (:viewOthers = true or a.createdBy = :user or primaryUser.id = :user
                or exists (select 1 from Asset direct join direct.assignedTo u where direct.id = a.id and u.id = :user)
                or exists (select 1 from Asset byTeam join byTeam.teams team join team.users u
                           where byTeam.id = a.id and u.id = :user))
                """, Long.class)
                .setParameter("ids", ids).setParameter("company", user.getCompany().getId())
                .setParameter("user", user.getId())
                .setParameter("viewOthers", user.getRole().getViewOtherPermissions().contains(PermissionEntity.ASSETS))
                .getResultList());
    }

    private Object[] owner(long id, User user) {
        List<Object[]> rows = em.createQuery("""
                select w.createdBy, r.createdBy from WorkOrder w left join w.parentRequest r
                where w.id = :id and w.company.id = :company
                """, Object[].class).setParameter("id", id).setParameter("company", user.getCompany().getId())
                .setMaxResults(1).getResultList();
        return rows.isEmpty() ? null : rows.get(0);
    }

    private boolean assigned(long id, long userId) {
        return count("select count(w) from WorkOrder w where w.id = :id and w.primaryUser.id = :user", id, userId) > 0
                || count("select count(w) from WorkOrder w join w.assignedTo u where w.id = :id and u.id = :user", id, userId) > 0
                || count("select count(w) from WorkOrder w join w.team.users u where w.id = :id and u.id = :user", id, userId) > 0;
    }

    private long count(String query, long id, long user) {
        return em.createQuery(query, Long.class).setParameter("id", id).setParameter("user", user).getSingleResult();
    }
}
