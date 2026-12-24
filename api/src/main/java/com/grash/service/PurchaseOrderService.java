package com.grash.service;

import com.grash.advancedsearch.SearchCriteria;
import com.grash.advancedsearch.SpecificationBuilder;
import com.grash.dto.PurchaseOrderPatchDTO;
import com.grash.dto.PurchaseOrderPostDTO;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.model.Company;
import com.grash.model.enums.CustomFieldEntityType;
import jakarta.persistence.LockModeType;
import java.util.List;
import com.grash.dto.PurchaseOrderShowDTO;
import com.grash.exception.CustomException;
import com.grash.mapper.PurchaseOrderMapper;
import com.grash.model.PurchaseOrder;
import com.grash.repository.PurchaseOrderRepository;
import com.grash.utils.Sanitizer;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import jakarta.persistence.EntityManager;

import java.util.Collection;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class PurchaseOrderService {
    private final PurchaseOrderRepository purchaseOrderRepository;
    private final PurchaseOrderMapper purchaseOrderMapper;
    private final CustomFieldValueService customFieldValueService;
    private final EntityManager em;

    @Transactional
    public PurchaseOrder create(PurchaseOrderPostDTO request, Company company) {
        PurchaseOrder purchaseOrder = purchaseOrderMapper.fromPostDto(request);
        purchaseOrder.setCompany(company);
        setCustomFields(purchaseOrder, request.getCustomFields() == null ? List.of() : request.getCustomFields());
        Sanitizer.sanitizePurchaseOrder(purchaseOrder);
        PurchaseOrder savedPurchaseOrder = purchaseOrderRepository.saveAndFlush(purchaseOrder);
        em.refresh(savedPurchaseOrder);
        return savedPurchaseOrder;
    }

    @Transactional
    public PurchaseOrder update(Long id, PurchaseOrderPatchDTO purchaseOrder) {
        PurchaseOrder savedPurchaseOrder = em.find(PurchaseOrder.class, id, LockModeType.PESSIMISTIC_WRITE);
        if (savedPurchaseOrder != null) {
            if (purchaseOrder.getCustomFields() != null) {
                setCustomFields(savedPurchaseOrder, purchaseOrder.getCustomFields());
            }
            PurchaseOrder updatedPurchaseOrder = purchaseOrderMapper.updatePurchaseOrder(savedPurchaseOrder,
                    purchaseOrder);
            Sanitizer.sanitizePurchaseOrder(updatedPurchaseOrder);
            updatedPurchaseOrder = purchaseOrderRepository.saveAndFlush(updatedPurchaseOrder);
            em.refresh(updatedPurchaseOrder);
            return updatedPurchaseOrder;
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    private void setCustomFields(PurchaseOrder purchaseOrder, List<CustomFieldValuePostDTO> submitted) {
        customFieldValueService.setCustomFields(purchaseOrder, purchaseOrder.getCustomFieldValues(), submitted,
                purchaseOrder.getCompany(), CustomFieldEntityType.PURCHASE_REQUEST,
                value -> value.setPurchaseOrder(purchaseOrder), true);
    }

    public Collection<PurchaseOrder> getAll() {
        return purchaseOrderRepository.findAll();
    }

    public void delete(Long id) {
        purchaseOrderRepository.deleteById(id);
    }

    public Optional<PurchaseOrder> findById(Long id) {
        return purchaseOrderRepository.findById(id);
    }

    public Collection<PurchaseOrder> findByCompany(Long id) {
        return purchaseOrderRepository.findByCompany_Id(id);
    }

    public PurchaseOrder save(PurchaseOrder purchaseOrder) {
        return purchaseOrderRepository.save(purchaseOrder);
    }

    @Transactional(readOnly = true)
    public Page<PurchaseOrderShowDTO> findBySearchCriteria(SearchCriteria searchCriteria) {
        SpecificationBuilder<PurchaseOrder> builder = new SpecificationBuilder<>();
        searchCriteria.getFilterFields().forEach(builder::with);
        Pageable page = PageRequest.of(searchCriteria.getPageNum(), searchCriteria.getPageSize(),
                searchCriteria.getDirection(), searchCriteria.getSortField());
        return purchaseOrderRepository.findAll(builder.build(), page).map(purchaseOrderMapper::toShowDto);
    }
}

