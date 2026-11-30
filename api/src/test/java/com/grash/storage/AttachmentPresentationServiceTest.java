package com.grash.storage;

import com.grash.model.AttachmentPresentation;
import com.grash.repository.AttachmentPresentationRepository;
import com.grash.service.StorageService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.io.ByteArrayInputStream;
import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.*;

@ExtendWith(MockitoExtension.class)
class AttachmentPresentationServiceTest {
    @Mock AttachmentPresentationRepository repository;
    @Mock AttachmentImageVerifier verifier;
    @Mock StorageService storage;
    AttachmentPresentationService service;
    private final AttachmentObject object = new AttachmentObject("version-a", 100);

    private AttachmentPresentationService service() {
        if (service == null) service = new AttachmentPresentationService(repository, verifier);
        return service;
    }

    @AfterEach void cleanup() { if (service != null) service.shutdown(); }

    @Test
    void recordedVerdictIsCachedAndCannotBeReusedForAnotherVersion() {
        when(repository.remember("version-a", "image/png")).thenReturn(1);
        service().remember(object, "image/png");
        assertThat(service.knownType(object)).contains("image/png");
        assertThat(service.knownType(object)).contains("image/png");
        verify(repository, never()).findById("version-a");

        var replacement = new AttachmentObject("version-b", 100);
        when(repository.findById("version-b")).thenReturn(Optional.empty());
        assertThat(service.knownType(replacement)).isEmpty();
        verifyNoInteractions(verifier);
    }

    @Test
    void aNewApiInstanceCanReusePersistedVerdict() {
        when(repository.findById("version-a")).thenReturn(Optional.of(new AttachmentPresentation("version-a", "image/jpeg")));
        assertThat(service().knownType(object)).contains("image/jpeg");
        assertThat(service.knownType(object)).contains("image/jpeg");
        verify(repository).findById("version-a");
        verifyNoInteractions(verifier);
    }

    @Test
    void missingIdentityAndLargeFilesNeverNeedDatabaseOrDecode() {
        assertThat(service().knownType(new AttachmentObject(null, 100))).contains(AttachmentPolicy.DOWNLOAD_TYPE);
        assertThat(service.knownType(new AttachmentObject("big", AttachmentPolicy.MAX_IMAGE_BYTES + 1L)))
                .contains(AttachmentPolicy.DOWNLOAD_TYPE);
        verifyNoInteractions(repository, verifier);
    }

    @Test
    void storedNonRasterMediaTypeCannotBecomeInline() {
        when(repository.findById("version-a")).thenReturn(Optional.of(new AttachmentPresentation("version-a", "text/plain")));
        assertThat(service().knownType(object)).contains(AttachmentPolicy.DOWNLOAD_TYPE);
    }

    @Test
    void deferredValidationUsesOnlyTheExpectedObjectVersionAndClosesIt() throws Exception {
        var stream = spy(new ByteArrayInputStream(new byte[100]));
        when(repository.findById("version-a")).thenReturn(Optional.empty());
        when(storage.openAttachment("object")).thenReturn(new AttachmentContent(object, stream));
        when(verifier.inspect(stream, object.size())).thenReturn(Optional.of("image/png"));
        when(repository.remember("version-a", "image/png")).thenReturn(1);

        service().prepareLegacy(storage, "object", object);
        verify(repository, timeout(3000)).remember("version-a", "image/png");
        verify(stream, timeout(3000)).close();
    }

    @Test
    void changedObjectIsNotInspectedUnderAnOlderIdentity() throws Exception {
        var stream = spy(new ByteArrayInputStream(new byte[100]));
        when(repository.findById("version-a")).thenReturn(Optional.empty());
        when(storage.openAttachment("object")).thenReturn(new AttachmentContent(new AttachmentObject("version-b", 100), stream));
        service().prepareLegacy(storage, "object", object);
        verify(stream, timeout(3000)).close();
        verifyNoInteractions(verifier);
        verify(repository, never()).remember(any(), any());
    }
}
