package com.grash.service;

import com.grash.exception.CustomException;
import io.minio.MinioClient;
import io.minio.StatObjectArgs;
import io.minio.errors.ErrorResponseException;
import io.minio.messages.ErrorResponse;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.parallel.Isolated;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.IOException;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@Isolated
class MinioServiceTest {
    @Test
    void missingObjectAndStorageOutageAreReportedSeparately() throws Exception {
        var service = new MinioService(mock(CacheService.class));
        var client = mock(MinioClient.class);
        var missing = new ErrorResponseException(
                new ErrorResponse("NoSuchKey", "Object missing", null, null, null, null, null), null, "");
        when(client.statObject(any(StatObjectArgs.class))).thenThrow(missing, new IOException("Storage unavailable"));
        var previous = ReflectionTestUtils.getField(MinioService.class, "configured");
        ReflectionTestUtils.setField(MinioService.class, "configured", true);
        ReflectionTestUtils.setField(service, "minioClient", client);
        ReflectionTestUtils.setField(service, "minioBucket", "offline-test");
        try {
            var absent = assertThrows(CustomException.class, () -> service.stat("missing.pdf"));
            assertEquals(HttpStatus.NOT_FOUND, absent.getHttpStatus());
            assertEquals("FILE_NOT_FOUND", absent.getMessage());
            var unavailable = assertThrows(CustomException.class, () -> service.stat("file.pdf"));
            assertEquals(HttpStatus.SERVICE_UNAVAILABLE, unavailable.getHttpStatus());
            assertEquals("FILE_STORAGE_UNAVAILABLE", unavailable.getMessage());
        } finally {
            ReflectionTestUtils.setField(MinioService.class, "configured", previous);
        }
    }
}
