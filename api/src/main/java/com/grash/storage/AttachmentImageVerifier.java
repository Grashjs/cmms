package com.grash.storage;

import org.springframework.stereotype.Component;

import java.io.BufferedInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Optional;
import java.util.concurrent.Semaphore;
import java.util.concurrent.TimeUnit;

/** Only candidate-image decodes are limited; no download or normal document waits for a slot. */
@Component
public class AttachmentImageVerifier {
    private final Semaphore decoders = new Semaphore(1, true);

    /** Empty means deferred, not a verified download result. The caller owns the source stream. */
    public Optional<String> inspect(InputStream source, long size) throws IOException {
        if (size <= 0 || size > AttachmentPolicy.MAX_IMAGE_BYTES) return Optional.of(AttachmentPolicy.DOWNLOAD_TYPE);
        var input = new BufferedInputStream(source);
        input.mark(12);
        byte[] header = input.readNBytes(12);
        input.reset();
        if (!AttachmentPolicy.rasterCandidate(header)) return Optional.of(AttachmentPolicy.DOWNLOAD_TYPE);

        try {
            if (!decoders.tryAcquire(30, TimeUnit.SECONDS)) return Optional.empty();
        } catch (InterruptedException ex) {
            Thread.currentThread().interrupt();
            return Optional.empty();
        }
        try {
            String type = AttachmentPolicy.verifiedImageType(input, size);
            return Optional.of(type == null ? AttachmentPolicy.DOWNLOAD_TYPE : type);
        } finally {
            decoders.release();
        }
    }
}
