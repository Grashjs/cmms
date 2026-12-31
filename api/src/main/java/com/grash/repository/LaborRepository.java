package com.grash.repository;

import com.grash.model.Labor;
import com.grash.model.enums.TimeStatus;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface LaborRepository extends JpaRepository<Labor, Long> {
    Collection<Labor> findByWorkOrder_Id(Long id);

    List<Labor> findByWorkOrder_IdAndLoggedTrueAndStatus(Long id, TimeStatus status);

    Optional<Labor> findByIdAndCompany_IdAndWorkOrder_Id(Long id, Long companyId, Long workOrderId);

    boolean existsByIdAndCompany_IdAndWorkOrder_Id(Long id, Long companyId, Long workOrderId);

    void deleteByCompany_IdAndIsDemoTrue(Long companyId);
}
