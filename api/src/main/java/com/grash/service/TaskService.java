package com.grash.service;

import com.grash.dto.TaskPatchDTO;
import com.grash.exception.CustomException;
import com.grash.mapper.TaskMapper;
import com.grash.model.Meter;
import com.grash.model.Reading;
import com.grash.model.Task;
import com.grash.model.User;
import com.grash.model.enums.TaskType;
import com.grash.repository.TaskRepository;
import com.grash.utils.Sanitizer;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import jakarta.persistence.EntityManager;
import java.util.Collection;
import java.util.List;
import java.util.Optional;

@Service
@RequiredArgsConstructor
public class TaskService {
    private final TaskRepository taskRepository;
    private final WorkOrderService workOrderService;
    private final CompanyService companyService;
    private final FileService fileService;
    private final TaskMapper taskMapper;
    private final ReadingService readingService;
    private final EntityManager em;

    @Transactional
    public Task create(Task Task) {
        Sanitizer.sanitizeTask(Task);
        Task savedTask = taskRepository.saveAndFlush(Task);
        em.refresh(savedTask);
        return savedTask;
    }

    @Transactional
    public Task update(Task savedTask, TaskPatchDTO task) {
        String savedReadingValue = savedTask.getReading() == null ? null : savedTask.getValue();
        Task updatedTask = taskMapper.updateTask(savedTask, task);
        if (savedReadingValue != null) {
            updatedTask.setValue(savedReadingValue);
        }
        Sanitizer.sanitizeTask(updatedTask);
        updatedTask = taskRepository.saveAndFlush(updatedTask);
        em.refresh(updatedTask);
        return updatedTask;
    }

    @Transactional
    public boolean saveMeterReading(Task task, Double value, User user) {
        if (task.getWorkOrder() == null || task.getTaskBase().getTaskType() != TaskType.METER) {
            throw new CustomException("Meter readings require a meter task on a work order", HttpStatus.BAD_REQUEST);
        }
        if (value == null) {
            throw new CustomException("A meter reading value is required", HttpStatus.BAD_REQUEST);
        }
        Meter meter = task.getTaskBase().getMeter();
        if (meter == null) {
            throw new CustomException("No meter is associated with this task", HttpStatus.BAD_REQUEST);
        }
        User assignee = task.getTaskBase().getUser();
        if (!task.getCompany().getId().equals(user.getCompany().getId())
                || !meter.getCompany().getId().equals(user.getCompany().getId())
                || (assignee != null && !assignee.getId().equals(user.getId()))) {
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        }

        Optional<Reading> savedReading = readingService.saveForTask(meter, task.getReading(), value, user);
        savedReading.ifPresent(reading -> {
            task.setReading(reading);
            taskRepository.saveAndFlush(task);
        });
        return savedReading.isPresent();
    }

    public Collection<Task> getAll() {
        return taskRepository.findAll();
    }

    public void delete(Long id) {
        taskRepository.deleteById(id);
    }

    public Optional<Task> findById(Long id) {
        return taskRepository.findById(id);
    }

    public Optional<Task> findByIdForUpdate(Long id) {
        return taskRepository.findByIdForUpdate(id);
    }

    public List<Task> findByWorkOrder(Long id) {
        return taskRepository.findByWorkOrder_IdOrderByCreatedAtAsc(id);
    }

    public List<Task> findByPreventiveMaintenance(Long id) {
        return taskRepository.findByPreventiveMaintenance_Id(id);
    }
}

