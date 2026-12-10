package com.grash.integration;

import com.grash.model.*;
import com.grash.model.enums.PlanFeatures;
import com.grash.model.enums.Priority;
import com.grash.model.enums.workflow.WFMainCondition;
import com.grash.model.enums.workflow.WorkOrderAction;
import com.grash.repository.*;
import com.grash.service.WorkflowService;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.annotation.Transactional;

import java.util.Collection;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@TestPropertySource(properties = "license-key=")
@Transactional
class WorkflowIntegrationTest extends AbstractIntegrationTest {

    @Autowired
    private WorkflowService workflowService;
    @Autowired
    private WorkflowRepository workflowRepository;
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

    private Company company;
    private Company otherCompany;

    @BeforeEach
    void setUpCompanies() {
        SubscriptionPlan plan = subscriptionPlanRepository.save(SubscriptionPlan.builder()
                .name("Workflow Test Plan")
                .monthlyCostPerUser(10.0)
                .yearlyCostPerUser(100.0)
                .features(new HashSet<>(Collections.singletonList(PlanFeatures.WORKFLOW)))
                .build());
        company = createCompany("WorkflowCompany", plan);
        otherCompany = createCompany("OtherWorkflowCompany", plan);
    }

    private Company createCompany(String name, SubscriptionPlan plan) {
        Subscription subscription = subscriptionRepository.save(Subscription.builder()
                .usersCount(5)
                .subscriptionPlan(plan)
                .build());
        CompanySettings settings = companySettingsRepository.save(new CompanySettings());
        Company created = new Company(name, 10, subscription);
        created.setCompanySettings(settings);
        created = companyRepository.save(created);
        settings.setCompany(created);
        companySettingsRepository.save(settings);
        return created;
    }

    private Workflow createWorkflow(String title, WFMainCondition mainCondition, Company owner, boolean enabled) {
        WorkflowAction action = new WorkflowAction();
        action.setWorkOrderAction(WorkOrderAction.ASSIGN_PRIORITY);
        action.setPriority(Priority.HIGH);
        action.setCompany(owner);

        Workflow workflow = new Workflow();
        workflow.setTitle(title);
        workflow.setMainCondition(mainCondition);
        workflow.setAction(action);
        workflow.setCompany(owner);
        workflow.setEnabled(enabled);
        return workflowRepository.saveAndFlush(workflow);
    }

    private List<String> titlesOf(Collection<Workflow> workflows) {
        return workflows.stream().map(Workflow::getTitle).toList();
    }

    @Test
    void findByMainConditionAndCompany_returnsOnlyEnabledWorkflowsOfThatTriggerAndCompany() {
        createWorkflow("enabled", WFMainCondition.WORK_ORDER_CREATED, company, true);
        createWorkflow("disabled", WFMainCondition.WORK_ORDER_CREATED, company, false);
        createWorkflow("other trigger", WFMainCondition.WORK_ORDER_CLOSED, company, true);
        createWorkflow("other company", WFMainCondition.WORK_ORDER_CREATED, otherCompany, true);
        em.clear();

        Collection<Workflow> result =
                workflowService.findByMainConditionAndCompany(WFMainCondition.WORK_ORDER_CREATED, company.getId());

        assertThat(titlesOf(result)).containsExactly("enabled");
    }

    @Test
    void workflowsDisabledByPlanDowngrade_areNoLongerReturnedForTriggers_untilReEnabled() {
        createWorkflow("first", WFMainCondition.WORK_ORDER_CREATED, company, true);
        createWorkflow("second", WFMainCondition.WORK_ORDER_CREATED, company, true);
        createWorkflow("third", WFMainCondition.WORK_ORDER_CREATED, company, true);
        em.clear();

        workflowService.disableWorkflows(company.getId());
        em.flush();
        em.clear();

        assertThat(workflowService.findByCompany(company.getId())).hasSize(3);
        assertThat(workflowService.findByMainConditionAndCompany(WFMainCondition.WORK_ORDER_CREATED, company.getId()))
                .hasSize(1)
                .allMatch(Workflow::isEnabled);

        workflowService.enableWorkflows(company.getId());
        em.flush();
        em.clear();

        assertThat(titlesOf(workflowService.findByMainConditionAndCompany(WFMainCondition.WORK_ORDER_CREATED,
                company.getId())))
                .containsExactlyInAnyOrder("first", "second", "third");
    }
}
