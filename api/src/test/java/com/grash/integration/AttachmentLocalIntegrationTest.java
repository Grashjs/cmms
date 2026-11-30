package com.grash.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.grash.dto.license.LicenseEntitlement;
import com.grash.dto.license.LicensingState;
import com.grash.model.RequestPortal;
import com.grash.model.RequestPortalField;
import com.grash.model.enums.PortalFieldType;
import com.grash.repository.RequestPortalRepository;
import com.grash.repository.AttachmentPresentationRepository;
import com.grash.repository.UserRepository;
import com.grash.service.LicenseService;
import com.grash.service.MinioService;
import com.grash.storage.AttachmentLinks;
import com.grash.storage.AttachmentPolicy;
import com.grash.storage.StorageMetadataMigration;
import io.minio.*;
import io.minio.http.Method;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.net.http.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.time.Duration;
import java.util.*;
import java.util.stream.Collectors;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

/** Opt-in local journey. Requires disposable PostgreSQL/MinIO/Nginx; never point it at real data. */
@EnabledIfEnvironmentVariable(named = "CMMS_LOCAL_ATTACHMENT_TEST", matches = "true")
@ActiveProfiles("test")
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.DEFINED_PORT, properties = {
        "spring.config.location=classpath:application-test.yml", "server.port=8098", "server.address=0.0.0.0",
        "spring.datasource.url=jdbc:postgresql://127.0.0.1:55439/attachment_test",
        "spring.datasource.username=attachment_test", "spring.datasource.password=attachment_test_only",
        "spring.jackson.serialization.fail-on-empty-beans=false", "springdoc.pre-loading-enabled=false",
        "spring.jpa.show-sql=false", "spring.jpa.properties.hibernate.format_sql=false",
        "api.host=http://127.0.0.1:3007/api", "frontend.url=http://127.0.0.1:3007",
        "allowed-organization-admins=", "license-key=", "intercom.token=", "ldap.sync.enabled=false",
        "storage.minio.endpoint=http://127.0.0.1:59000", "storage.minio.bucket=attachment-security-test",
        "storage.minio.access-key=attachment-test", "storage.minio.secret-key=attachment-test-password",
        "security.rate-limit.enabled=true", "security.recaptcha-secret-key=", "mail.enable=false"
})
class AttachmentLocalIntegrationTest {
    @Autowired MinioService storage;
    @Autowired AttachmentLinks links;
    @Autowired UserRepository users;
    @Autowired RequestPortalRepository portals;
    @Autowired AttachmentPresentationRepository presentationRepository;
    @Autowired PlatformTransactionManager transactions;
    // Only commercial entitlement checks are simulated. HTTP/security, persistence and storage are real.
    @MockitoSpyBean LicenseService license;
    private final ObjectMapper json = new ObjectMapper();
    private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build();
    private final String api = "http://127.0.0.1:8098";
    private final String bucket = "attachment-security-test";

