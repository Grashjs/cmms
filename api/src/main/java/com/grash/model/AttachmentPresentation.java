package com.grash.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** Server-owned verification result, keyed by a specific storage object version. */
@Entity
@Getter
@NoArgsConstructor
@AllArgsConstructor
public class AttachmentPresentation {
    @Id
    @Column(length = 64, nullable = false, updatable = false)
    private String versionKey;

    @Column(length = 64, nullable = false)
    private String mediaType;
}
