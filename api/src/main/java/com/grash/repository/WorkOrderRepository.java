package com.grash.repository;

import com.grash.model.WorkOrder;
import com.grash.model.enums.Priority;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Optional;

public interface WorkOrderRepository extends JpaRepository<WorkOrder, Long>, JpaSpecificationExecutor<WorkOrder> {
    @Query("select wo from WorkOrder wo where wo.company.id = :companyId and wo.id in :ids order by wo.id")
    List<WorkOrder> findLinkedCandidates(@Param("ids") List<Long> ids, @Param("companyId") Long companyId);

    @Query(value = "select id from work_order where id = :woId and company_id = :companyId for key share", nativeQuery = true)
    List<Long> lockForPurchaseOrderLink(@Param("woId") Long woId, @Param("companyId") Long companyId);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("select w from WorkOrder w where w.id = :id and w.company.id = :companyId")
    Optional<WorkOrder> findForUpdate(@Param("id") Long id, @Param("companyId") Long companyId);

    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @Query("select w from WorkOrder w where w.id in :ids and w.company.id = :companyId order by w.id")
    List<WorkOrder> findAllForUpdate(@Param("ids") List<Long> ids, @Param("companyId") Long companyId);

    interface ClosurePresence {
        boolean getHasFiles();
        boolean getHasUnansweredTasks();
        boolean getHasTime();
        boolean getHasParts();
        boolean getHasCosts();
    }

    /** One database snapshot for the existing closure predicates, not a lock on future edits. */
    @Query(value = """
            select (exists(select 1 from work_order_files f where f.work_order_id = :id)
                       or exists(select 1 from comment c join comment_files f on f.comment_id = c.id where c.work_order_id = :id)) as "hasFiles",
                   exists(select 1 from task t where t.work_order_id = :id and (t.value is null or t.value = '')) as "hasUnansweredTasks",
                   exists(select 1 from labor l where l.work_order_id = :id and l.duration > 0) as "hasTime",
                   exists(select 1 from part_quantity p where p.work_order_id = :id) as "hasParts",
                   exists(select 1 from additional_cost c where c.work_order_id = :id) as "hasCosts"
            """, nativeQuery = true)
    ClosurePresence closurePresence(@Param("id") Long id);

    /**
     * Analytics filters for native queries on {@code work_order wo}. Each parameter holds the selected ids (priority
     * ordinals for {@code priorities}), or only {@code AnalyticsFilter.NOT_FILTERED} (-1) when that dimension is not
     * filtered, which also avoids an empty {@code IN ()}. Build them with {@code AnalyticsFilter#*Param()}.
     */
    String ANALYTICS_FILTER = """
              AND (-1 IN (:locationIds) OR wo.location_id IN (:locationIds))
              AND (-1 IN (:teamIds) OR wo.team_id IN (:teamIds))
              AND (-1 IN (:categoryIds) OR wo.category_id IN (:categoryIds))
              AND (-1 IN (:priorities) OR wo.priority IN (:priorities))
              AND (-1 IN (:assetCategoryIds) OR EXISTS (
                SELECT 1 FROM asset fa WHERE fa.id = wo.asset_id AND fa.category_id IN (:assetCategoryIds)))
            """;

    Collection<WorkOrder> findByCompany_Id(Long id);

    @Query("SELECT w FROM WorkOrder w " +
            "LEFT JOIN FETCH w.asset " +
            "LEFT JOIN FETCH w.location " +
            "LEFT JOIN FETCH w.assignedTo " +
            "LEFT JOIN FETCH w.completedBy " +
            "LEFT JOIN FETCH w.parentPreventiveMaintenance " +
            "WHERE w.company.id = :companyId")
    Page<WorkOrder> findByCompanyForExport(@Param("companyId") Long companyId, Pageable pageable);

    Collection<WorkOrder> findByIdInAndCompany_Id(List<Long> ids, Long companyId);

    Collection<WorkOrder> findByAsset_Id(Long id);

    Collection<WorkOrder> findByLocation_Id(Long id);

    Page<WorkOrder> findByParentPreventiveMaintenance_Id(Long id, Pageable pageable);


    Collection<WorkOrder> findByCompletedBy_Id(Long id);

    Collection<WorkOrder> findByCompletedOnBetweenAndCompany_Id(Date date1, Date date2, Long id);

    Collection<WorkOrder> findByCreatedBy(Long id);

    Collection<WorkOrder> findByDueDateBetweenAndCompany_Id(Date date1, Date date2, Long id);


    Optional<WorkOrder> findByIdAndCompany_Id(Long id, Long companyId);

