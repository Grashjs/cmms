package com.grash.repository;

import com.grash.model.AttachmentPresentation;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

public interface AttachmentPresentationRepository extends JpaRepository<AttachmentPresentation, String> {
    @Modifying
    @Transactional
    @Query(value = "INSERT INTO attachment_presentation (version_key, media_type) VALUES (:key, :type) " +
            "ON CONFLICT (version_key) DO NOTHING", nativeQuery = true)
    int remember(@Param("key") String versionKey, @Param("type") String mediaType);
}
