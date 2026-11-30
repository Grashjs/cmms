package com.grash.service;

import com.grash.exception.CustomException;
import com.grash.model.File;
import com.grash.utils.Helper;
import io.minio.*;
import io.minio.errors.*;
import com.grash.storage.AttachmentLinks;
import com.grash.storage.AttachmentPolicy;
import com.grash.storage.AttachmentContent;
import com.grash.storage.AttachmentObject;
import com.grash.storage.AttachmentPresentationService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;

import jakarta.annotation.PostConstruct;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.InvalidKeyException;
import java.security.NoSuchAlgorithmException;
import java.util.Map;
import java.util.Optional;
import java.util.Objects;

@Service
@RequiredArgsConstructor
@Slf4j
public class MinioService implements StorageService {
    @Value("${storage.minio.endpoint}")
    private String minioEndpoint;
    @Value("${storage.minio.bucket}")
    private String minioBucket;
    @Value("${storage.minio.access-key}")
    private String minioAccessKey;
    @Value("${storage.minio.secret-key}")
    private String minioSecretKey;
    private final AttachmentLinks attachmentLinks;
    private final AttachmentPresentationService presentations;
    private static final long UPLOAD_PART_BYTES = 5L * 1024 * 1024;

    private MinioClient minioClient;
    private boolean configured = false;

