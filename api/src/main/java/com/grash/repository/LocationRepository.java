package com.grash.repository;

import com.grash.model.Location;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface LocationRepository extends JpaRepository<Location, Long>, JpaSpecificationExecutor<Location> {
    Collection<Location> findByCompany_Id(Long id);

    List<Location> findByCompany_Id(Long id, Pageable pageable);

    @EntityGraph(attributePaths = {
            "parentLocation", "image"
    })
    Page<Location> findByParentLocation_Id(Long id, Pageable pageable);

    // Keep in sync with Location.canBeViewedBy; the service checks the base view permission.
    String TREE_VISIBILITY = """
            (:viewOthers = true OR l.createdBy = :userId
                OR EXISTS (SELECT 1 FROM Location assigned JOIN assigned.workers worker
                           WHERE assigned.id = l.id AND worker.id = :userId)
                OR EXISTS (SELECT 1 FROM Location assigned JOIN assigned.teams team JOIN team.users teamUser
                           WHERE assigned.id = l.id AND teamUser.id = :userId))
            """;

    String TREE_FILTER = """
            FROM Location l WHERE l.company.id = :companyId
            AND ((:parentId = 0 AND l.parentLocation IS NULL) OR l.parentLocation.id = :parentId)
            AND
            """ + TREE_VISIBILITY;

    @EntityGraph(attributePaths = {"parentLocation", "image"})
    @Query(value = "SELECT l " + TREE_FILTER, countQuery = "SELECT COUNT(l) " + TREE_FILTER)
    Page<Location> findVisibleTreeLocations(@Param("companyId") Long companyId, @Param("parentId") Long parentId,
                                            @Param("userId") Long userId, @Param("viewOthers") boolean viewOthers,
                                            Pageable pageable);

    @Query("SELECT DISTINCT parent.id FROM Location l JOIN l.parentLocation parent " +
            "WHERE parent.id IN :ids AND l.company.id = parent.company.id AND " + TREE_VISIBILITY)
    List<Long> findParentIdsWithVisibleChildren(@Param("ids") Collection<Long> ids, @Param("userId") Long userId,
                                                @Param("viewOthers") boolean viewOthers);

    @Query("SELECT l FROM Location l " +
            "LEFT JOIN FETCH l.parentLocation " +
            "LEFT JOIN FETCH l.image " +
            "WHERE l.company.id = :companyId")
    Page<Location> findByCompanyForExport(@Param("companyId") Long companyId, Pageable pageable);

    List<Location> findByNameIgnoreCaseAndCompany_Id(String locationName, Long companyId);

    Optional<Location> findByIdAndCompany_Id(Long id, Long companyId);

    List<Location> findByIdInAndCompany_Id(List<Long> ids, Long companyId);

    @Query(value = "WITH RECURSIVE location_subtree AS (" +
            "SELECT id FROM location WHERE id IN (:locationIds) " +
            "UNION " +
            "SELECT l.id FROM location l INNER JOIN location_subtree ls ON l.parent_location_id = ls.id" +
            ") SELECT DISTINCT id FROM location_subtree", nativeQuery = true)
    List<Long> findSubtreeIds(@Param("locationIds") Collection<Long> locationIds);

    int countByParentLocation_Id(Long locationId);

    void deleteByCompany_IdAndIsDemoTrue(Long companyId);

    @Query("SELECT CASE WHEN COUNT(l) > :threshold THEN true ELSE false END " +
            "FROM Location l WHERE l.company.id = :companyId")
    boolean hasMoreThan(@Param("companyId") Long companyId, @Param("threshold") Long threshold);

    @EntityGraph(attributePaths = {
            "parentLocation", "image"
    })
    Page<Location> findByCompany_IdAndParentLocationIsNull(Long id, Pageable pageable);
        @Query(value = "WITH RECURSIVE location_tree AS (" +
            "    SELECT id FROM location WHERE id IN (:rootIds) AND company_id = :companyId " +
            // UNION (not UNION ALL): a cyclic parent chain would otherwise recurse forever
            "    UNION " +
            "    SELECT l.id FROM location l " +
            "    INNER JOIN location_tree lt ON l.parent_location_id = lt.id " +
            "    WHERE l.company_id = :companyId" +
            ") SELECT id FROM location_tree", nativeQuery = true)
    List<Long> findDescendantIdsIncludingSelf(@Param("rootIds") List<Long> rootIds, @Param("companyId") Long companyId);
}
