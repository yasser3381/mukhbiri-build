package dz.mukhbiri.app;

import java.io.IOException;

/** IOException carrying the native operation and errno without message parsing. */
final class NativeErrnoException extends IOException {
    private static final long serialVersionUID = 1L;

    private final String operation;
    private final int errno;

    NativeErrnoException(String operation, int errno) {
        super(operation + " failed; errno=" + errno);
        this.operation = operation;
        this.errno = errno;
    }

    String operation() {
        return operation;
    }

    int errno() {
        return errno;
    }
}
