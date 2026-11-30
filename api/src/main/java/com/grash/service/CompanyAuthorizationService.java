package com.grash.service;

import com.grash.dto.RolePatchDTO;
import com.grash.exception.CustomException;
import com.grash.model.*;
import com.grash.model.enums.*;
import com.grash.repository.*;
import com.grash.utils.Helper;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.*;

/** The common authorization boundary for company people, roles and invitation services. */
@Service
@RequiredArgsConstructor
public class CompanyAuthorizationService {
    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final CompanyRepository companyRepository;
    private final UserInvitationRepository userInvitationRepository;
    private final RefreshTokenRepository refreshTokenRepository;
    private final CacheService cacheService;
    private final EntityManager em;

    public User currentActor() {
        return Helper.getCurrentUser();
    }

    /** All management writes and invitation acceptance take this lock before changing any rows.
     * Reload under the lock: a principal or a cached Role is never an authorization snapshot. */
    public User actor(User supplied) {
        if (supplied == null || supplied.getId() == null) throw denied("Authentication required");
        Long companyId = supplied.getCompany().getId();
        lockCompany(companyId);
        User actor = userRepository.findByIdAndCompany_Id(supplied.getId(), companyId)
                .orElseThrow(() -> denied("Account unavailable"));
        refresh(actor);
        refresh(actor.getRole());
        assertActor(actor);
        return actor;
    }

    public void lockCompany(Long id) {
        if (id == null || companyRepository.lockAuthorization(id).isEmpty()) throw denied("Company unavailable");
    }

    public Role role(Long roleId) {
        if (roleId == null) throw denied("Role unavailable");
        Role role = roleRepository.findById(roleId).orElseThrow(() -> new CustomException("Role unavailable", HttpStatus.NOT_FOUND));
        refresh(role);
        return role;
    }

    public User target(Long id, User actor) {
        User target = userRepository.findByIdAndCompany_Id(id, actor.getCompany().getId())
                .orElseThrow(() -> new CustomException("User not found in your company", HttpStatus.NOT_FOUND));
        refresh(target);
        if (id.equals(actor.getId()) || !Objects.equals(target.getRole().getId(), actor.getRole().getId()))
            refresh(target.getRole());
        return target;
    }

    private void refresh(Object entity) {
        // Lazy/eager loading does not replace refreshing an entity already held in
        // the persistence context before we acquired the company's write lock.
        if (entity != null && em.contains(entity)) em.refresh(entity);
    }

    public void assertActor(User actor) {
        if (actor == null || actor.getId() == null || !actor.isEnabled() || !actor.isEnabledInSubscription()
                || !roleInCompany(actor.getRole(), actor.getCompany()))
            throw denied("An active company account is required");
    }

    public boolean roleInCompany(Role role, Company company) {
        if (role == null || role.getRoleType() != RoleType.ROLE_CLIENT || role.getCode() == null
                || company == null || company.getId() == null) return false;
        if (role.getCompanySettings() == null) {
            // USER_CREATED with a missing tenant is never a global role.
            return EnumSet.of(RoleCode.ADMIN, RoleCode.LIMITED_ADMIN, RoleCode.TECHNICIAN,
                    RoleCode.LIMITED_TECHNICIAN, RoleCode.VIEW_ONLY, RoleCode.REQUESTER).contains(role.getCode());
        }
        return role.getCode() == RoleCode.USER_CREATED
                && company.getCompanySettings() != null && company.getCompanySettings().getId() != null
                && role.belongsToCompany(company)
                && role.getCompanySettings().getCompany() != null
                && Objects.equals(company.getId(), role.getCompanySettings().getCompany().getId());
    }

    public void assertCanGrant(User actor, Role role) {
        assertActor(actor);
        assertGrantWithinCompany(actor, role);
    }

    private void assertGrantWithinCompany(User actor, Role role) {
        if (!roleInCompany(role, actor.getCompany())) throw denied("This role is not available in your company");
        if (!dominates(actor.getRole(), role)) throw denied("You cannot grant or manage privileges you do not have");
    }

