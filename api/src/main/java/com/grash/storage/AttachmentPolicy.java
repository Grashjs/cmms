package com.grash.storage;

import javax.imageio.ImageIO;
import javax.imageio.ImageReader;
import javax.imageio.stream.FileImageInputStream;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;

/** Inline presentation is granted only after server-side validation of the actual bytes. */
public final class AttachmentPolicy {
    public static final String DOWNLOAD_TYPE = "application/octet-stream";
    public static final String CSP = "sandbox; default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
    public static final String CACHE_CONTROL = "private, no-store";
    public static final int MAX_IMAGE_BYTES = 16 * 1024 * 1024;
    private static final long MAX_PIXELS = 32_000_000;
    private static final Map<String, String> IMAGE_TYPES = Map.of(
            "png", "image/png", "jpeg", "image/jpeg", "gif", "image/gif", "webp", "image/webp");

    private AttachmentPolicy() { }

    public static boolean inlineType(String type) { return type != null && IMAGE_TYPES.containsValue(type); }

    // Only a fast prefilter: a matching signature never establishes safe presentation by itself.
    static boolean rasterCandidate(byte[] h) {
        return (h.length >= 8 && (h[0] & 255) == 0x89 && h[1] == 'P' && h[2] == 'N' && h[3] == 'G'
                && h[4] == 13 && h[5] == 10 && h[6] == 26 && h[7] == 10)
                || (h.length >= 3 && (h[0] & 255) == 0xff && (h[1] & 255) == 0xd8 && (h[2] & 255) == 0xff)
                || (h.length >= 6 && h[0] == 'G' && h[1] == 'I' && h[2] == 'F' && h[3] == '8'
                    && (h[4] == '7' || h[4] == '9') && h[5] == 'a')
                || (h.length >= 12 && h[0] == 'R' && h[1] == 'I' && h[2] == 'F' && h[3] == 'F'
                    && h[8] == 'W' && h[9] == 'E' && h[10] == 'B' && h[11] == 'P');
    }

    /** A strict ASCII filename also works in S3 metadata and old mobile download clients. */
    public static String safeFilename(String name) {
        if (name == null) return "attachment";
        String basename = name.replace('\\', '/');
        basename = basename.substring(basename.lastIndexOf('/') + 1);
        basename = basename.replaceAll("[^a-zA-Z0-9._ -]", "_")
                .replaceAll("^[. ]+|[. ]+$", "");
        if (basename.isBlank()) return "attachment";
        if (basename.matches("(?i)(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(\\..*)?")) basename = "_" + basename;
        return basename.substring(0, Math.min(basename.length(), 150));
    }

    public static String disposition(String name, boolean inline) {
        return (inline ? "inline" : "attachment") + "; filename=\"" + safeFilename(name) + "\"";
    }

    public static Map<String, String> storageHeaders(String name) {
        return Map.of("Content-Type", DOWNLOAD_TYPE, "Content-Disposition", disposition(name, false),
                "Cache-Control", CACHE_CONTROL);
    }

    public static boolean safeStorageMetadata(String type, String disposition, String cache, String encoding) {
        if (!DOWNLOAD_TYPE.equals(type) || !CACHE_CONTROL.equals(cache) || encoding != null
                || disposition == null || !disposition.matches("attachment; filename=\"[a-zA-Z0-9._ -]{1,150}\"")) return false;
        String filename = disposition.substring("attachment; filename=\"".length(), disposition.length() - 1);
        return filename.equals(safeFilename(filename));
    }

    /** Oversized, malformed, unsupported and active documents (including PDFs) are downloads. */
    public static String verifiedImageType(byte[] bytes) {
        try { return verifiedImageType(new ByteArrayInputStream(bytes), bytes.length); }
        catch (IOException ex) { return null; }
    }

    public static String verifiedImageType(InputStream source, long size) throws IOException {
        if (size <= 0 || size > MAX_IMAGE_BYTES) return null;
        Path copy = null;
        // Verify the whole bounded source on disk, not a large compressed byte array in heap.
        try {
            copy = Files.createTempFile("atlas-image-", ".tmp");
            try (var output = Files.newOutputStream(copy)) {
                byte[] buffer = new byte[64 * 1024];
                long count = 0;
                int read;
                while ((read = source.read(buffer)) != -1) {
                    count += read;
                    if (count > size) return null;
                    if (read > 0) output.write(buffer, 0, read);
                }
                if (count != size) return null;
            }
            try (var input = new FileImageInputStream(copy.toFile())) {
                try { return decode(input); }
                catch (Exception invalidImage) { return null; }
            }
        } finally {
            if (copy != null) {
                try { Files.deleteIfExists(copy); }
                catch (java.io.IOException ignored) { }
            }
        }
    }

    private static String decode(FileImageInputStream input) throws Exception {
        var readers = ImageIO.getImageReaders(input);
        if (!readers.hasNext()) return null;
        ImageReader reader = readers.next();
        try {
            String type = IMAGE_TYPES.get(reader.getFormatName().toLowerCase(Locale.ROOT));
            if (type == null) return null;
            reader.setInput(input, false, true);
            AtomicBoolean warning = new AtomicBoolean();
            reader.addIIOReadWarningListener((source, message) -> warning.set(true));
            int frames = reader.getNumImages(true);
            if (frames < 1 || frames > 256) return null;
            long totalPixels = 0;
            for (int frame = 0; frame < frames; frame++) {
                int width = reader.getWidth(frame), height = reader.getHeight(frame);
                totalPixels += (long) width * height;
                if (width <= 0 || height <= 0 || totalPixels > MAX_PIXELS) return null;
                var image = reader.read(frame);
                if (image == null) return null;
                image.flush();
                if (warning.get()) return null;
            }
            return type;
        } finally {
            reader.dispose();
        }
    }
}
