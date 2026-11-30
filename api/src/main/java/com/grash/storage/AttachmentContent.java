package com.grash.storage;

import java.io.IOException;
import java.io.InputStream;

/** The description and stream must refer to the same stored object version. */
public record AttachmentContent(AttachmentObject object, InputStream stream) implements AutoCloseable {
    @Override
    public void close() throws IOException { stream.close(); }
}
