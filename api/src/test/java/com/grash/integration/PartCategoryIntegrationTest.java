package com.grash.integration;

import com.grash.model.*;
import com.grash.repository.*;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.annotation.Transactional;

import java.util.HashSet;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;

@Transactional
class PartCategoryIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private PartRepository partRepository;
    @Autowired
    private PartCategoryRepository partCategoryRepository;
    @Autowired
    private CompanyRepository companyRepository;
    @Autowired
    private CompanySettingsRepository companySettingsRepository;
    @Autowired
    private SubscriptionRepository subscriptionRepository;
    @Autowired
    private SubscriptionPlanRepository subscriptionPlanRepository;
    @Autowired
    private EntityManager em;

    @Test
    void deletingACategory_keepsItsParts() {
        SubscriptionPlan plan = subscriptionPlanRepository.save(SubscriptionPlan.builder()
                .name("Test Plan")
                .features(new HashSet<>())
                .build());
        Subscription subscription = subscriptionRepository.save(Subscription.builder()
                .usersCount(5)
                .subscriptionPlan(plan)
                .build());
        CompanySettings settings = companySettingsRepository.save(new CompanySettings());
        Company company = new Company("TestCompany", 10, subscription);
        company.setCompanySettings(settings);
        company = companyRepository.save(company);

        PartCategory category = partCategoryRepository.save(new PartCategory("Bearings", settings));
        Part part = new Part();
        part.setName("Bearing 6204");
        part.setCompany(company);
        part.setCategory(category);
        Long partId = partRepository.saveAndFlush(part).getId();
        em.clear();

        partCategoryRepository.deleteById(category.getId());
        em.flush();
        em.clear();

        Optional<Part> savedPart = partRepository.findById(partId);
        assertTrue(savedPart.isPresent());
        assertNull(savedPart.get().getCategory());
    }
}
