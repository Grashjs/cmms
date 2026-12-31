package com.grash.repository;

import com.grash.model.Asset;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.security.core.parameters.P;

import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Optional;

public interface AssetRepository extends JpaRepository<Asset, Long>, JpaSpecificationExecutor<Asset> {
    List<Asset> findByCompany_Id(Long id);

    List<Asset> findByCompany_Id(Long id, Sort sort);

    @EntityGraph(attributePaths = {
            "parentAsset", "location", "category", "primaryUser", "image", "deprecation"
    })
    Page<Asset> findByCompany_IdAndParentAssetIsNull(Long id, Pageable pageable);

    @EntityGraph(attributePaths = {
            "parentAsset", "location", "category", "primaryUser", "image", "deprecation"
    })
    Page<Asset> findByParentAsset_Id(Long id, Pageable pageable);

    // Keep in sync with Asset.canBeViewedBy; the service checks the base view permission.
    String TREE_VISIBILITY = """
            (:viewOthers = true OR a.createdBy = :userId OR a.primaryUser.id = :userId
                OR EXISTS (SELECT 1 FROM Asset assigned JOIN assigned.assignedTo assignee
                           WHERE assigned.id = a.id AND assignee.id = :userId)
                OR EXISTS (SELECT 1 FROM Asset assigned JOIN assigned.teams team JOIN team.users teamUser
                           WHERE assigned.id = a.id AND teamUser.id = :userId))
            """;

    String TREE_FILTER = """
            FROM Asset a WHERE a.company.id = :companyId
            AND ((:parentId = 0 AND a.parentAsset IS NULL) OR a.parentAsset.id = :parentId)
            AND
            """ + TREE_VISIBILITY;

    @EntityGraph(attributePaths = {
            "parentAsset", "location", "category", "primaryUser", "image", "deprecation"
    })
    @Query(value = "SELECT a " + TREE_FILTER, countQuery = "SELECT COUNT(a) " + TREE_FILTER)
    Page<Asset> findVisibleTreeAssets(@Param("companyId") Long companyId, @Param("parentId") Long parentId,
                                      @Param("userId") Long userId, @Param("viewOthers") boolean viewOthers,
                                      Pageable pageable);

    @Query("SELECT DISTINCT parent.id FROM Asset a JOIN a.parentAsset parent " +
            "WHERE parent.id IN :ids AND a.company.id = parent.company.id AND " + TREE_VISIBILITY)
    List<Long> findParentIdsWithVisibleChildren(@Param("ids") Collection<Long> ids, @Param("userId") Long userId,
                                                 @Param("viewOthers") boolean viewOthers);

    Integer countByParentAsset_Id(Long id);

    @Query("SELECT DISTINCT a.parentAsset.id FROM Asset a WHERE a.parentAsset.id IN :ids")
    List<Long> findParentIdsWithChildren(@Param("ids") Collection<Long> ids);

    List<Asset> findByLocation_Id(Long id);

    List<Asset> findByNameIgnoreCaseAndCompany_Id(String assetName, Long companyId);

    Optional<Asset> findByIdAndCompany_Id(Long id, Long companyId);

    List<Asset> findByIdInAndCompany_Id(List<Long> ids, Long companyId);

    Optional<Asset> findByNfcIdAndCompany_Id(String nfcId, Long companyId);

    Optional<Asset> findByBarCodeAndCompany_Id(String data, Long id);

    @Query("SELECT a FROM Asset a " +
            "LEFT JOIN FETCH a.location " +
            "LEFT JOIN FETCH a.parentAsset " +
            "LEFT JOIN FETCH a.category " +
            "LEFT JOIN FETCH a.primaryUser " +
            "LEFT JOIN FETCH a.deprecation " +
            "LEFT JOIN FETCH a.image " +
            "WHERE a.company.id = :companyId")
    Page<Asset> findByCompanyForExport(@Param("companyId") Long companyId, Pageable pageable);

    List<Asset> findByCompany_IdAndCreatedAtBefore(Long id, Date date);

    void deleteByCompany_IdAndIsDemoTrue(Long companyId);

    @Query("SELECT CASE WHEN COUNT(a) > :threshold THEN true ELSE false END " +
            "FROM Asset a WHERE a.company.id = :companyId")
    boolean hasMoreThan(@Param("companyId") Long companyId, @Param("threshold") Long threshold);

    @Query(value = "SELECT COALESCE(SUM(a.acquisition_cost), 0) FROM asset a WHERE a.company_id = :companyId AND a" +
            ".created_at < :end AND a.acquisition_cost IS NOT NULL", nativeQuery = true)
    double getTotalAcquisitionCost(@Param("companyId") Long companyId, @Param("end") Date end);

    List<Asset> findByLocation_IdAndCompany_Id(Long locationId, Long companyId);
}

