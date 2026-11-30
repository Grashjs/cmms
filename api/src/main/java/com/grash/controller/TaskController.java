package com.grash.controller;

import com.grash.dto.ReadingPatchDTO;
import com.grash.dto.SuccessResponse;
import com.grash.dto.TaskBaseDTO;
import com.grash.dto.TaskPatchDTO;
import com.grash.dto.TaskShowDTO;
import com.grash.exception.CustomException;
import com.grash.mapper.TaskMapper;
import com.grash.model.*;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.TaskType;
import com.grash.model.enums.workflow.WFMainCondition;
import com.grash.security.CurrentUser;
import com.grash.service.*;


import io.swagger.v3.oas.annotations.Parameter;
import io.swagger.v3.oas.annotations.tags.Tag;
import lombok.RequiredArgsConstructor;
import org.jetbrains.annotations.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;

import java.util.*;
import java.util.stream.Collectors;

@RestController
@RequestMapping("/tasks")
@Tag(name = "Tasks", description = "Operations on work order tasks")
@RequiredArgsConstructor
@Transactional
public class TaskController {

    private final TaskService taskService;
    private final UserService userService;
    private final TaskBaseService taskBaseService;
    private final WorkOrderService workOrderService;
    private final WorkflowService workflowService;
    private final TaskMapper taskMapper;
    private final PreventiveMaintenanceService preventiveMaintenanceService;

