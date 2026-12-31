package com.grash.mapper;

import com.grash.dto.GeneralPreferencesPatchDTO;
import com.grash.model.GeneralPreferences;
import org.mapstruct.BeanMapping;
import org.mapstruct.Mapper;
import org.mapstruct.MappingTarget;
import org.mapstruct.Mappings;
import org.mapstruct.NullValuePropertyMappingStrategy;

@Mapper(componentModel = "spring")
public interface GeneralPreferencesMapper {
    @BeanMapping(nullValuePropertyMappingStrategy = NullValuePropertyMappingStrategy.IGNORE)
    GeneralPreferences updateGeneralPreferences(@MappingTarget GeneralPreferences entity, GeneralPreferencesPatchDTO dto);

    @Mappings({})
    GeneralPreferencesPatchDTO toPatchDto(GeneralPreferences model);
}
