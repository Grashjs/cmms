package com.grash.mapper;

import com.grash.dto.AssetShowDTO;
import com.grash.dto.LocationMiniDTO;
import com.grash.dto.LocationPatchDTO;
import com.grash.dto.LocationPostDTO;
import com.grash.dto.LocationShowDTO;
import com.grash.model.Asset;
import com.grash.model.Location;
import com.grash.service.AssetService;
import com.grash.service.LocationService;
import org.mapstruct.*;

import java.util.Set;

@Mapper(componentModel = "spring", uses = {CustomerMapper.class, VendorMapper.class, UserMapper.class,
        TeamMapper.class, FileMapper.class, CustomFieldValueMapper.class})
public interface LocationMapper {
    Location updateLocation(@MappingTarget Location entity, LocationPatchDTO dto);

    @Mappings({})
    LocationPatchDTO toPatchDto(Location model);

    @Mapping(target = "image", source = "image", qualifiedByName = "toThumbnailDto")
    LocationShowDTO toShowDto(Location model, @Context LocationService locationService);

    @Mapping(target = "image", source = "image", qualifiedByName = "toThumbnailDto")
    LocationShowDTO toTreeShowDto(Location model, @Context Set<Long> parentIdsWithVisibleChildren);

    @Mapping(source = "parentLocation.id", target = "parentId")
    LocationMiniDTO toMiniDto(Location model);

    Location fromPostDto(LocationPostDTO dto);

    @AfterMapping
    default LocationShowDTO toShowDto(Location model, @MappingTarget LocationShowDTO target,
                                      @Context LocationService locationService) {
        target.setHasChildren(locationService.hasChildren(model.getId()));
        return target;
    }

    @AfterMapping
    default void populateVisibleChildren(Location model, @MappingTarget LocationShowDTO target,
                                         @Context Set<Long> parentIdsWithVisibleChildren) {
        target.setHasChildren(parentIdsWithVisibleChildren.contains(model.getId()));
    }
}