    @PostConstruct
    private void init() {
        if (minioEndpoint.isEmpty() || minioBucket.isEmpty() || minioAccessKey.isEmpty() || minioSecretKey.isEmpty()) {
            return;
        }
        try {
            minioClient = MinioClient.builder().endpoint(minioEndpoint)
                    .credentials(minioAccessKey, minioSecretKey).build();
            // Check if the bucket exists, create if it doesn't
            boolean found = minioClient.bucketExists(BucketExistsArgs.builder().bucket(minioBucket).build());
            if (!found) {
                minioClient.makeBucket(MakeBucketArgs.builder().bucket(minioBucket).build());
            }
            configured = true;
        } catch (MinioException | IOException | InvalidKeyException | NoSuchAlgorithmException e) {
            throw new CustomException("Error configuring MinIO: " + e.getMessage(), HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    public String upload(MultipartFile file, String folder) {
        checkIfConfigured();

        if (file == null || file.isEmpty()) {
            throw new CustomException("Uploaded file is empty.", HttpStatus.BAD_REQUEST);
        }

        String filePath = Helper.generateUniqueFilePath(file.getOriginalFilename(), folder);
        var type = presentations.inspect(file);
        try (InputStream input = file.getInputStream()) {
            put(input, file.getSize(), filePath, file.getOriginalFilename(), type);
            return filePath;
        } catch (MinioException | IOException | InvalidKeyException | NoSuchAlgorithmException e) {
            log.error("MinIO error during upload to {}", filePath, e);
            throw new CustomException("Failed to save the file to storage.", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    public String upload(byte[] data, String fileName, String folder) {
        checkIfConfigured();

        if (data == null || data.length == 0) {
            throw new CustomException("Uploaded file is empty.", HttpStatus.BAD_REQUEST);
        }

        String filePath = Helper.generateUniqueFilePath(fileName, folder);
        try {
            put(new ByteArrayInputStream(data), data.length, filePath, fileName, presentations.inspect(data));
            return filePath;
        } catch (MinioException | IOException | InvalidKeyException | NoSuchAlgorithmException e) {
            log.error("MinIO error during upload to {}", filePath, e);
            throw new CustomException("Failed to save the file to storage.", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    public void uploadAt(byte[] data, String filePath, String contentType) {
        checkIfConfigured();

        if (data == null || data.length == 0) {
            throw new CustomException("Uploaded file is empty.", HttpStatus.BAD_REQUEST);
        }

        try {
            put(new ByteArrayInputStream(data), data.length, filePath, filePath, presentations.inspect(data));
        } catch (MinioException | IOException | InvalidKeyException | NoSuchAlgorithmException e) {
            log.error("MinIO error during upload to {}", filePath, e);
            throw new CustomException("Failed to save the file to storage.", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    private void put(InputStream input, long size, String path, String filename, Optional<String> type)
            throws MinioException, IOException, InvalidKeyException, NoSuchAlgorithmException {
        // Every application write, including uploadAt replacement, starts a new revision.
        String revision = AttachmentObject.newRevision();
        ObjectWriteResponse written = minioClient.putObject(PutObjectArgs.builder()
                .bucket(minioBucket).object(path).stream(input, size, UPLOAD_PART_BYTES).preloadData(false)
                .contentType(AttachmentPolicy.DOWNLOAD_TYPE).headers(AttachmentPolicy.storageHeaders(filename))
                .userMetadata(Map.of(AttachmentObject.REVISION_METADATA, revision)).build());
        if (written != null && type.isPresent() && size <= AttachmentPolicy.MAX_IMAGE_BYTES) {
            AttachmentObject stored = writtenObject(path, revision, written, size);
            if (stored != null) presentations.remember(stored, type.get());
        }
    }

    private AttachmentObject writtenObject(String path, String revision, ObjectWriteResponse written, long size) {
        try {
            StatObjectResponse stat = minioClient.statObject(StatObjectArgs.builder().bucket(minioBucket).object(path).build());
            // Never associate the result of inspecting one upload with a concurrent replacement.
            if (stat.size() != size || !revision.equals(stat.headers().get("x-amz-meta-" + AttachmentObject.REVISION_METADATA))
                    || !Objects.equals(written.etag(), stat.etag())
                    || !Objects.equals(written.versionId(), stat.versionId())) return null;
            return objectInfo(path, stat.headers(), stat.size());
        } catch (Exception ex) {
            log.debug("Attachment verification result will be prepared later");
            return null;
        }
    }

    private AttachmentObject objectInfo(String path, okhttp3.Headers headers, long size) {
        if (headers.get("Content-Encoding") != null) return new AttachmentObject(null, size);
        return AttachmentObject.minio(minioBucket, path, headers.get("x-amz-version-id"),
                headers.get("x-amz-meta-" + AttachmentObject.REVISION_METADATA), headers.get("ETag"),
                headers.get("Last-Modified"), size);
    }

    @Override
    public AttachmentObject describeAttachment(String path) {
        checkIfConfigured();
        try {
            StatObjectResponse stat = minioClient.statObject(StatObjectArgs.builder().bucket(minioBucket).object(path).build());
            return objectInfo(path, stat.headers(), stat.size());
        } catch (ErrorResponseException ex) {
            throw new CustomException("File not found", HttpStatus.NOT_FOUND);
        } catch (Exception ex) {
            throw new CustomException("Error retrieving file", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    @Override
    public AttachmentContent openAttachment(String path) {
        checkIfConfigured();
        try {
            GetObjectResponse input = minioClient.getObject(GetObjectArgs.builder().bucket(minioBucket).object(path)
                    .extraHeaders(Map.of("Accept-Encoding", "identity")).build());
            try {
                String length = input.headers().get("Content-Length");
                long size = length == null ? -1 : Long.parseLong(length);
                return new AttachmentContent(objectInfo(path, input.headers(), size), input);
            } catch (RuntimeException ex) {
                input.close();
                throw ex;
            }
        } catch (ErrorResponseException ex) {
            throw new CustomException("File not found", HttpStatus.NOT_FOUND);
        } catch (Exception ex) {
            throw new CustomException("Error retrieving file", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    public boolean exists(String filePath) {
        checkIfConfigured();
        try {
            minioClient.statObject(
                    StatObjectArgs.builder()
                            .bucket(minioBucket)
                            .object(filePath)
                            .build()
            );
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public String generateSignedUrl(File file, long expirationMinutes) {
        return attachmentLinks.sign(file.getPath(), file.getName(), expirationMinutes);
    }

    public String generateSignedUrl(String filePath, long expirationMinutes) {
        return attachmentLinks.sign(filePath, filePath, expirationMinutes);
    }

    public InputStream openStream(String filePath) {
        checkIfConfigured();
        try {
            return minioClient.getObject(GetObjectArgs.builder().bucket(minioBucket).object(filePath).build());
        } catch (ErrorResponseException e) {
            throw new CustomException("File not found", HttpStatus.NOT_FOUND);
        } catch (Exception e) {
            throw new CustomException("Error retrieving file", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    public byte[] download(String filePath) {
        try (InputStream input = openStream(filePath)) {
            return input.readAllBytes();
        } catch (IOException e) {
            throw new CustomException("Error retrieving file", HttpStatus.INTERNAL_SERVER_ERROR);
        }
    }

    public byte[] download(File file) {
        checkIfConfigured();
        return download(file.getPath());
    }

    private void checkIfConfigured() {
        if (!configured)
            throw new CustomException("MinIO is not configured. Please define the MinIO credentials in the env " +
                    "variables",
                    HttpStatus.INTERNAL_SERVER_ERROR);
    }
}