    @GetMapping("/{id}")
    @PreAuthorize("permitAll()")
    public TaskShowDTO getById(@PathVariable("id") Long id, HttpServletRequest req) {
        User user = userService.whoami(req);
        Optional<Task> optionalTask = taskService.findById(id);
        if (optionalTask.isPresent()) {
            Task savedTask = optionalTask.get();
            checkAccessToTask(savedTask, user, true);
            return taskMapper.toShowDto(savedTask);
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    @GetMapping("/work-order/{id}")
    @PreAuthorize("permitAll()")
    public Collection<TaskShowDTO> getByWorkOrder(@PathVariable("id") Long id, HttpServletRequest req) {
        User user = userService.whoami(req);
        Optional<WorkOrder> optionalWorkOrder = workOrderService.findById(id);
        if (optionalWorkOrder.isPresent()) {
            if (!optionalWorkOrder.get().canBeViewedBy(user))
                throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
            return taskService.findByWorkOrder(id).stream().map(taskMapper::toShowDto).collect(Collectors.toList());
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    @GetMapping("/preventive-maintenance/{id}")
    @PreAuthorize("permitAll()")
    public Collection<TaskShowDTO> getByPreventiveMaintenance(@PathVariable("id") Long id,
                                                              @Parameter(hidden = true) @CurrentUser User user) {
        Optional<PreventiveMaintenance> optionalPreventiveMaintenance = preventiveMaintenanceService.findById(id);
        if (optionalPreventiveMaintenance.isPresent()) {
            if (!optionalPreventiveMaintenance.get().canBeViewedBy(user))
                throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
            return taskService.findByPreventiveMaintenance(id).stream().map(taskMapper::toShowDto).collect(Collectors.toList());
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    @PatchMapping("/preventive-maintenance/{id}")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public Collection<TaskShowDTO> createByPreventiveMaintenance(@Parameter(description = "List of task bases to " +
                                                                         "create") @Valid @RequestBody Collection<TaskBaseDTO> taskBasesReq, @PathVariable("id") Long id,
                                                                 HttpServletRequest req) {
        User user = userService.whoami(req);
        Optional<PreventiveMaintenance> optionalPreventiveMaintenance = preventiveMaintenanceService.findById(id);
        if (optionalPreventiveMaintenance.isPresent() && optionalPreventiveMaintenance.get().canBeEditedBy(user)) {
            List<Task> savedPMTasks = taskService.findByPreventiveMaintenance(id);
            List<TaskBaseDTO> incomingTasks = new ArrayList<>(taskBasesReq);

            List<Task> resultTasks = updateEntityTasks(incomingTasks, savedPMTasks, user,
                    optionalPreventiveMaintenance.get(),
                    null);

            return resultTasks.stream()
                    .map(taskMapper::toShowDto)
                    .collect(Collectors.toList());
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    @NotNull
    private List<Task> updateEntityTasks(List<TaskBaseDTO> incomingTasks, List<Task> savedTasks, User user,
                                         PreventiveMaintenance preventiveMaintenance, WorkOrder workOrder) {
        List<Task> resultTasks = new ArrayList<>();
        List<Task> matchedTasks = new ArrayList<>();

        // Process each incoming task
        for (TaskBaseDTO reqTaskBase : incomingTasks) {
            // Find matching existing task by comparing task base properties
            Task matchedTask = savedTasks.stream()
                    .filter(task -> !matchedTasks.contains(task) && tasksMatch(task.getTaskBase(), reqTaskBase))
                    .findFirst()
                    .orElse(null);

            if (matchedTask != null) {
                // Task already exists - preserve it with all its data (notes, images, value)
                matchedTasks.add(matchedTask);
                resultTasks.add(matchedTask);
            } else {
                // New task - create it
                TaskBase taskBase = taskBaseService.createFromTaskBaseDTO(reqTaskBase, user.getCompany());
                StringBuilder value = new StringBuilder();
                if (taskBase.getTaskType().equals(TaskType.SUBTASK)) {
                    value.append("OPEN");
                } else if (taskBase.getTaskType().equals(TaskType.INSPECTION)) {
                    value.append("FLAG");
                }
                Task newTask = new Task(taskBase, workOrder, preventiveMaintenance, value.toString());
                Task createdTask = taskService.create(newTask);
                resultTasks.add(createdTask);
            }
        }

        // Delete tasks that are no longer in the incoming request
        savedTasks.forEach(task -> {
            if (!matchedTasks.contains(task)) {
                taskService.delete(task.getId());
            }
        });
        return resultTasks;
    }

    @PatchMapping("/work-order/{id}")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    List<TaskShowDTO> create(@Parameter(description = "List of task bases to create") @Valid @RequestBody List<TaskBaseDTO> taskBasesReq,
                             @PathVariable("id") Long id, HttpServletRequest req) {
        User user = userService.whoami(req);
        Optional<WorkOrder> optionalWorkOrder = workOrderService.findById(id);
        if (optionalWorkOrder.isPresent() && optionalWorkOrder.get().canBeEditedBy(user)) {
            List<Task> savedWOTasks = taskService.findByWorkOrder(id);

            List<Task> resultTasks = updateEntityTasks(taskBasesReq, savedWOTasks, user, null, optionalWorkOrder.get());

            return resultTasks.stream()
                    .map(taskMapper::toShowDto)
                    .collect(Collectors.toList());
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    private boolean tasksMatch(TaskBase saved, TaskBaseDTO req) {
        if (!saved.getLabel().equals(req.getLabel())) {
            return false;
        }

        if (!saved.getTaskType().equals(req.getTaskType())) {
            return false;
        }

        if ((saved.getUser() == null) != (req.getUser() == null)) {
            return false;
        }
        if (saved.getUser() != null && !saved.getUser().getId().equals(req.getUser().getId())) {
            return false;
        }

        if ((saved.getAsset() == null) != (req.getAsset() == null)) {
            return false;
        }
        if (saved.getAsset() != null && !saved.getAsset().getId().equals(req.getAsset().getId())) {
            return false;
        }
        if ((saved.getMeter() == null) != (req.getMeter() == null)) {
            return false;
        }
        if (saved.getMeter() != null && !saved.getMeter().getId().equals(req.getMeter().getId())) {
            return false;
        }

        // Compare options (collection of strings)
        List<String> savedOptions = saved.getOptions().stream()
                .map(TaskOption::getLabel)
                .collect(Collectors.toList());
        List<String> reqOptions = req.getOptions();

        if (savedOptions.size() != reqOptions.size()) {
            return false;
        }

        Collections.sort(savedOptions);
        Collections.sort(reqOptions);

        return savedOptions.equals(reqOptions);
    }

    @PatchMapping("/{id}")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public TaskShowDTO patch(@Parameter(description = "Task fields to update") @Valid @RequestBody TaskPatchDTO task,
                             @PathVariable(
                                     "id") Long id,
                             HttpServletRequest req) {
        User user = userService.whoami(req);
        Task savedTask = getEditableTask(id, user);
        Task patchedTask = taskService.update(savedTask, task);
        runTaskUpdatedWorkflows(patchedTask, user);
        return taskMapper.toShowDto(patchedTask);
    }

    @PatchMapping("/{id}/reading")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public TaskShowDTO saveReading(@PathVariable("id") Long id, @Valid @RequestBody ReadingPatchDTO reading,
                                   @Parameter(hidden = true) @CurrentUser User user) {
        Task task = getEditableTask(id, user);
        if (taskService.saveMeterReading(task, reading.getValue(), user)) {
            runTaskUpdatedWorkflows(task, user);
        }
        return taskMapper.toShowDto(task);
    }

    private Task getEditableTask(Long id, User user) {
        Task task = taskService.findByIdForUpdate(id)
                .orElseThrow(() -> new CustomException("Task not found", HttpStatus.NOT_FOUND));
        checkAccessToTask(task, user, false);
        return task;
    }

    private void runTaskUpdatedWorkflows(Task task, User user) {
        workflowService.findByMainConditionAndCompany(WFMainCondition.TASK_UPDATED, user.getCompany().getId())
                .forEach(workflow -> workflowService.runTask(workflow, task));
    }

    @DeleteMapping("/{id}")
    @PreAuthorize("hasRole('ROLE_CLIENT')")
    public ResponseEntity<SuccessResponse> delete(@PathVariable("id") Long id, HttpServletRequest req) {
        User user = userService.whoami(req);
        Optional<Task> optionalTask = taskService.findById(id);
        if (optionalTask.isPresent()) {
            checkAccessToTask(optionalTask.get(), user, false);
            taskService.delete(id);
            return new ResponseEntity<>(new SuccessResponse(true, "Deleted successfully"),
                    HttpStatus.OK);
        } else throw new CustomException("Task not found", HttpStatus.NOT_FOUND);
    }

    private void checkAccessToTask(Task task, User user, boolean view) {
        boolean hasAccess;

        if (task.getWorkOrder() != null) {
            WorkOrder workOrder = task.getWorkOrder();
            hasAccess = view
                    ? workOrder.canBeViewedBy(user)
                    : workOrder.canBeEditedBy(user);
        } else {
            PreventiveMaintenance preventiveMaintenance = task.getPreventiveMaintenance();
            hasAccess = view
                    ? preventiveMaintenance.canBeViewedBy(user)
                    : preventiveMaintenance.canBeEditedBy(user);
        }

        if (!hasAccess) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }
    }
}


