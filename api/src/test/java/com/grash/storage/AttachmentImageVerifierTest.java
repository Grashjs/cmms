package com.grash.storage;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

class AttachmentImageVerifierTest {
    private final AttachmentImageVerifier verifier = new AttachmentImageVerifier();

    @ParameterizedTest
    @ValueSource(strings = {"png", "jpeg", "gif"})
    void validatesRasterFromActualBytes(String format) throws Exception {
        byte[] bytes = image(format);
        assertThat(verifier.inspect(new ByteArrayInputStream(bytes), bytes.length)).contains("image/" + format);
    }

    @Test
    void validatesWebp() throws Exception {
        byte[] bytes = Base64.getDecoder().decode("UklGRjgAAABXRUJQVlA4ICwAAADQAQCdASoDAAIAAUAmJaACdLoB+AADsAD+5fo/+ema8wf5Of/OwbEu14AAAA==");
        assertThat(verifier.inspect(new ByteArrayInputStream(bytes), bytes.length)).contains("image/webp");
    }

    @Test
    void largeAndEmptyObjectsNeverReadSource() throws Exception {
        InputStream input = mock(InputStream.class);
        assertThat(verifier.inspect(input, 0)).contains(AttachmentPolicy.DOWNLOAD_TYPE);
        assertThat(verifier.inspect(input, AttachmentPolicy.MAX_IMAGE_BYTES + 1L)).contains(AttachmentPolicy.DOWNLOAD_TYPE);
        verifyNoInteractions(input);
    }

    @Test
    void ordinaryDocumentOnlyReadsSmallSignature() throws Exception {
        byte[] document = new byte[1024 * 1024];
        byte[] header = "%PDF test document".getBytes(StandardCharsets.UTF_8);
        System.arraycopy(header, 0, document, 0, header.length);
        ByteArrayInputStream input = new ByteArrayInputStream(document);
        assertThat(verifier.inspect(input, document.length)).contains(AttachmentPolicy.DOWNLOAD_TYPE);
        assertThat(document.length - input.available()).isLessThanOrEqualTo(8192);
    }

    @Test
    void candidateWithIncompleteBytesIsNotVerified() throws Exception {
        byte[] bytes = image("png");
        assertThat(verifier.inspect(new ByteArrayInputStream(bytes), bytes.length + 10L)).contains(AttachmentPolicy.DOWNLOAD_TYPE);
    }

    @Test
    void aSlowImageInspectionDoesNotBlockAnOrdinaryDocument() throws Exception {
        byte[] bytes = image("png");
        CountDownLatch decoding = new CountDownLatch(1);
        CountDownLatch finish = new CountDownLatch(1);
        InputStream slowImage = new InputStream() {
            private final ByteArrayInputStream source = new ByteArrayInputStream(bytes);
            private boolean headerRead;
            @Override public int read() { return source.read(); }
            @Override public int read(byte[] buf, int offset, int length) {
                if (!headerRead) {
                    headerRead = true;
                    return source.read(buf, offset, Math.min(12, length));
                }
                decoding.countDown();
                try {
                    if (!finish.await(10, TimeUnit.SECONDS)) return -1;
                } catch (InterruptedException ex) {
                    Thread.currentThread().interrupt();
                    return -1;
                }
                return source.read(buf, offset, length);
            }
        };
        var workers = Executors.newFixedThreadPool(2);
        try {
            var image = workers.submit(() -> verifier.inspect(slowImage, bytes.length));
            assertThat(decoding.await(5, TimeUnit.SECONDS)).isTrue();
            byte[] document = "ordinary text file".getBytes(StandardCharsets.UTF_8);
            var text = workers.submit(() -> verifier.inspect(new ByteArrayInputStream(document), document.length));
            assertThat(text.get(3, TimeUnit.SECONDS)).contains(AttachmentPolicy.DOWNLOAD_TYPE);
            finish.countDown();
            assertThat(image.get(5, TimeUnit.SECONDS)).contains("image/png");
        } finally {
            finish.countDown();
            workers.shutdownNow();
        }
    }

    private static byte[] image(String format) throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(3, 2, BufferedImage.TYPE_INT_RGB), format, bytes);
        return bytes.toByteArray();
    }
}
