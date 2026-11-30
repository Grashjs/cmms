package com.grash.service;

import com.google.cloud.storage.BlobInfo;
import com.google.cloud.storage.Blob;
import com.google.cloud.storage.BlobId;
import com.google.cloud.ReadChannel;
import com.google.cloud.storage.Storage;
import com.grash.storage.AttachmentLinks;
import com.grash.storage.AttachmentObject;
import com.grash.storage.AttachmentPresentationService;
import com.grash.model.File;
import io.minio.MinioClient;
import io.minio.PutObjectArgs;
import io.minio.GetObjectResponse;
import io.minio.StatObjectResponse;
import io.minio.GetObjectArgs;
import io.minio.StatObjectArgs;
import okhttp3.Headers;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.util.ReflectionTestUtils;

import java.io.InputStream;
import java.io.ByteArrayInputStream;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class StorageUploadSecurityTest {
    @Mock AttachmentLinks attachmentLinks;
    @Mock AttachmentPresentationService presentations;
    @Mock MinioClient minioClient;
    @Mock Storage storage;
    @InjectMocks MinioService minio;
    @InjectMocks GCPService gcp;

    @BeforeEach
    void configure() {
        ReflectionTestUtils.setField(minio, "minioClient", minioClient);
        ReflectionTestUtils.setField(gcp, "storage", storage);
        ReflectionTestUtils.setField(minio, "configured", true);
        ReflectionTestUtils.setField(minio, "minioBucket", "test-bucket");
        ReflectionTestUtils.setField(gcp, "configured", true);
        ReflectionTestUtils.setField(gcp, "gcpBucketName", "test-bucket");
    }

    @Test
    void bothProvidersOnlyIssueProtectedApiLinks() {
        File file = new File();
        file.setPath("company/object");
        file.setName("report.pdf");
        when(attachmentLinks.sign("company/object", "report.pdf", 10)).thenReturn("https://cmms.test/api/files/content/token");
        assertThat(minio.generateSignedUrl(file, 10)).isEqualTo("https://cmms.test/api/files/content/token");
        assertThat(gcp.generateSignedUrl(file, 10)).isEqualTo("https://cmms.test/api/files/content/token");
        verify(attachmentLinks, times(2)).sign("company/object", "report.pdf", 10);
        verifyNoInteractions(minioClient, storage);
    }

    @Test
    void generatedAndReplacementUploadsAlsoForceDownload() throws Exception {
        byte[] bytes = "<svg/>".getBytes();
        minio.upload(bytes, "generated.pdf", "reports");
        minio.uploadAt(bytes, "old/logo.png", "image/png");
        gcp.upload(bytes, "generated.pdf", "reports");
        gcp.uploadAt(bytes, "old/logo.png", "image/png");
        ArgumentCaptor<PutObjectArgs> minioArgs = ArgumentCaptor.forClass(PutObjectArgs.class);
        verify(minioClient, times(2)).putObject(minioArgs.capture());
        for (PutObjectArgs args : minioArgs.getAllValues()) {
            assertThat(args.contentType()).isEqualTo("application/octet-stream");
            assertThat(args.headers().get("Content-Disposition")).isNotEmpty().allMatch(value -> value.startsWith("attachment;"));
        }
        ArgumentCaptor<BlobInfo> gcpArgs = ArgumentCaptor.forClass(BlobInfo.class);
        verify(storage, times(2)).create(gcpArgs.capture(), any(byte[].class), any(Storage.BlobTargetOption.class));
        for (BlobInfo args : gcpArgs.getAllValues()) {
            assertThat(args.getContentType()).isEqualTo("application/octet-stream");
            assertThat(args.getContentDisposition()).startsWith("attachment;");
        }
    }

    @Test
    void minioDoesNotTrustTheClientMimeOrExtension() throws Exception {
        minio.upload(disguisedHtml(), "company 1");
        ArgumentCaptor<PutObjectArgs> args = ArgumentCaptor.forClass(PutObjectArgs.class);
        verify(minioClient).putObject(args.capture());
        assertThat(args.getValue().contentType()).isEqualTo("application/octet-stream");
        assertThat(args.getValue().headers().get("Content-Disposition")).allMatch(v -> v.startsWith("attachment;"));
        assertThat(args.getValue().headers().get("Cache-Control")).contains("private, no-store");
    }

    @Test
    void gcpDoesNotTrustTheClientMimeOrExtension() throws Exception {
        gcp.upload(disguisedHtml(), "company 1");
        ArgumentCaptor<BlobInfo> args = ArgumentCaptor.forClass(BlobInfo.class);
        verify(storage).createFrom(args.capture(), any(InputStream.class), eq(2 * 1024 * 1024), any(Storage.BlobWriteOption.class));
        assertThat(args.getValue().getContentType()).isEqualTo("application/octet-stream");
        assertThat(args.getValue().getContentDisposition()).startsWith("attachment;");
        assertThat(args.getValue().getCacheControl()).isEqualTo("private, no-store");
    }

    @Test
    void minioHeadAndGetUseTheSameStoredObjectIdentity() throws Exception {
        byte[] bytes = {1, 2, 3};
        String revision = AttachmentObject.newRevision();
        Headers headers = new Headers.Builder().add("Content-Length", "3")
                .add("ETag", "\"fixture-etag\"").add("Last-Modified", "Wed, 18 Nov 2026 10:00:00 GMT")
                .add("x-amz-meta-" + AttachmentObject.REVISION_METADATA, revision).build();
        when(minioClient.statObject(any(StatObjectArgs.class))).thenReturn(new StatObjectResponse(headers, "test-bucket", null, "object"));
        var stream = spy(new ByteArrayInputStream(bytes));
        when(minioClient.getObject(any(GetObjectArgs.class))).thenReturn(new GetObjectResponse(headers, "test-bucket", null, "object", stream));

        var info = minio.describeAttachment("object");
        verify(minioClient, never()).getObject(any());
        try (var content = minio.openAttachment("object")) {
            assertThat(content.object()).isEqualTo(info);
            assertThat(info.versionKey()).isNotBlank();
            assertThat(content.stream().readAllBytes()).isEqualTo(bytes);
        }
        verify(stream).close();
    }

    @Test
    void gcpHeadDoesNotReadBodyAndGetPinsTheDescribedGeneration() throws Exception {
        Blob blob = mock(Blob.class);
        when(blob.getName()).thenReturn("object");
        when(blob.getSize()).thenReturn(123L);
        when(blob.getGeneration()).thenReturn(42L);
        when(storage.get(BlobId.of("test-bucket", "object"))).thenReturn(blob);
        ReadChannel channel = mock(ReadChannel.class);
        when(blob.reader(Blob.BlobSourceOption.generationMatch(), Blob.BlobSourceOption.shouldReturnRawInputStream(true)))
                .thenReturn(channel);

        var info = gcp.describeAttachment("object");
        assertThat(info).isEqualTo(AttachmentObject.gcp("test-bucket", "object", 42L, 123L));
        verify(blob, never()).reader(any(Blob.BlobSourceOption[].class));
        try (var content = gcp.openAttachment("object")) {
            assertThat(content.object()).isEqualTo(info);
            verify(channel).setChunkSize(2 * 1024 * 1024);
        }
        verify(channel).close();
    }

    @Test
    void gcpRecordsVerifiedTypeAgainstTheGenerationReturnedByUpload() {
        byte[] bytes = {1, 2, 3};
        when(presentations.inspect(bytes)).thenReturn(Optional.of("image/png"));
        Blob blob = mock(Blob.class);
        when(blob.getName()).thenReturn("object");
        when(blob.getSize()).thenReturn(3L);
        when(blob.getGeneration()).thenReturn(42L);
        when(storage.create(any(BlobInfo.class), eq(bytes), any(Storage.BlobTargetOption.class))).thenReturn(blob);

        gcp.uploadAt(bytes, "object", "image/png");

        verify(presentations).remember(AttachmentObject.gcp("test-bucket", "object", 42L, 3L), "image/png");
    }

    private MockMultipartFile disguisedHtml() {
        return new MockMultipartFile("files", "report.pdf", "application/pdf",
                "<!doctype html><script>document.title='harmless-marker'</script>".getBytes());
    }
}
