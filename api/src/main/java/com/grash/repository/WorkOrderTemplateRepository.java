package com.grash.repository;

import com.grash.model.WorkOrderTemplate;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface WorkOrderTemplateRepository extends JpaRepository<WorkOrderTemplate, Long> {
    List<WorkOrderTemplate> findAllByCompanyIdOrderByIdAsc(Long companyId);

    Optional<WorkOrderTemplate> findByIdAndCompanyId(Long id, Long companyId);

    boolean existsByIdAndCompanyId(Long id, Long companyId);

    long countByCompanyId(Long companyId);

    @Query("select preferences.workOrderTemplateRequired from GeneralPreferences preferences where preferences.id = :id")
    boolean isRequired(Long id);

    @Modifying
    @Query("""
            update GeneralPreferences preferences
            set preferences.workOrderTemplateRequired = :required
            where preferences.id = :id
            """)
    void updateRequirement(@Param("id") Long id, @Param("required") boolean required);
}
