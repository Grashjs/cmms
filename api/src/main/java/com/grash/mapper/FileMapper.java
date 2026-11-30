package com.grash.mapper;

import com.grash.dto.FileMiniDTO;
import com.grash.dto.FileShowDTO;
import com.grash.dto.FileThumbnailDTO;
import com.grash.factory.StorageServiceFactory;
import com.grash.model.File;
import com.grash.service.StorageService;
import org.mapstruct.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.annotation.Lazy;

@Mapper(componentModel = "spring")
public abstract class FileMapper {

    @Lazy
    @Autowired
    private StorageServiceFactory storageServiceFactory;

    private final Integer expirationInMinutes = 60 * 3;


    @Mappings({})
    public abstract FileMiniDTO toMiniDto(File model);

    public abstract FileShowDTO toShowDto(File model);

    @AfterMapping
    protected FileShowDTO toShowDto(File model, @MappingTarget FileShowDTO target) {
        target.setUrl(getSignedUrl(model));
        return target;
    }

    @AfterMapping
    protected FileMiniDTO toMiniDto(File model, @MappingTarget FileMiniDTO target) {
        target.setUrl(getSignedUrl(model));
        return target;
    }

    private String getSignedUrl(File file) {
        StorageService storageService = storageServiceFactory.getStorageService();
        return storageService.generateSignedUrl(file, expirationInMinutes);
    }

    @Named("toThumbnailDto")
    public FileThumbnailDTO toThumbnailDto(File model) {
        if (model == null) return null;
        FileThumbnailDTO dto = new FileThumbnailDTO();
        dto.setId(model.getId());
        dto.setName(model.getName());
        dto.setUrl(getSignedUrl(model));
        dto.setThumbnailUrl(dto.getUrl());
        return dto;
    }

}
