package com.grash.service;

import com.grash.advancedsearch.SearchCriteria;
import com.grash.advancedsearch.SpecificationBuilder;
import com.grash.dto.LocationPatchDTO;
import com.grash.dto.LocationPostDTO;
import com.grash.dto.cutomField.CustomFieldValuePostDTO;
import com.grash.dto.imports.LocationImportDTO;
import com.grash.dto.license.LicenseEntitlement;
import com.grash.exception.CustomException;
import com.grash.mapper.LocationMapper;
import com.grash.model.*;
import com.grash.model.enums.CustomFieldEntityType;
import com.grash.model.enums.NotificationType;
import com.grash.model.enums.PermissionEntity;
import com.grash.model.enums.PortalFieldType;
import com.grash.model.enums.RoleType;
import com.grash.model.enums.webhook.WebhookEvent;
import com.grash.repository.LocationRepository;
import com.grash.security.ClientIpResolver;
import com.grash.utils.Helper;
import com.grash.utils.Sanitizer;
import lombok.RequiredArgsConstructor;
import org.springframework.context.MessageSource;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import jakarta.persistence.EntityManager;
import jakarta.servlet.http.HttpServletRequest;

import java.util.*;
import java.util.stream.Collectors;

import static com.grash.utils.Consts.usageBasedFreeLimits;

@Service
@RequiredArgsConstructor
public class LocationService {
    private final LocationRepository locationRepository;
    private final UserService userService;
    private final CustomerService customerService;
    private final MessageSource messageSource;
    private final VendorService vendorService;
    private final LocationMapper locationMapper;
    private final NotificationService notificationService;
    private final TeamService teamService;
    private final EntityManager em;
    private final CustomSequenceService customSequenceService;
    private final LicenseService licenseService;
    private final WebhookDispatchService webhookDispatchService;
    private final CustomFieldValueService customFieldValueService;
    private final RateLimiterService rateLimiterService;
    private final RequestPortalService requestPortalService;
    private final ClientIpResolver clientIpResolver;

    @Transactional
    public Location create(LocationPostDTO dto, User user) {
        if (!user.getRole().getCreatePermissions().contains(PermissionEntity.LOCATIONS))
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        Company company = user.getCompany();
        checkUsageBasedLimit(company);
        Location location = locationMapper.fromPostDto(dto);
        if (dto.getCustomFields() != null && !dto.getCustomFields().isEmpty()) {
            setLocationCustomFields(location, dto.getCustomFields(), company);
        }
        location.setCustomId(getLocationNumber(company));
        Sanitizer.sanitizeLocation(location);

        Location savedLocation = locationRepository.saveAndFlush(location);
        em.refresh(savedLocation);
        Map<String, Object> webhookPayload = new HashMap<>();
        webhookPayload.put("locationId", savedLocation.getId());
        Object serializedLocation = locationMapper.toShowDto(savedLocation, this);
        webhookDispatchService.dispatchWebhook(company, WebhookEvent.NEW_LOCATION, webhookPayload,
                "newLocation", serializedLocation, null, null, null, null, null);
        notify(savedLocation, Helper.getLocale(user));
        return savedLocation;
    }

    /** Placing a location under one of its own descendants would make every recursive walk endless. */
    private void checkNoHierarchyLoop(Long id, Long parentId) {
        Set<Long> visited = new HashSet<>();
        Location ancestor = findById(parentId)
                .orElseThrow(() -> new CustomException("Parent location not found", HttpStatus.NOT_FOUND));
        while (ancestor != null && visited.add(ancestor.getId())) {
            if (ancestor.getId().equals(id))
                throw new CustomException("A location cannot be placed under one of its own children",
                        HttpStatus.NOT_ACCEPTABLE);
            ancestor = ancestor.getParentLocation();
        }
    }

    @Transactional
    public Location patch(Long id, LocationPatchDTO location, User user) {
        Optional<Location> optionalLocation = locationRepository.findById(id);
        if (optionalLocation.isPresent()) {
            Location savedLocation = optionalLocation.get();
            em.detach(savedLocation);
            if (savedLocation.canBeEditedBy(user)) {
                if (location.getParentLocation() != null && location.getParentLocation().getId().equals(id))
                    throw new CustomException("Parent location cannot be the same id", HttpStatus.NOT_ACCEPTABLE);
                if (location.getParentLocation() != null)
                    checkNoHierarchyLoop(id, location.getParentLocation().getId());
                Company company = user.getCompany();
                if (location.getCustomFields() != null && !location.getCustomFields().isEmpty()) {
                    setLocationCustomFields(savedLocation, location.getCustomFields(), company);
                }
                Location patchedLocation = locationMapper.updateLocation(savedLocation, location);
                Sanitizer.sanitizeLocation(patchedLocation);
                patchedLocation = locationRepository.saveAndFlush(patchedLocation);
                em.refresh(patchedLocation);
                patchNotify(savedLocation, patchedLocation, Helper.getLocale(user));
                return patchedLocation;
            } else throw new CustomException("Forbidden", HttpStatus.FORBIDDEN);
        } else throw new CustomException("Location not found", HttpStatus.NOT_FOUND);
    }

