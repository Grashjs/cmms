package com.grash.repository;

import com.grash.model.CustomSequence;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;

import java.util.Optional;

@Repository
public interface CustomSequenceRepository extends JpaRepository<CustomSequence, Long> {
    Optional<CustomSequence> findByCompanyId(Long companyId);

    /** Locks the row: two concurrent creations would otherwise take the same number. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from CustomSequence s where s.company.id = :companyId")
    Optional<CustomSequence> findForUpdate(@Param("companyId") Long companyId);
}