    @Test
    void realUploadsDeliveryAndMigration() throws Exception {
        when(license.hasEntitlement(any())).thenReturn(true);
        when(license.getLicensingState()).thenReturn(LicensingState.builder().hasLicense(true).valid(true)
                .planName("Local test").usersCount(300).entitlements(Arrays.stream(LicenseEntitlement.values())
                        .map(Enum::name).collect(Collectors.toSet())).build());
        String email = "attachment-" + UUID.randomUUID() + "@example.com";
        String password = "Local-attachment-2026!";
        JsonNode signup = postJson("/auth/signup", Map.of("email", email, "password", password,
                "firstName", "Attachment", "lastName", "Test", "phone", "00000000",
                "companyName", "Attachment test", "employeesCount", 1, "timeZone", "UTC"));
        assertThat(signup.path("success").asBoolean()).isTrue();
        String jwt = postJson("/auth/signin", Map.of("email", email, "password", password, "type", "CLIENT"))
                .path("accessToken").asText();
        assertThat(jwt).isNotBlank();
        String portalUuid = UUID.randomUUID().toString();
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            RequestPortal portal = new RequestPortal();
            portal.setCompany(users.findByEmailIgnoreCase(email).orElseThrow().getCompany());
            portal.setTitle("Harmless attachment test");
            portal.setUuid(portalUuid);
            RequestPortalField field = new RequestPortalField();
            field.setCompany(portal.getCompany());
            field.setType(PortalFieldType.FILES);
            field.setRequestPortal(portal);
            portal.getFields().add(field);
            portals.saveAndFlush(portal);
        });

        byte[] html = "<!doctype html><script>localStorage.setItem('attachment-executed','yes')</script>Harmless test"
                .getBytes(StandardCharsets.UTF_8);
        byte[] svg = "<svg xmlns='http://www.w3.org/2000/svg' onload=\"localStorage.setItem('attachment-executed','yes')\"><rect width='2' height='2'/></svg>"
                .getBytes(StandardCharsets.UTF_8);
        List<Fixture> fixtures = new ArrayList<>(List.of(
                new Fixture("active.html", "text/html", html, null),
                new Fixture("fake.pdf", "application/pdf", html, null),
                new Fixture("fake.png", "image/png", svg, null),
                new Fixture("active.svg", "image/svg+xml", svg, null),
                new Fixture("unknown.txt", "text/plain", "unrecognized".getBytes(), null),
                new Fixture("truncated.gif", "image/gif", "GIF89a<html>test</html>".getBytes(), null)));
        for (String format : List.of("png", "jpeg", "gif")) {
            var bytes = new ByteArrayOutputStream();
            ImageIO.write(new BufferedImage(3, 2, BufferedImage.TYPE_INT_RGB), format, bytes);
            fixtures.add(new Fixture("real-" + format + ".html", "text/html", bytes.toByteArray(), "image/" + format));
        }
        byte[] webp = Base64.getDecoder().decode("UklGRjgAAABXRUJQVlA4ICwAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+5fo/+ema8wf5Of/OwbEu14AAAA==");
        fixtures.add(new Fixture("real-webp.pdf", "application/pdf", webp, "image/webp"));

        JsonNode publicFiles = upload("/files/upload/request-portal/" + portalUuid + "?type=OTHER", fixtures, null);
        JsonNode privateFiles = upload("/files/upload?type=OTHER&hidden=false", List.of(fixtures.get(1)), jwt);
        assertThat(privateFiles.size()).isEqualTo(1);
        for (int i = 0; i < fixtures.size(); i++) {
            Fixture fixture = fixtures.get(i);
            String url = publicFiles.get(i).path("url").asText();
            assertThat(url).startsWith("http://127.0.0.1:3007/api/files/content/");
            checkResponse(url, fixture);
            checkResponse(url.replace("http://127.0.0.1:3007/api", api), fixture);
        }
        checkResponse(privateFiles.get(0).path("url").asText(), fixtures.get(1));
        String overrideAttempt = publicFiles.get(0).path("url").asText()
                + "?response-content-type=text/html&response-content-disposition=inline";
        checkResponse(overrideAttempt, fixtures.get(0));
        // Existing bytes/metadata and provider-signed URLs, independently of the upload pipeline.
        try (MinioClient client = MinioClient.builder().endpoint("http://127.0.0.1:59000")
                .credentials("attachment-test", "attachment-test-password").build()) {
            client.putObject(PutObjectArgs.builder().bucket(bucket).object("legacy.html")
                    .stream(new ByteArrayInputStream(html), html.length, -1).contentType("text/html").build());
            String legacyGateway = links.sign("legacy.html", "legacy.html", 5);
            checkResponse(legacyGateway, fixtures.get(0));
            String direct = client.getPresignedObjectUrl(GetPresignedObjectUrlArgs.builder().method(Method.GET)
                    .bucket(bucket).object("legacy.html").expiry(300).build());
            String proxySigned;
            try (MinioClient signer = MinioClient.builder().endpoint("http://minio:9000").region("us-east-1")
                    .credentials("attachment-test", "attachment-test-password").build()) {
                proxySigned = signer.getPresignedObjectUrl(GetPresignedObjectUrlArgs.builder().method(Method.GET)
                        .bucket(bucket).object("legacy.html").expiry(300).build())
                        .replace("http://minio:9000", "http://127.0.0.1:3007/storage");
            }
            checkResponse(proxySigned, fixtures.get(0));
            byte[] before;
            try (var input = client.getObject(GetObjectArgs.builder().bucket(bucket).object("legacy.html").build())) {
                before = input.readAllBytes();
            }
            assertThat(StorageMetadataMigration.minio(client, bucket, "", false).changed()).isGreaterThan(0);
            assertThat(client.statObject(StatObjectArgs.builder().bucket(bucket).object("legacy.html").build()).contentType()).isEqualTo("text/html");
            assertThat(StorageMetadataMigration.minio(client, bucket, "", true).changed()).isGreaterThan(0);
            assertThat(StorageMetadataMigration.minio(client, bucket, "", false).changed()).isZero();
            try (var input = client.getObject(GetObjectArgs.builder().bucket(bucket).object("legacy.html").build())) {
                assertThat(input.readAllBytes()).isEqualTo(before);
            }
            HttpResponse<byte[]> directResponse = get(direct);
            assertThat(directResponse.statusCode()).isEqualTo(200);
            assertThat(directResponse.headers().firstValue("Content-Type").orElse("")).isEqualTo(AttachmentPolicy.DOWNLOAD_TYPE);
            assertThat(directResponse.headers().firstValue("Content-Disposition").orElse("")).startsWith("attachment;");
            // No pretend CSP on a native provider response: the public app always uses the API gateway.
            assertThat(get("http://127.0.0.1:59000/" + bucket + "/legacy.html").statusCode()).isEqualTo(403);
        }

        // Generated PDFs and exports use the same byte[] storage overload.
        var pdf = new ByteArrayOutputStream();
        try (var document = new com.itextpdf.kernel.pdf.PdfDocument(new com.itextpdf.kernel.pdf.PdfWriter(pdf))) {
            document.addNewPage();
        }
        String generated = storage.upload(pdf.toByteArray(), "Work Order Report.pdf", "generated");
        String reportUrl = storage.generateSignedUrl(generated, 5);
        checkResponse(reportUrl, new Fixture("report.pdf", "application/pdf", pdf.toByteArray(), null));
        byte[] csv = "Name,Count\nHarmless,1\n".getBytes(StandardCharsets.UTF_8);
        String exportUrl = storage.uploadAndSign(new org.springframework.mock.web.MockMultipartFile(
                "file", "export.csv", "text/csv", csv), "exports");
        checkResponse(exportUrl, new Fixture("export.csv", "text/csv", csv, null));
        String expired = links.sign("legacy.html", "legacy.html", 5);
        String invalid = expired.substring(0, expired.length() - 8) + "invalid!";
        assertThat(get(invalid).statusCode()).isEqualTo(403);
        assertThat(get(invalid).headers().firstValue("Content-Security-Policy").orElse("")).isEqualTo(AttachmentPolicy.CSP);

    }

    @Test
    void persistedImageVerdictFollowsStoredVersionAndLegacyImagesArePreparedOnce() throws Exception {
        var image = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(8, 8, BufferedImage.TYPE_INT_RGB), "png", image);
        byte[] png = image.toByteArray();
        String uploaded = storage.upload(png, "photo.png", "presentation-test");
        String url = storage.generateSignedUrl(uploaded, 10);
        String initialVersion = storage.describeAttachment(uploaded).versionKey();
        assertThat(presentationRepository.findById(initialVersion)).get()
                .satisfies(verdict -> assertThat(verdict.getMediaType()).isEqualTo("image/png"));
        checkResponse(url, new Fixture("photo.png", "image/png", png, "image/png"));
        checkResponse(url, new Fixture("photo.png", "image/png", png, "image/png"));

        byte[] text = "ordinary replacement".getBytes(StandardCharsets.UTF_8);
        storage.uploadAt(text, uploaded, "text/plain");
        String replacementVersion = storage.describeAttachment(uploaded).versionKey();
        assertThat(replacementVersion).isNotEqualTo(initialVersion);
        checkResponse(url, new Fixture("replacement.txt", "text/plain", text, null));

        String legacy = "legacy/photo-" + UUID.randomUUID() + ".png";
        try (MinioClient client = MinioClient.builder().endpoint("http://127.0.0.1:59000")
                .credentials("attachment-test", "attachment-test-password").build()) {
            try {
                // Simulate an existing, private, unversioned file with no recorded presentation.
                client.putObject(PutObjectArgs.builder().bucket(bucket).object(legacy)
                        .stream(new ByteArrayInputStream(png), png.length, -1)
                        .headers(AttachmentPolicy.storageHeaders("legacy.png"))
                        .contentType(AttachmentPolicy.DOWNLOAD_TYPE).build());
                String legacyUrl = links.sign(legacy, "legacy.png", 10);
                checkResponse(legacyUrl, new Fixture("legacy.png", "image/png", png, null));
                assertThat(StorageMetadataMigration.minio(client, bucket, legacy, true).changed()).isEqualTo(1);
                assertThat(StorageMetadataMigration.minio(client, bucket, legacy, false).changed()).isZero();

                // The first access never waits for the decoder and remains a protected download.
                checkResponse(legacyUrl, new Fixture("legacy.png", "image/png", png, null));
                long deadline = System.nanoTime() + Duration.ofSeconds(15).toNanos();
                boolean validated = false;
                do {
                    var head = http.send(HttpRequest.newBuilder(URI.create(legacyUrl)).method("HEAD", HttpRequest.BodyPublishers.noBody()).build(),
                            HttpResponse.BodyHandlers.discarding());
                    if (head.headers().firstValue("Content-Type").orElse("").equals("image/png")) {
                        validated = true;
                        break;
                    }
                    Thread.sleep(100);
                } while (System.nanoTime() < deadline);
                assertThat(validated).as("background validation of the legacy image").isTrue();
                checkResponse(legacyUrl, new Fixture("legacy.png", "image/png", png, "image/png"));
                assertThat(client.statObject(StatObjectArgs.builder().bucket(bucket).object(legacy).build()).contentType())
                        .isEqualTo(AttachmentPolicy.DOWNLOAD_TYPE);
            } finally {
                client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(legacy).build());
                client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(uploaded).build());
            }
        }
    }

    @Test
    void concurrentGatewayDownloadsStreamLargeFilesWithoutMaterializingUpload() throws Exception {
        long size = 20L * 1024 * 1024;
        var source = Files.createTempFile("atlas-transfer-test-", ".bin");
        String objectPath = null;
        try {
            try (var file = new RandomAccessFile(source.toFile(), "rw")) { file.setLength(size); }
            var multipart = new org.springframework.web.multipart.MultipartFile() {
                @Override public String getName() { return "file"; }
                @Override public String getOriginalFilename() { return "data.bin"; }
                @Override public String getContentType() { return AttachmentPolicy.DOWNLOAD_TYPE; }
                @Override public boolean isEmpty() { return false; }
                @Override public long getSize() { return size; }
                @Override public byte[] getBytes() { throw new AssertionError("Upload must use a stream"); }
                @Override public InputStream getInputStream() throws java.io.IOException { return Files.newInputStream(source); }
                @Override public void transferTo(java.io.File dest) { throw new AssertionError("Unexpected materialization"); }
            };
            objectPath = storage.upload(multipart, "transfer-test");
            String url = storage.generateSignedUrl(objectPath, 5);
            long started = System.nanoTime();
            var downloads = new ArrayList<CompletableFuture<HttpResponse<Void>>>();
            for (int i = 0; i < 6; i++) downloads.add(http.sendAsync(HttpRequest.newBuilder(URI.create(url)).GET().build(),
                    HttpResponse.BodyHandlers.discarding()));
            CompletableFuture.allOf(downloads.toArray(CompletableFuture[]::new)).get(60, TimeUnit.SECONDS);
            for (var download : downloads) {
                HttpResponse<Void> response = download.join();
                assertThat(response.statusCode()).isEqualTo(200);
                assertThat(response.headers().firstValueAsLong("Content-Length").orElse(-1)).isEqualTo(size);
                assertThat(response.headers().firstValue("Content-Type").orElse("")).isEqualTo(AttachmentPolicy.DOWNLOAD_TYPE);
            }
            System.out.printf("Real MinIO/Nginx streaming: 6 concurrent x %d bytes in %d ms%n", size,
                    TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started));
        } finally {
            Files.deleteIfExists(source);
            if (objectPath != null) try (MinioClient client = MinioClient.builder().endpoint("http://127.0.0.1:59000")
                    .credentials("attachment-test", "attachment-test-password").build()) {
                client.removeObject(RemoveObjectArgs.builder().bucket(bucket).object(objectPath).build());
            }
        }
    }

    private JsonNode postJson(String path, Object body) throws Exception {
        var response = http.send(HttpRequest.newBuilder(URI.create(api + path)).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body))).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as(path + " " + response.body()).isBetween(200, 299);
        return json.readTree(response.body());
    }

    private JsonNode upload(String path, List<Fixture> files, String token) throws Exception {
        String boundary = "attachment-test-" + UUID.randomUUID();
        var body = new ByteArrayOutputStream();
        for (Fixture file : files) {
            body.write(("--" + boundary + "\r\nContent-Disposition: form-data; name=\"files\"; filename=\"" + file.name()
                    + "\"\r\nContent-Type: " + file.mime() + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
            body.write(file.bytes());
            body.write("\r\n".getBytes());
        }
        body.write(("--" + boundary + "--\r\n").getBytes());
        var request = HttpRequest.newBuilder(URI.create(api + path)).header("Content-Type", "multipart/form-data; boundary=" + boundary);
        if (token != null) request.header("Authorization", "Bearer " + token);
        var response = http.send(request.POST(HttpRequest.BodyPublishers.ofByteArray(body.toByteArray())).build(), HttpResponse.BodyHandlers.ofString());
        assertThat(response.statusCode()).as(path + " " + response.body()).isEqualTo(200);
        return json.readTree(response.body());
    }

    private HttpResponse<byte[]> get(String url) throws Exception {
        return http.send(HttpRequest.newBuilder(URI.create(url)).GET().build(), HttpResponse.BodyHandlers.ofByteArray());
    }

    private void checkResponse(String url, Fixture fixture) throws Exception {
        var response = get(url);
        assertThat(response.statusCode()).as(fixture.name()).isEqualTo(200);
        assertThat(response.body()).isEqualTo(fixture.bytes());
        assertThat(response.headers().allValues("Content-Type")).containsExactly(fixture.imageType() == null
                ? AttachmentPolicy.DOWNLOAD_TYPE : fixture.imageType());
        assertThat(response.headers().firstValue("Content-Disposition").orElse(""))
                .startsWith(fixture.imageType() == null ? "attachment;" : "inline;");
        assertThat(response.headers().firstValue("Content-Security-Policy").orElse("")).isEqualTo(AttachmentPolicy.CSP);
        assertThat(response.headers().firstValue("X-Content-Type-Options").orElse("")).isEqualTo("nosniff");
    }

    private record Fixture(String name, String mime, byte[] bytes, String imageType) { }
}