    private void checkUsageBasedLimit(Company company) {
        Integer threshold = usageBasedFreeLimits.get(LicenseEntitlement.UNLIMITED_LOCATIONS);
        if (!licenseService.hasEntitlement(LicenseEntitlement.UNLIMITED_LOCATIONS)
                && locationRepository.hasMoreThan(company.getId(), threshold.longValue() - 1
        ))
            throw new CustomException("You need a license to add a new location. Free Limit reached: " + threshold,
                    HttpStatus.FORBIDDEN);

    }

    public Collection<Location> getAll() {
        return locationRepository.findAll();
    }

    public Optional<Location> findById(Long id) {
        return locationRepository.findById(id);
    }

    public Collection<Location> findByCompany(Long id) {
        return locationRepository.findByCompany_Id(id);
    }

    public Page<Location> findByCompanyForExport(Long companyId, Pageable pageable) {
        return locationRepository.findByCompanyForExport(companyId, pageable);
    }

    public List<Location> findByCompany(Long id, Pageable pageable) {
        return locationRepository.findByCompany_Id(id, pageable);
    }


    public void notify(Location location, Locale locale) {
        String title = messageSource.getMessage("new_assignment", null, locale);
        String message = messageSource.getMessage("notification_location_assigned", new Object[]{location.getName()},
                locale);
        notificationService.createMultiple(location.getUsers().stream().map(user -> new Notification(message, user,
                NotificationType.LOCATION, location.getId())).collect(Collectors.toList()), true, title);
    }

    public void patchNotify(Location oldLocation, Location newLocation, Locale locale) {
        String title = messageSource.getMessage("new_assignment", null, locale);
        String message = messageSource.getMessage("notification_location_assigned",
                new Object[]{newLocation.getName()}, locale);
        notificationService.createMultiple(oldLocation.getNewUsersToNotify(newLocation.getUsers()).stream().map(user ->
                new Notification(message, user, NotificationType.LOCATION, newLocation.getId())).collect(Collectors.toList()), true, title);
    }

    public Page<Location> findLocationChildren(Long id, Pageable pageable) {
        return locationRepository.findByParentLocation_Id(id, pageable);
    }

    private String getLocationNumber(Company company) {
        Long nextSequence = customSequenceService.getNextLocationSequence(company);
        return "L" + String.format("%06d", nextSequence);
    }

    private void setLocationCustomFields(Location location, List<CustomFieldValuePostDTO> customFieldValuePostDTOS,
                                         Company company) {
        customFieldValueService.setCustomFields(
                location,
                location.getCustomFieldValues(),
                customFieldValuePostDTOS,
                company,
                CustomFieldEntityType.LOCATION,
                cfv -> cfv.setLocation(location)
        );
    }

    public void save(Location location) {
        locationRepository.save(location);
    }

    public List<Location> saveAll(List<Location> locations) {
        return locationRepository.saveAll(locations);
    }

    public List<Location> findByNameIgnoreCaseAndCompany(String locationName, Long companyId) {
        return locationRepository.findByNameIgnoreCaseAndCompany_Id(locationName, companyId);
    }

