package com.grash.repository;

import com.grash.model.PurchaseOrder;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.Optional;

public interface PurchaseOrderRepository extends JpaRepository<PurchaseOrder, Long>, JpaSpecificationExecutor<PurchaseOrder> {
    Collection<PurchaseOrder> findByCompany_Id(@Param("x") Long id);

    Optional<PurchaseOrder> findByIdAndCompany_Id(Long id, Long companyId);

    @Query("select po from PurchaseOrder po where po.company.id = :companyId and po.id in :ids order by po.id")
    List<PurchaseOrder> findLinkedCandidates(@Param("ids") List<Long> ids, @Param("companyId") Long companyId);

    @Query(value = "select work_order_id from purchase_order_work_order where purchase_order_id = :poId", nativeQuery = true)
    List<Long> findLinkedWorkOrderIds(@Param("poId") Long poId);

    @Query(value = "select purchase_order_id from purchase_order_work_order where work_order_id = :woId", nativeQuery = true)
    List<Long> findLinkedPurchaseOrderIds(@Param("woId") Long woId);

    @Query(value = "select id from purchase_order where id = :poId and company_id = :companyId for update", nativeQuery = true)
    List<Long> lockForLinkChange(@Param("poId") Long poId, @Param("companyId") Long companyId);

    @Modifying
    @Query(value = """
            insert into purchase_order_work_order (purchase_order_id, work_order_id)
            values (:poId, :woId) on conflict (purchase_order_id, work_order_id) do nothing
            """, nativeQuery = true)
    int insertWorkOrderLink(@Param("poId") Long poId, @Param("woId") Long woId);

    @Modifying
    @Query(value = """
            delete from purchase_order_work_order
            where purchase_order_id = :poId and work_order_id = :woId
            """, nativeQuery = true)
    int deleteWorkOrderLink(@Param("poId") Long poId, @Param("woId") Long woId);
}
