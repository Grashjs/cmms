package com.grash.repository;

import com.grash.model.SavedWorkOrderView;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface SavedWorkOrderViewRepository extends JpaRepository<SavedWorkOrderView, Long> {
    List<SavedWorkOrderView> findAllByUserIdAndCompanyIdOrderByNameAscIdAsc(Long userId, Long companyId);

    Optional<SavedWorkOrderView> findByIdAndUserIdAndCompanyId(Long id, Long userId, Long companyId);
}