    public void setLocationFieldsFromImportDto(Location location, LocationImportDTO dto, Company company,
                                               Map<String, Location> locationsByName) {
        checkUsageBasedLimit(company);
        Long companyId = company.getId();
        location.setCompany(company);
        location.setName(dto.getName());
        location.setAddress(dto.getAddress());
        location.setLongitude(dto.getLongitude());
        location.setLatitude(dto.getLatitude());
        // Check parent location in batch first, then in database
        if (dto.getParentLocationName() != null && !dto.getParentLocationName().isEmpty()) {
            Location parentLocation = locationsByName != null ? locationsByName.get(dto.getParentLocationName()) : null;
            if (parentLocation == null) {
                parentLocation = findByNameIgnoreCaseAndCompany(dto.getParentLocationName(), companyId)
                        .stream().findFirst().orElse(null);
            }
            location.setParentLocation(parentLocation);
        }
        List<User> workers = new ArrayList<>();
        dto.getWorkersEmails().forEach(email -> {
            Optional<User> optionalUser1 = userService.findByEmailAndCompany(email, companyId);
            optionalUser1.ifPresent(workers::add);
        });
        location.setWorkers(workers);
        List<Team> teams = new ArrayList<>();
        dto.getTeamsNames().forEach(teamName -> {
            Optional<Team> optionalTeam = teamService.findByNameIgnoreCaseAndCompany(teamName, companyId);
            optionalTeam.ifPresent(teams::add);
        });
        location.setTeams(teams);
        location.setCustomId(getLocationNumber(company));
        List<Customer> customers = new ArrayList<>();
        dto.getCustomersNames().forEach(name -> {
            Optional<Customer> optionalCustomer = customerService.findByNameIgnoreCaseAndCompany(name, companyId);
            optionalCustomer.ifPresent(customers::add);
        });
        location.setCustomers(customers);
        List<Vendor> vendors = new ArrayList<>();
        dto.getVendorsNames().forEach(name -> {
            Optional<Vendor> optionalVendor = vendorService.findByNameIgnoreCaseAndCompany(name, companyId);
            optionalVendor.ifPresent(vendors::add);
        });
        location.setVendors(vendors);
        Sanitizer.sanitizeLocation(location);
//        locationRepository.save(location);
    }

    public Optional<Location> findByIdAndCompany(Long id, Long companyId) {
        return locationRepository.findByIdAndCompany_Id(id, companyId);
    }

    public List<Location> findByIdsAndCompany(List<Long> ids, Long companyId) {
        return locationRepository.findByIdInAndCompany_Id(ids, companyId);
    }

    public Page<Location> findBySearchCriteria(SearchCriteria searchCriteria) {
        SpecificationBuilder<Location> builder = new SpecificationBuilder<>();
        searchCriteria.getFilterFields().forEach(builder::with);
        Pageable page = PageRequest.of(searchCriteria.getPageNum(), searchCriteria.getPageSize(),
                searchCriteria.getDirection(), searchCriteria.getSortField());
        return locationRepository.findAll(builder.build(), page);
    }

    public static List<LocationImportDTO> orderLocations(List<LocationImportDTO> locations) {
        Map<String, List<LocationImportDTO>> locationMap = new HashMap<>();
        List<LocationImportDTO> identifiedTopLevelLocations = new ArrayList<>();

        Set<String> allLocationNames = new HashSet<>();
        for (LocationImportDTO location : locations) {
            if (location.getName() != null) { // Guard against locations with null names if possible
                allLocationNames.add(location.getName());
            }
        }

        // Group locations by parent name and identify top-level locations
        // Using a HashSet here to ensure we only consider each unique location object once
        // for building the map and topLevelLocations, in case the input list has duplicate object references.
        Set<LocationImportDTO> distinctInputLocations = new HashSet<>(locations);

        for (LocationImportDTO location : distinctInputLocations) { // Iterate over unique location objects
            String parentName = location.getParentLocationName();
            locationMap.computeIfAbsent(parentName, k -> new ArrayList<>()).add(location);

            // An location is top-level if it has no parent,
            // or its declared parent doesn't exist in the provided list of locations.
            if (parentName == null || !allLocationNames.contains(parentName)) {
                identifiedTopLevelLocations.add(location);
            }
        }

        List<LocationImportDTO> orderedLocations = new ArrayList<>();
        Set<LocationImportDTO> visited = new HashSet<>(); // Keep track of visited locations

        // Process identified top-level locations.
        // The `visited` set will ensure each location is added only once,
        // even if it appears multiple times in `identifiedTopLevelLocations`
        // (e.g., multiple distinct orphan objects point to the same non-existent parent)
        // or if children of different top-level locations overlap due to same names.
        orderLocationsRecursive(locationMap, identifiedTopLevelLocations, orderedLocations, visited);

        return orderedLocations;
    }

