package com.grash.controller;

import com.grash.factory.StorageServiceFactory;
import com.grash.storage.AttachmentLinks;
import com.grash.storage.AttachmentObject;
import com.grash.storage.AttachmentPolicy;
import com.grash.storage.AttachmentPresentationService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.io.IOException;

@RestController
@RequiredArgsConstructor
public class AttachmentController {
    private static final int STREAM_BUFFER_BYTES = 64 * 1024;
    private final AttachmentLinks links;
    private final StorageServiceFactory storageServiceFactory;
    private final AttachmentPresentationService presentations;

    @GetMapping("/files/content/{token}")
    public void content(@PathVariable String token, HttpServletRequest request, HttpServletResponse response) throws IOException {
        AttachmentLinks.Claim claim = links.verify(token);
        var storage = storageServiceFactory.getStorageService();
        if ("HEAD".equals(request.getMethod())) {
            var object = storage.describeAttachment(claim.path());
            headers(response, claim.filename(), object, presentations.knownType(object).orElse(AttachmentPolicy.DOWNLOAD_TYPE));
            return;
        }

        try (var content = storage.openAttachment(claim.path())) {
            var type = presentations.knownType(content.object());
            headers(response, claim.filename(), content.object(), type.orElse(AttachmentPolicy.DOWNLOAD_TYPE));
            if (type.isEmpty()) presentations.prepareLegacy(storage, claim.path(), content.object());
            byte[] buffer = new byte[STREAM_BUFFER_BYTES];
            var output = response.getOutputStream();
            int read;
            while ((read = content.stream().read(buffer)) != -1) {
                if (read > 0) output.write(buffer, 0, read);
            }
        }
    }

    private void headers(HttpServletResponse response, String filename, AttachmentObject object, String type) {
        boolean inline = AttachmentPolicy.inlineType(type);
        response.setContentType(inline ? type : AttachmentPolicy.DOWNLOAD_TYPE);
        response.setHeader("Content-Disposition", AttachmentPolicy.disposition(filename, inline));
        response.setHeader("Cache-Control", AttachmentPolicy.CACHE_CONTROL);
        if (object.size() >= 0) response.setContentLengthLong(object.size());
    }
}