    Collection<WorkOrder> findByCreatedByAndCreatedAtBetween(Long id, Date date1, Date date2);

    Collection<WorkOrder> findByCompletedBy_IdAndCreatedAtBetween(Long id, Date date1, Date date2);

    @Query("SELECT DISTINCT wo FROM WorkOrder wo " +
            "LEFT JOIN wo.assignedTo assigned " +
            "LEFT JOIN wo.team team " +
            "WHERE wo.primaryUser.id = :id " +
            "OR assigned.id = :id " +
            "OR :id IN (SELECT user.id FROM team.users user)")
    Collection<WorkOrder> findByAssignedToUser(@Param("id") Long id);

    @Query("SELECT DISTINCT wo FROM WorkOrder wo " +
            "LEFT JOIN wo.assignedTo assigned " +
            "LEFT JOIN wo.team team " +
            "WHERE (wo.primaryUser.id = :id " +
            "OR assigned.id = :id " +
            "OR :id IN (SELECT user.id FROM team.users user)) AND wo.createdAt between :start and :end")
    Collection<WorkOrder> findByAssignedToUserAndCreatedAtBetween(@Param("id") Long id, @Param("start") Date start,
                                                                  @Param("end") Date end);

    Collection<WorkOrder> findByAsset_IdAndCreatedAtBetween(Long id, Date start, Date end);

    Collection<WorkOrder> findByCompany_IdAndCreatedAtBetween(Long id, Date start, Date end);

    /**
     * Work orders that may have been open at some point of [start, end]: created before the end and not completed
     * before the start. Archived work orders are left out (they are not part of the backlog).
     */
    @Query("SELECT wo FROM WorkOrder wo WHERE wo.company.id = :companyId AND wo.archived = false " +
            "AND wo.createdAt <= :end " +
            "AND (wo.status <> com.grash.model.enums.Status.COMPLETE OR wo.completedOn >= :start)")
    Collection<WorkOrder> findOpenDuring(@Param("companyId") Long companyId,
                                         @Param("start") Date start,
                                         @Param("end") Date end);

    Collection<WorkOrder> findByCompany_IdAndParentPreventiveMaintenanceIsNotNullAndDueDateBetween(Long companyId,
                                                                                                  Date start,
                                                                                                  Date end);

    Collection<WorkOrder> findByPriorityAndCompany_IdAndCreatedAtBetween(Priority priority, Long companyId,
                                                                         Date start, Date end);

    Collection<WorkOrder> findByCategory_IdAndCreatedAtBetween(Long id, Date start, Date end);

    void deleteByCompany_IdAndIsDemoTrue(Long companyId);

    @Query(value = """
            SELECT a.id, a.name, COUNT(wo.id) AS cnt,
                   COALESCE(AVG(EXTRACT(EPOCH FROM (CURRENT_TIMESTAMP - wo.created_at)) / 86400), 0) AS avg_age
            FROM work_order wo
            INNER JOIN asset a ON wo.asset_id = a.id
            WHERE wo.company_id = :companyId
              AND wo.created_at BETWEEN :start AND :end
              AND wo.status != 3
            """ + ANALYTICS_FILTER + """
            GROUP BY a.id, a.name
            ORDER BY cnt DESC
            LIMIT :limit
            """, nativeQuery = true)
    List<Object[]> findTopNAssetsByIncompleteWO(@Param("companyId") Long companyId,
                                                @Param("start") Date start,
                                                @Param("end") Date end,
                                                @Param("limit") int limit,
                                                @Param("locationIds") Collection<Long> locationIds,
                                                @Param("assetCategoryIds") Collection<Long> assetCategoryIds,
                                                @Param("teamIds") Collection<Long> teamIds,
                                                @Param("categoryIds") Collection<Long> categoryIds,
                                                @Param("priorities") Collection<Integer> priorities);