    public boolean dominates(Role owned, Role requested) {
        if (owned == null || requested == null || owned.getRoleType() != RoleType.ROLE_CLIENT
                || requested.getRoleType() != RoleType.ROLE_CLIENT) return false;
        return contains(owned.getCreatePermissions(), requested.getCreatePermissions())
                && contains(owned.getViewPermissions(), requested.getViewPermissions())
                && contains(owned.getViewOtherPermissions(), requested.getViewOtherPermissions())
                && contains(owned.getEditOtherPermissions(), requested.getEditOtherPermissions())
                && contains(owned.getDeleteOtherPermissions(), requested.getDeleteOtherPermissions())
                && implicitPrivileges(owned).containsAll(implicitPrivileges(requested));
    }

    private boolean contains(Collection<PermissionEntity> owned, Collection<PermissionEntity> requested) {
        return owned != null && requested != null && owned.containsAll(requested);
    }

    private Set<String> implicitPrivileges(Role role) {
        Set<String> result = new HashSet<>();
        // RequestService approves/rejects requests for LIMITED_ADMIN even without SETTINGS.
        if (role.getCode() == RoleCode.LIMITED_ADMIN
                || (role.getViewPermissions() != null && role.getViewPermissions().contains(PermissionEntity.SETTINGS)))
            result.add("REVIEW_REQUESTS");
        if (role.getCode() == RoleCode.ADMIN) result.add("ACCOUNT_ADMINISTRATION");
        return result;
    }

    public void assertInviteOperation(User actor) {
        assertActor(actor);
        require(actor.getRole().getCreatePermissions(), PermissionEntity.PEOPLE_AND_TEAMS);
    }

    public void assertCanInvite(User actor, Role role) {
        assertInviteOperation(actor);
        assertGrantWithinCompany(actor, role);
    }

    public void assertCanManage(User actor, User target) {
        assertActor(actor);
        require(actor.getRole().getEditOtherPermissions(), PermissionEntity.PEOPLE_AND_TEAMS);
        assertManageableTarget(actor, target);
    }

    public void assertCanDelete(User actor, User target) {
        assertActor(actor);
        assertManageableTarget(actor, target);
        // Keep voluntary account deletion separate from managing other members.
        if (!Objects.equals(actor.getId(), target.getId()))
            require(actor.getRole().getDeleteOtherPermissions(), PermissionEntity.PEOPLE_AND_TEAMS);
    }

    private void assertManageableTarget(User actor, User target) {
        if (target == null || !Objects.equals(actor.getCompany().getId(), target.getCompany().getId()))
            throw denied("User not found in your company");
        if (target.isOwnsCompany() && !Objects.equals(actor.getId(), target.getId()))
            throw denied("Only the company owner can change this account");
        assertGrantWithinCompany(actor, target.getRole());
    }

    public void assertCanChangeRole(User actor, User target, Role requested) {
        assertCanManage(actor, target);
        if (Objects.equals(actor.getId(), target.getId())) throw denied("You cannot change your own role");
        assertGrantWithinCompany(actor, requested);
    }

    public void assertCanChangePassword(User actor, User target) {
        if (actor != null && target != null && Objects.equals(actor.getId(), target.getId())) {
            assertActor(actor);
            return;
        }
        assertCanManage(actor, target);
        if (!implicitPrivileges(actor.getRole()).contains("ACCOUNT_ADMINISTRATION"))
            throw denied("Only a company administrator can change another user's password. Use account recovery instead.");
    }

    public void assertCanEditProfile(User actor, User target) {
        assertActor(actor);
        if (!target.canBeEditedBy(actor)) throw denied("You cannot edit this profile");
    }

    public void assertRoleOperation(User actor, String operation) {
        assertActor(actor);
        require(actor.getRole().getViewPermissions(), PermissionEntity.SETTINGS);
        require(switch (operation) {
            case "create" -> actor.getRole().getCreatePermissions();
            case "delete" -> actor.getRole().getDeleteOtherPermissions();
            default -> actor.getRole().getEditOtherPermissions();
        }, PermissionEntity.SETTINGS);
    }

