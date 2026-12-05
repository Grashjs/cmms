package com.grash.repository;

import com.grash.model.Meter;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface MeterRepository extends JpaRepository<Meter, Long>, JpaSpecificationExecutor<Meter> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT m FROM Meter m WHERE m.id = :id")
    Optional<Meter> findByIdForUpdate(@Param("id") Long id);

    Collection<Meter> findByCompany_Id(Long id);

    Collection<Meter> findByAsset_Id(Long id);

    @Query("SELECT m FROM Meter m " +
            "LEFT JOIN FETCH m.meterCategory " +
            "LEFT JOIN FETCH m.image " +
            "LEFT JOIN FETCH m.location " +
            "LEFT JOIN FETCH m.asset " +
            "WHERE m.company.id = :companyId")
    Page<Meter> findByCompanyForExport(@Param("companyId") Long companyId, Pageable pageable);

    Optional<Meter> findByIdAndCompany_Id(Long id, Long companyId);

    List<Meter> findByIdInAndCompany_Id(List<Long> ids, Long companyId);

    void deleteByCompany_IdAndIsDemoTrue(Long companyId);

    @Query("SELECT CASE WHEN COUNT(m) > :threshold THEN true ELSE false END " +
            "FROM Meter m WHERE m.company.id = :companyId")
    boolean hasMoreThan(@Param("companyId") Long companyId, @Param("threshold") Long threshold);
}
