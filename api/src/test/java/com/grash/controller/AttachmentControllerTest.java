package com.grash.controller;

import com.grash.exception.CustomException;
import com.grash.factory.StorageServiceFactory;
import com.grash.security.AttachmentResponseFilter;
import com.grash.service.StorageService;
import com.grash.storage.*;
import jakarta.servlet.ServletOutputStream;
import jakarta.servlet.WriteListener;
import jakarta.servlet.http.HttpServletResponse;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.management.ManagementFactory;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@WebMvcTest(AttachmentController.class)
@AutoConfigureMockMvc(addFilters = false)
class AttachmentControllerTest extends AbstractControllerTest {
    @MockitoBean AttachmentLinks links;
    @MockitoBean StorageServiceFactory factory;
    @MockitoBean AttachmentPresentationService presentations;
    @Autowired WebApplicationContext context;
    private MockMvc mvc;
    private StorageService storage;
    private final String path = "/files/content/test-capability";

    @BeforeEach
    void setup() {
        mvc = MockMvcBuilders.webAppContextSetup(context).addFilter(new AttachmentResponseFilter()).build();
        storage = mock(StorageService.class);
        when(factory.getStorageService()).thenReturn(storage);
        when(links.verify("test-capability")).thenReturn(new AttachmentLinks.Claim("object", "../fake.pdf", Long.MAX_VALUE, "scope"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"PDF test file", "Text document", "Audio fixture", "Unknown content"})
    void unverifiedDocumentsAreDownloadsWithSandbox(String payload) throws Exception {
        byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
        var object = new AttachmentObject("document-version", bytes.length);
        when(storage.openAttachment("object")).thenReturn(new AttachmentContent(object, new ByteArrayInputStream(bytes)));
        when(presentations.knownType(object)).thenReturn(Optional.of(AttachmentPolicy.DOWNLOAD_TYPE));

        mvc.perform(get(path).servletPath(path))
                .andExpect(status().isOk()).andExpect(content().string(payload))
                .andExpect(content().contentType(AttachmentPolicy.DOWNLOAD_TYPE))
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"fake.pdf\""))
                .andExpect(header().string("Content-Security-Policy", AttachmentPolicy.CSP))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("Cache-Control", "private, no-store"))
                .andExpect(header().longValue("Content-Length", bytes.length));
        verify(presentations, never()).prepareLegacy(any(), any(), any());
    }

    @Test
    void verifiedImageIsStreamedUnchangedAndHeadNeverOpensBody() throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(2, 2, BufferedImage.TYPE_INT_RGB), "png", bytes);
        var object = new AttachmentObject("image-version", bytes.size());
        var stream = spy(new ByteArrayInputStream(bytes.toByteArray()));
        when(storage.openAttachment("object")).thenReturn(new AttachmentContent(object, stream));
        when(storage.describeAttachment("object")).thenReturn(object);
        when(presentations.knownType(object)).thenReturn(Optional.of("image/png"));

        mvc.perform(get(path).servletPath(path)).andExpect(status().isOk()).andExpect(content().contentType("image/png"))
                .andExpect(content().bytes(bytes.toByteArray()))
                .andExpect(header().string("Content-Disposition", "inline; filename=\"fake.pdf\""))
                .andExpect(header().string("Content-Security-Policy", AttachmentPolicy.CSP));
        mvc.perform(head(path).servletPath(path)).andExpect(status().isOk()).andExpect(content().bytes(new byte[0]))
                .andExpect(header().longValue("Content-Length", bytes.size()))
                .andExpect(content().contentType("image/png"));
        verify(storage).openAttachment("object");
        verify(storage).describeAttachment("object");
        verify(stream).close();
    }

    @Test
    void badCapabilityNeverReadsStorageAndErrorHasSecurityHeaders() throws Exception {
        when(links.verify("test-capability")).thenThrow(new CustomException("Invalid link", HttpStatus.FORBIDDEN));
        mvc.perform(get(path).servletPath(path)).andExpect(status().isForbidden())
                .andExpect(header().string("Content-Security-Policy", AttachmentPolicy.CSP))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"));
        verifyNoInteractions(storage, presentations);
    }

    @Test
    void replacementNeverReusesPreviousPresentationAndUnknownVersionIsDeferred() throws Exception {
        byte[] image = new byte[]{1, 2, 3};
        byte[] replacement = new byte[]{3, 2, 1};
        var oldVersion = new AttachmentObject("old-version", image.length);
        var newVersion = new AttachmentObject("new-version", replacement.length);
        when(storage.openAttachment("object")).thenReturn(new AttachmentContent(oldVersion, new ByteArrayInputStream(image)),
                new AttachmentContent(newVersion, new ByteArrayInputStream(replacement)));
        when(storage.describeAttachment("object")).thenReturn(newVersion);
        when(presentations.knownType(oldVersion)).thenReturn(Optional.of("image/png"));
        when(presentations.knownType(newVersion)).thenReturn(Optional.empty());

        mvc.perform(get(path).servletPath(path)).andExpect(content().contentType("image/png"));
        mvc.perform(get(path).servletPath(path)).andExpect(content().contentType(AttachmentPolicy.DOWNLOAD_TYPE))
                .andExpect(content().bytes(replacement))
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"fake.pdf\""));
        mvc.perform(head(path).servletPath(path)).andExpect(content().contentType(AttachmentPolicy.DOWNLOAD_TYPE))
                .andExpect(header().longValue("Content-Length", replacement.length))
                .andExpect(content().bytes(new byte[0]));
        verify(presentations).prepareLegacy(storage, "object", newVersion);
    }

    @Test
    void sixConcurrentLargeDownloadsUseFixedBuffersWithoutWaitingForInspections() throws Exception {
        int concurrency = 6;
        long objectSize = 35L * 1024 * 1024;
        var object = new AttachmentObject("large-version", objectSize);
        var entered = new CountDownLatch(concurrency);
        var release = new CountDownLatch(1);
        var maxRead = new AtomicInteger();
        var closed = new AtomicInteger();
        when(presentations.knownType(object)).thenReturn(Optional.of(AttachmentPolicy.DOWNLOAD_TYPE));
        when(storage.openAttachment("object")).thenAnswer(invocation -> new AttachmentContent(object, new InputStream() {
            private long remaining = objectSize;
            private boolean first = true;

            @Override public int read() { throw new AssertionError("Use buffered reads"); }
            @Override public int read(byte[] buffer, int offset, int length) throws IOException {
                maxRead.accumulateAndGet(length, Math::max);
                if (first) {
                    first = false;
                    entered.countDown();
                    try {
                        if (!release.await(10, TimeUnit.SECONDS)) throw new IOException("Test did not release stream");
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                        throw new IOException(ex);
                    }
                }
                if (remaining == 0) return -1;
                int count = (int) Math.min(remaining, length);
                remaining -= count;
                return count;
            }
            @Override public void close() { closed.incrementAndGet(); }
        }));
        var controller = new AttachmentController(links, factory, presentations);
        var workers = Executors.newFixedThreadPool(concurrency);
        var futures = new ArrayList<Future<Long>>();
        try {
            for (int i = 0; i < concurrency; i++) {
                futures.add(workers.submit(() -> {
                    AtomicLong received = new AtomicLong();
                    HttpServletResponse response = mock(HttpServletResponse.class);
                    when(response.getOutputStream()).thenReturn(new ServletOutputStream() {
                        @Override public boolean isReady() { return true; }
                        @Override public void setWriteListener(WriteListener listener) {}
                        @Override public void write(int value) { received.incrementAndGet(); }
                        @Override public void write(byte[] buffer, int offset, int length) { received.addAndGet(length); }
                    });
                    var request = new MockHttpServletRequest("GET", path);
                    var threadBean = ManagementFactory.getThreadMXBean();
                    var allocationBean = threadBean instanceof com.sun.management.ThreadMXBean b && b.isThreadAllocatedMemoryEnabled() ? b : null;
                    long thread = Thread.currentThread().getId();
                    long before = allocationBean == null ? 0 : allocationBean.getThreadAllocatedBytes(thread);
                    controller.content("test-capability", request, response);
                    assertThat(received.get()).isEqualTo(objectSize);
                    return allocationBean == null ? -1 : allocationBean.getThreadAllocatedBytes(thread) - before;
                }));
            }
            assertThat(entered.await(5, TimeUnit.SECONDS)).as("all six streams must start before any finishes").isTrue();
            release.countDown();
            long maxAllocated = -1;
            for (var future : futures) maxAllocated = Math.max(maxAllocated, future.get(10, TimeUnit.SECONDS));
            assertThat(maxRead.get()).isEqualTo(64 * 1024);
            assertThat(closed.get()).isEqualTo(concurrency);
            System.out.printf("Attachment streaming: %d concurrent x %d bytes, maximum read=%d bytes, max thread allocation=%d bytes%n",
                    concurrency, objectSize, maxRead.get(), maxAllocated);
        } finally {
            release.countDown();
            workers.shutdownNow();
        }
    }

    @Test
    void failedStorageReadsDoNotAffectSubsequentDownloads() throws Exception {
        var object = new AttachmentObject("document", 1);
        when(storage.openAttachment("object")).thenThrow(new IllegalStateException("test storage failure"))
                .thenReturn(new AttachmentContent(object, new ByteArrayInputStream(new byte[]{1})));
        when(presentations.knownType(object)).thenReturn(Optional.of(AttachmentPolicy.DOWNLOAD_TYPE));
        mvc.perform(get(path).servletPath(path)).andExpect(status().isInternalServerError())
                .andExpect(header().string("Content-Security-Policy", AttachmentPolicy.CSP));
        mvc.perform(get(path).servletPath(path)).andExpect(status().isOk()).andExpect(content().bytes(new byte[]{1}));
    }
}
