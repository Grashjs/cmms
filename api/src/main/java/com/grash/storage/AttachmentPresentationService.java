package com.grash.storage;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.grash.model.AttachmentPresentation;
import com.grash.repository.AttachmentPresentationRepository;
import com.grash.service.StorageService;
import jakarta.annotation.PreDestroy;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.time.Duration;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.*;

/** Persistent verdicts are shared by API instances, but no byte arrays/images are cached. */
@Service
@RequiredArgsConstructor
@Slf4j
public class AttachmentPresentationService {
    private final AttachmentPresentationRepository repository;
    private final AttachmentImageVerifier verifier;
    private final Cache<String, String> cache = Caffeine.newBuilder().maximumSize(10_000)
            .expireAfterAccess(Duration.ofHours(1)).build();
    private final Set<String> pending = ConcurrentHashMap.newKeySet();
    private final ExecutorService legacyWorker = new ThreadPoolExecutor(1, 1, 0, TimeUnit.SECONDS,
            new ArrayBlockingQueue<>(32), work -> {
        Thread thread = new Thread(work, "attachment-presentation");
        thread.setDaemon(true);
        return thread;
    });

    public Optional<String> inspect(MultipartFile file) {
        if (file.getSize() > AttachmentPolicy.MAX_IMAGE_BYTES) return Optional.of(AttachmentPolicy.DOWNLOAD_TYPE);
        try (var source = file.getInputStream()) {
            return verifier.inspect(source, file.getSize());
        } catch (IOException ex) {
            return Optional.empty(); // The original may still be uploaded and safely downloaded.
        }
    }

    public Optional<String> inspect(byte[] data) {
        try {
            return verifier.inspect(new ByteArrayInputStream(data), data.length);
        } catch (IOException ex) {
            return Optional.empty();
        }
    }

    public Optional<String> knownType(AttachmentObject object) {
        if (!eligible(object)) return Optional.of(AttachmentPolicy.DOWNLOAD_TYPE);
        String key = object.versionKey();
        try {
            return Optional.ofNullable(cache.get(key, unused -> repository.findById(key)
                    .map(AttachmentPresentation::getMediaType).map(this::safeType).orElse(null)));
        } catch (RuntimeException ex) {
            // A signed link can still serve a safe download when the verdict store is unavailable.
            log.debug("Attachment presentation lookup unavailable");
            return Optional.empty();
        }
    }

    public void remember(AttachmentObject object, String type) {
        if (!eligible(object)) return;
        String key = object.versionKey();
        String safe = safeType(type);
        String persisted = repository.remember(key, safe) == 1 ? safe : repository.findById(key)
                .map(AttachmentPresentation::getMediaType).map(this::safeType).orElse(AttachmentPolicy.DOWNLOAD_TYPE);
        // Do not publish a result from a file upload transaction that could roll back.
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void afterCommit() { cache.put(key, persisted); }
            });
        } else cache.put(key, persisted);
    }

    /** Old objects are delivered as downloads until a bounded background inspection succeeds. */
    public void prepareLegacy(StorageService storage, String path, AttachmentObject expected) {
        if (!eligible(expected) || !pending.add(expected.versionKey())) return;
        try {
            legacyWorker.execute(() -> {
                try {
                    if (knownType(expected).isPresent()) return;
                    try (AttachmentContent content = storage.openAttachment(path)) {
                        if (!expected.equals(content.object())) return;
                        verifier.inspect(content.stream(), expected.size()).ifPresent(type -> remember(expected, type));
                    }
                } catch (IOException | RuntimeException ex) {
                    log.debug("Deferred attachment inspection was not completed");
                } finally {
                    pending.remove(expected.versionKey());
                }
            });
        } catch (RejectedExecutionException queueFull) {
            pending.remove(expected.versionKey()); // Never wait for validation in the response path.
        }
    }

    private boolean eligible(AttachmentObject object) {
        return object.versionKey() != null && object.size() > 0 && object.size() <= AttachmentPolicy.MAX_IMAGE_BYTES;
    }

    private String safeType(String type) {
        return AttachmentPolicy.inlineType(type) ? type : AttachmentPolicy.DOWNLOAD_TYPE;
    }

    @PreDestroy
    void shutdown() { legacyWorker.shutdownNow(); }
}
