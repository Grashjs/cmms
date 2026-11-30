package com.grash.repository;

import com.grash.dto.UserCacheState;
import com.grash.model.User;
import com.grash.model.enums.RoleCode;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface UserRepository extends JpaRepository<User, Long>, JpaSpecificationExecutor<User> {
    List<User> findByRole_IdAndRole_CodeAndCompany_Id(Long roleId, RoleCode code, Long companyId);

    boolean existsByRole_IdAndRole_CodeAndCompany_IdNot(Long roleId, RoleCode code, Long companyId);

    boolean existsByRole_IdAndRole_CodeAndCompany_IdAndOwnsCompanyTrue(Long roleId, RoleCode code, Long companyId);

    @Query("""
            SELECT new com.grash.dto.UserCacheState(u.email, u.updatedAt, u.sessionInvalidatedAt,
                u.enabled, u.enabledInSubscription, u.ownsCompany, r.id, r.version, c.id, c.updatedAt,
                s.id, s.updatedAt, p.id, p.version)
            FROM User u JOIN u.role r JOIN u.company c LEFT JOIN c.subscription s LEFT JOIN s.subscriptionPlan p
            WHERE u.id = :id
            """)
    Optional<UserCacheState> findCacheState(@Param("id") Long id);

    boolean existsByUsername(String username);

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    Optional<User> findByEmailIgnoreCase(String email);

    @Transactional
    void deleteByUsername(String username);

    boolean existsByEmailIgnoreCase(String email);

    Collection<User> findByCompany_Id(Long id);

    long countByCompany_IdAndEnabledTrueAndEnabledInSubscriptionTrueAndRole_PaidTrue(Long companyId);

    long countByCompany_IdAndEnabledInSubscriptionTrueAndRole_PaidTrue(Long companyId);

    @Query("select u from User u where u.company.id=:id and u.ownsCompany=true")
    Optional<User> findCompanyOwner(@Param("id") Long id);

    Collection<User> findByLocation_Id(Long id);

    Optional<User> findByEmailIgnoreCaseAndCompany_Id(String email, Long companyId);

    Optional<User> findByIdAndCompany_Id(Long id, Long companyId);

    @Query("select u from User u where u.company.id=:id and u.role.code not in :roleCodes")
    Collection<User> findWorkersByCompany(@Param("id") Long id, @Param("roleCodes") List<RoleCode> roleCodes);

    @Query("select u from User u where u.createdViaSso=true and lower(u.email) like concat('%@',lower" +
            "(:emailDomain))")
    List<User> findBySSOCompany(@Param("emailDomain") String emailDomain);

    @Query(value = "SELECT EXISTS(SELECT 1 FROM own_user RIGHT JOIN company" +
            " ON own_user.company_id = company.id RIGHT JOIN role ON own_user.role_id = role.id" +
            " WHERE own_user.enabled AND role.paid=true AND " +
            "role.role_type!=0 AND " +
            "company.demo=false OFFSET :threshold LIMIT 1)", nativeQuery = true)
    boolean hasMorePaidUsersThan(@Param("threshold") int threshold);

    List<User> findByIdInAndCompany_Id(Collection<Long> longs, Long id);

    Optional<User> findBySsoProviderIdAndSsoProvider(String ldapId, String provider);
}