    @Query(value = """
            WITH wo_agg AS (
              SELECT
                wo.asset_id,
                COALESCE(labor_stats.total_labor_time, 0) AS labor_time,
                COALESCE(labor_stats.total_labor_cost, 0) AS labor_cost,
                COALESCE(part_stats.total_part_cost, 0) AS part_cost,
                COALESCE(add_stats.total_additional_cost, 0) AS additional_cost
              FROM work_order wo
              LEFT JOIN (
                SELECT l.work_order_id,
                       SUM(l.duration) AS total_labor_time,
                       SUM(l.hourly_rate * l.duration / 3600) AS total_labor_cost
                FROM labor l
                GROUP BY l.work_order_id
              ) labor_stats ON labor_stats.work_order_id = wo.id
              LEFT JOIN (
                SELECT pq.work_order_id, SUM(p.cost * pq.quantity) AS total_part_cost
                FROM part_quantity pq
                JOIN part p ON pq.part_id = p.id
                GROUP BY pq.work_order_id
              ) part_stats ON part_stats.work_order_id = wo.id
              LEFT JOIN (
                SELECT ac.work_order_id, SUM(ac.cost) AS total_additional_cost
                FROM additional_cost ac
                GROUP BY ac.work_order_id
              ) add_stats ON add_stats.work_order_id = wo.id
              WHERE wo.company_id = :companyId
                AND wo.created_at BETWEEN :start AND :end
                AND wo.status = 3
            """ + ANALYTICS_FILTER + """
            )
            SELECT
              a.id,
              a.name,
              SUM(wo_agg.labor_time) AS total_time,
              SUM(wo_agg.labor_cost) AS total_labor_cost,
              SUM(wo_agg.part_cost) AS total_part_cost,
              SUM(wo_agg.additional_cost) AS total_additional_cost
            FROM wo_agg
            JOIN asset a ON wo_agg.asset_id = a.id
            GROUP BY a.id, a.name
            ORDER BY  SUM(wo_agg.labor_time)
                   + SUM(wo_agg.labor_cost)
                   + SUM(wo_agg.part_cost)
                   + SUM(wo_agg.additional_cost) DESC
            LIMIT :limit
            """, nativeQuery = true)
    List<Object[]> findTopNAssetsTimeCost(@Param("companyId") Long companyId,
                                          @Param("start") Date start,
                                          @Param("end") Date end,
                                          @Param("limit") int limit,
                                          @Param("locationIds") Collection<Long> locationIds,
                                          @Param("assetCategoryIds") Collection<Long> assetCategoryIds,
                                          @Param("teamIds") Collection<Long> teamIds,
                                          @Param("categoryIds") Collection<Long> categoryIds,
                                          @Param("priorities") Collection<Integer> priorities);

    @Query(value = """
            SELECT wo.id, wo.completed_on,
              COALESCE(labor_stats.total_labor_cost, 0) AS labor_cost,
              COALESCE(part_stats.total_part_cost, 0) AS part_cost,
              COALESCE(add_stats.total_additional_cost, 0) AS additional_cost
            FROM work_order wo
            LEFT JOIN (
              SELECT l.work_order_id,
                     SUM(l.hourly_rate * l.duration / 3600) AS total_labor_cost
              FROM labor l
              GROUP BY l.work_order_id
            ) labor_stats ON labor_stats.work_order_id = wo.id
            LEFT JOIN (
              SELECT pq.work_order_id, SUM(p.cost * pq.quantity) AS total_part_cost
              FROM part_quantity pq
              JOIN part p ON pq.part_id = p.id
              GROUP BY pq.work_order_id
            ) part_stats ON part_stats.work_order_id = wo.id
            LEFT JOIN (
              SELECT ac.work_order_id, SUM(ac.cost) AS total_additional_cost
              FROM additional_cost ac
              GROUP BY ac.work_order_id
            ) add_stats ON add_stats.work_order_id = wo.id
            WHERE wo.company_id = :companyId
              AND wo.completed_on BETWEEN :start AND :end
              AND wo.status = 3
            """ + ANALYTICS_FILTER + """
            ORDER BY wo.completed_on
            """, nativeQuery = true)
    List<Object[]> findWOCostsByDateRange(@Param("companyId") Long companyId,
                                          @Param("start") Date start,
                                          @Param("end") Date end,
                                          @Param("locationIds") Collection<Long> locationIds,
                                          @Param("assetCategoryIds") Collection<Long> assetCategoryIds,
                                          @Param("teamIds") Collection<Long> teamIds,
                                          @Param("categoryIds") Collection<Long> categoryIds,
                                          @Param("priorities") Collection<Integer> priorities);

    @Query(value = """
            SELECT a.id, a.name,
              COALESCE(AVG(EXTRACT(DAY FROM (wo.completed_on - COALESCE(pr.created_at, wo.created_at)))), 0) AS avg_duration
            FROM work_order wo
            JOIN asset a ON wo.asset_id = a.id
            LEFT JOIN request pr ON wo.parent_request_id = pr.id
            WHERE wo.company_id = :companyId
              AND wo.created_at BETWEEN :start AND :end
              AND wo.status = 3
              AND wo.completed_on IS NOT NULL
            GROUP BY a.id, a.name
            ORDER BY avg_duration DESC
            LIMIT :limit
            """, nativeQuery = true)
    List<Object[]> findTopNAssetsRepairTime(@Param("companyId") Long companyId,
                                            @Param("start") Date start,
                                            @Param("end") Date end,
                                            @Param("limit") int limit);

