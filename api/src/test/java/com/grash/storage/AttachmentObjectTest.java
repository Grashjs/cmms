package com.grash.storage;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class AttachmentObjectTest {
    @Test
    void gcpVersionsAreScopedToBucketPathAndGeneration() {
        var first = AttachmentObject.gcp("bucket", "object", 10L, 64);
        assertThat(first.versionKey()).isNotBlank();
        assertThat(first).isEqualTo(AttachmentObject.gcp("bucket", "object", 10L, 64));
        assertThat(first.versionKey()).isNotEqualTo(AttachmentObject.gcp("bucket", "object", 11L, 64).versionKey());
        assertThat(first.versionKey()).isNotEqualTo(AttachmentObject.gcp("other", "object", 10L, 64).versionKey());
    }

    @Test
    void minioNeverUsesOnlyPathAndEtagForAnUnversionedObject() {
        assertThat(AttachmentObject.minio("bucket", "object", null, null, "etag", "date", 64).versionKey()).isNull();
        String revision = AttachmentObject.newRevision();
        var first = AttachmentObject.minio("bucket", "object", null, revision, "etag", "date", 64);
        assertThat(first.versionKey()).isNotBlank();
        assertThat(first).isEqualTo(AttachmentObject.minio("bucket", "object", null, revision, "\"etag\"", "date", 64));
        assertThat(first.versionKey()).isNotEqualTo(AttachmentObject.minio("bucket", "object", null,
                AttachmentObject.newRevision(), "etag", "date", 64).versionKey());
        assertThat(first.versionKey()).isNotEqualTo(AttachmentObject.minio("bucket", "object", null,
                revision, "etag", "other date", 64).versionKey());
    }

    @Test
    void nativeMinioVersionsNeedNoLegacyMarker() {
        var first = AttachmentObject.minio("bucket", "object", "version-1", null, "etag", "date", 64);
        assertThat(first.versionKey()).isNotBlank();
        assertThat(first.versionKey()).isNotEqualTo(AttachmentObject.minio("bucket", "object",
                "version-2", null, "etag", "date", 64).versionKey());
    }
}