    private static void orderLocationsRecursive(Map<String, List<LocationImportDTO>> locationMap,
                                                List<LocationImportDTO> currentLevelLocations,
                                                List<LocationImportDTO> orderedLocations,
                                                Set<LocationImportDTO> visited) {
        if (currentLevelLocations == null) {
            return;
        }
        for (LocationImportDTO location : currentLevelLocations) {
            // Only process and add the location if it hasn't been visited yet
            if (visited.add(location)) { // .add() returns true if the element was new to the set
                orderedLocations.add(location);
                List<LocationImportDTO> children = locationMap.get(location.getName());
                if (children != null) {
                    orderLocationsRecursive(locationMap, children, orderedLocations, visited);
                }
            }
        }
    }

    public boolean hasChildren(Long locationId) {
        return locationRepository.countByParentLocation_Id(locationId) > 0;
    }

    public Page<Location> findByCompany_IdAndParentLocationIsNull(Long id, Pageable pageable) {
        return locationRepository.findByCompany_IdAndParentLocationIsNull(id, pageable);
    }

    public SearchCriteria getSearchCriteria(User user, SearchCriteria searchCriteria) {
        if (user.getRole().getRoleType().equals(RoleType.ROLE_CLIENT)) {
            if (user.getRole().getViewPermissions().contains(PermissionEntity.LOCATIONS)) {
                searchCriteria.filterCompany(user);
                boolean canViewOthers = user.getRole().getViewOtherPermissions().contains(PermissionEntity.LOCATIONS);
                if (!canViewOthers) {
                    searchCriteria.filterCreatedBy(user);
                }
            } else throw new CustomException("Access Denied", HttpStatus.FORBIDDEN);
        }
        return searchCriteria;
    }

    public Location getById(Long id, User user) {
        Optional<Location> optionalLocation = locationRepository.findById(id);
        if (optionalLocation.isPresent()) {
            Location savedLocation = optionalLocation.get();
            if (savedLocation.canBeViewedBy(user)) {
                return savedLocation;
            } else throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    public Collection<Location> getChildren(Long id, User user) {
        if (!user.getRole().getViewPermissions().contains(PermissionEntity.LOCATIONS))
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        if (id.equals(0L) && user.getRole().getRoleType().equals(RoleType.ROLE_CLIENT)) {
            return locationRepository.findByCompany_Id(user.getCompany().getId()).stream()
                    .filter(location -> location.getParentLocation() == null)
                    .collect(Collectors.toList());
        }
        Optional<Location> optionalLocation = locationRepository.findById(id);
        if (optionalLocation.isPresent()) {
            return locationRepository.findByParentLocation_Id(id, Pageable.unpaged()).stream()
                    .collect(Collectors.toList());
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    public Page<Location> getChildrenPaginated(Long id, Pageable pageable, User user) {
        if (!user.getRole().getViewPermissions().contains(PermissionEntity.LOCATIONS))
            throw new CustomException("Access denied", HttpStatus.FORBIDDEN);
        if (id.equals(0L) && user.getRole().getRoleType().equals(RoleType.ROLE_CLIENT)) {
            return locationRepository.findByCompany_IdAndParentLocationIsNull(user.getCompany().getId(), pageable);
        }
        Optional<Location> optionalLocation = locationRepository.findById(id);
        if (optionalLocation.isPresent()) {
            return locationRepository.findByParentLocation_Id(id, pageable);
        } else throw new CustomException("Not found", HttpStatus.NOT_FOUND);
    }

    public Collection<Location> getMiniPublic(String portalUUID, HttpServletRequest req) {
        String clientIp = clientIpResolver.resolve(req);
        if (!rateLimiterService.resolvePublicMiniBucket(clientIp).tryConsume(1)) {
            throw new CustomException("Rate limit exceeded. Try again later.", HttpStatus.TOO_MANY_REQUESTS);
        }
        RequestPortal requestPortal = requestPortalService.findByUuidByUser(portalUUID).get();
        if (requestPortal.getFields().stream().anyMatch(requestPortalField ->
                requestPortalField.getLocation() != null && requestPortalField.getType().equals(PortalFieldType.LOCATION)))
            throw new CustomException("This portal is not configured to show locations", HttpStatus.FORBIDDEN);
        return locationRepository.findByCompany_Id(requestPortal.getCompany().getId());
    }

    @Transactional
    public void deleteByIdAndUser(Long id, User user) {
        Optional<Location> optionalLocation = locationRepository.findById(id);
        if (optionalLocation.isPresent()) {
            Location savedLocation = optionalLocation.get();
            if (savedLocation.canBeDeletedBy(user)) {
                locationRepository.deleteById(id);
            } else throw new CustomException("Forbidden", HttpStatus.FORBIDDEN);
        } else throw new CustomException("Location not found", HttpStatus.NOT_FOUND);
    }
}