    @Query(value = """
            WITH wo_costs AS (
              SELECT wo.id, wo.asset_id,
                COALESCE(labor_stats.total_labor_cost, 0) AS labor_cost,
                COALESCE(part_stats.total_part_cost, 0) AS part_cost,
                COALESCE(add_stats.total_additional_cost, 0) AS additional_cost
              FROM work_order wo
              LEFT JOIN (
                SELECT l.work_order_id,
                       SUM(l.hourly_rate * l.duration / 3600) AS total_labor_cost
                FROM labor l GROUP BY l.work_order_id
              ) labor_stats ON labor_stats.work_order_id = wo.id
              LEFT JOIN (
                SELECT pq.work_order_id, SUM(p.cost * pq.quantity) AS total_part_cost
                FROM part_quantity pq JOIN part p ON pq.part_id = p.id
                GROUP BY pq.work_order_id
              ) part_stats ON part_stats.work_order_id = wo.id
              LEFT JOIN (
                SELECT ac.work_order_id, SUM(ac.cost) AS total_additional_cost
                FROM additional_cost ac GROUP BY ac.work_order_id
              ) add_stats ON add_stats.work_order_id = wo.id
              WHERE wo.company_id = :companyId
                AND wo.created_at BETWEEN :start AND :end
                AND wo.status = 3
            )
            SELECT
              COALESCE(SUM(wo_costs.labor_cost), 0),
              COALESCE(SUM(wo_costs.part_cost), 0),
              COALESCE(SUM(wo_costs.additional_cost), 0),
              COALESCE(SUM(CASE WHEN a.acquisition_cost IS NOT NULL THEN wo_costs.labor_cost ELSE 0 END), 0),
              COALESCE(SUM(CASE WHEN a.acquisition_cost IS NOT NULL THEN wo_costs.part_cost ELSE 0 END), 0),
              COALESCE(SUM(CASE WHEN a.acquisition_cost IS NOT NULL THEN wo_costs.additional_cost ELSE 0 END), 0)
            FROM wo_costs
            JOIN asset a ON wo_costs.asset_id = a.id
            """, nativeQuery = true)
    List<Object[]> findTotalWOCosts(@Param("companyId") Long companyId,
                                    @Param("start") Date start,
                                    @Param("end") Date end);

    @Query("SELECT CASE WHEN COUNT(wo) > :threshold THEN true ELSE false END " +
            "FROM WorkOrder wo WHERE wo.company.id = :companyId AND wo.status!=com.grash.model.enums.Status" +
            ".COMPLETE")
    boolean hasMoreActiveThan(@Param("companyId") Long companyId, @Param("threshold") Long threshold);

    @Query("SELECT DISTINCT wo FROM WorkOrder wo " +
            "LEFT JOIN wo.assignedTo assigned " +
            "LEFT JOIN wo.team team " +
            "WHERE wo.company.id = :companyId " +
            "AND (wo.primaryUser.id = :userId " +
            "     OR assigned.id = :userId " +
            "     OR :userId IN (SELECT tu.id FROM team.users tu)) " +
            "AND wo.estimatedStartDate BETWEEN :start AND :end")
    Collection<WorkOrder> findByUserAndEstimatedStartDateBetween(
            @Param("userId") Long userId,
            @Param("start") Date start,
            @Param("end") Date end,
            @Param("companyId") Long companyId);

    @Query("SELECT wo FROM WorkOrder wo WHERE wo.company.id = :companyId " +
            "AND wo.status <> com.grash.model.enums.Status.COMPLETE " +
            "AND (wo.estimatedStartDate IS NULL " +
            "     OR wo.estimatedDuration = 0 " +
            "     OR (wo.primaryUser IS NULL " +
            "         AND (wo.assignedTo IS EMPTY) " +
            "         AND wo.team IS NULL))")
    Collection<WorkOrder> findUnscheduledByCompany(@Param("companyId") Long companyId);

    Page<WorkOrder> findByCompany_Id(Long id, Pageable pageable);

    @Query("""
                SELECT DISTINCT w
                FROM WorkOrder w
                LEFT JOIN Labor l ON l.workOrder.id = w.id
                LEFT JOIN AdditionalCost ac ON ac.workOrder.id = w.id
                WHERE w.company.id = :companyId
                AND (l.id IS NOT NULL OR ac.id IS NOT NULL)
            """)
    Page<WorkOrder> findByCompany_IdWithTimeAndCost(
            @Param("companyId") Long companyId,
            Pageable pageable
    );
}