    public void assertCanEditRole(User actor, Role current, String operation) {
        assertRoleOperation(actor, operation);
        assertGrantWithinCompany(actor, current);
        if (current.getCode() != RoleCode.USER_CREATED || !current.belongsOnlyToCompany(actor.getCompany()))
            throw denied("Only custom roles belonging to your company can be changed");
        if (Objects.equals(actor.getRole().getId(), current.getId()))
            throw denied("You cannot change your own role's permissions");
        Long companyId = actor.getCompany().getId();
        if (userRepository.existsByRole_IdAndRole_CodeAndCompany_IdNot(current.getId(), RoleCode.USER_CREATED, companyId))
            throw denied("This role has an inconsistent company assignment. An administrator must review it.");
        if (userRepository.existsByRole_IdAndRole_CodeAndCompany_IdAndOwnsCompanyTrue(current.getId(), RoleCode.USER_CREATED, companyId))
            throw denied("The company owner's role cannot be changed by another member");
    }

    /** The existing role is validated first; a patch may change only the permissions it supplies. */
    public void assertCanGrantPermissions(Role owned, RolePatchDTO patch) {
        assertCanGrant(patch.getCreatePermissions(), owned.getCreatePermissions());
        assertCanGrant(patch.getViewPermissions(), owned.getViewPermissions());
        assertCanGrant(patch.getViewOtherPermissions(), owned.getViewOtherPermissions());
        assertCanGrant(patch.getEditOtherPermissions(), owned.getEditOtherPermissions());
        assertCanGrant(patch.getDeleteOtherPermissions(), owned.getDeleteOtherPermissions());
    }

    private void assertCanGrant(Collection<PermissionEntity> requested, Collection<PermissionEntity> owned) {
        if (requested != null && !contains(owned, requested))
            throw denied("Cannot grant permissions you don't have");
    }

    private void require(Collection<PermissionEntity> permissions, PermissionEntity entity) {
        if (permissions == null || !permissions.contains(entity)) throw denied("You do not have permission for this operation");
    }

    /** Permanent revocation prevents a withdrawn-then-restored grant from reviving an old link. */
    public User authorizationChanged(User user) {
        user.setSessionInvalidatedAt(new Date());
        userInvitationRepository.revokeByIssuer(user.getId(), new Date());
        refreshTokenRepository.revokeAllByUser(user.getId());
        userRepository.save(user);
        evictAfterCommit(user.getEmail());
        return user;
    }

    public void roleChanged(Role role) {
        userInvitationRepository.revokeByRole(role.getId(), new Date());
        userRepository.findByRole_IdAndRole_CodeAndCompany_Id(role.getId(), RoleCode.USER_CREATED,
                role.getCompanySettings().getCompany().getId()).forEach(this::authorizationChanged);
    }

    public void evictAfterCommit(String email) {
        cacheService.evictUserFromCache(email);
        if (TransactionSynchronizationManager.isSynchronizationActive())
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { cacheService.evictUserFromCache(email); }
            });
    }

    /** Canonical snapshot includes all five sets, implicit code privileges and tenant scope. */
    public String fingerprint(Role role) {
        StringBuilder value = new StringBuilder("v1|").append(role.getId()).append('|')
                .append(role.getRoleType()).append('|').append(role.getCode()).append('|')
                .append(role.getCompanySettings() == null ? "global" : role.getCompanySettings().getId());
        for (Collection<PermissionEntity> set : Arrays.asList(role.getCreatePermissions(), role.getViewPermissions(),
                role.getViewOtherPermissions(), role.getEditOtherPermissions(), role.getDeleteOtherPermissions()))
            value.append('|').append(set == null ? "invalid" : set.stream().map(Enum::name).sorted().toList());
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    private CustomException denied(String message) { return new CustomException(message, HttpStatus.FORBIDDEN); }
}
