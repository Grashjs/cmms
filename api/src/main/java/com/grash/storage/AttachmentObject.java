package com.grash.storage;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.UUID;

/** Identity of the actual storage object represented by a HEAD or GET response. */
public record AttachmentObject(String versionKey, long size) {
    public static final String REVISION_METADATA = "atlas-object-revision";

    public static String newRevision() { return UUID.randomUUID().toString(); }

    public static boolean hasVersion(String version) {
        return version != null && !version.isBlank() && !"null".equals(version);
    }

    public static boolean hasRevision(String revision) {
        if (revision == null) return false;
        try { return UUID.fromString(revision).toString().equals(revision); }
        catch (IllegalArgumentException ex) { return false; }
    }

    public static AttachmentObject minio(String bucket, String path, String version, String revision,
                                         String etag, String modified, long size) {
        if (size < 0) return new AttachmentObject(null, size);
        if (hasVersion(version)) return new AttachmentObject(key("minio", bucket, path, "version", version), size);
        // On a non-versioned bucket the backend gives every write a new revision.
        // Do not cache a verdict for a legacy object identified only by its ETag/path.
        if (!hasRevision(revision) || etag == null || etag.isBlank() || modified == null || modified.isBlank())
            return new AttachmentObject(null, size);
        return new AttachmentObject(key("minio", bucket, path, "revision", revision,
                etag.replace("\"", ""), modified, Long.toString(size)), size);
    }

    public static AttachmentObject gcp(String bucket, String path, Long generation, long size) {
        return new AttachmentObject(generation == null || size < 0 ? null :
                key("gcp", bucket, path, generation.toString()), size);
    }

    private static String key(String... components) {
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            // Increment if the raster validation policy is tightened, so old verdicts cannot outlive it.
            digest.update("atlas-attachment-presentation-v1".getBytes(StandardCharsets.UTF_8));
            for (String component : components) {
                byte[] bytes = component.getBytes(StandardCharsets.UTF_8);
                digest.update(java.nio.ByteBuffer.allocate(Integer.BYTES).putInt(bytes.length).array());
                digest.update(bytes);
            }
            return HexFormat.of().formatHex(digest.digest());
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException("SHA-256 is required", impossible);
        }
    }
}
