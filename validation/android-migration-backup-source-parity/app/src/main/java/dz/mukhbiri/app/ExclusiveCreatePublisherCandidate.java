package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;

/**
 * API24-compatible exploratory publisher using openat(O_CREAT|O_EXCL) on the final name.
 * Unlike link/rename publication, the final name exists while bytes are being written.
 * Readers MUST validate the complete stored envelope before accepting it; an interrupted
 * write is a recovery state and MUST NOT be silently overwritten or treated as a valid backup.
 */
final class ExclusiveCreatePublisherCandidate {
    static final int MAX_BYTES = NativeRenameNoReplacePublisher.MAX_STORED_BYTES;

    static final class IncompleteTargetException extends IOException {
        private final String targetName;
        IncompleteTargetException(String targetName, Throwable cause) {
            super("exclusive target exists but complete durable publication was not confirmed");
            this.targetName = targetName;
            if (cause != null) initCause(cause);
        }
        String targetName() { return targetName; }
    }

    static final class PublishedButUnconfirmedException extends IOException {
        private final String targetName;
        PublishedButUnconfirmedException(String targetName, Throwable cause) {
            super("target bytes were created but directory durability/read-back was not confirmed");
            this.targetName = targetName;
            if (cause != null) initCause(cause);
        }
        String targetName() { return targetName; }
    }

    private ExclusiveCreatePublisherCandidate() {}

    private static IOException errno(String operation, int value) {
        return new IOException(operation + " failed with errno=" + value);
    }

    static String targetName(String operationId) {
        if (operationId == null || !operationId.matches("[a-f0-9]{32}")) {
            throw new IllegalArgumentException("invalid operation id");
        }
        return "daily-report-migration-" + operationId + ".mgbak";
    }

    /**
     * Publishes under a caller-owned directory lock. All filesystem operations use
     * the exact directory FD held by the lock; this method never reopens the path
     * and never closes the caller's descriptor. The returned name is stable even
     * if the directory's original pathname is replaced while the lock is held.
     */
    static String publishUnderLock(DirectoryFlockLockCandidate lock,
            String operationId, byte[] bytes) throws Exception {
        if (lock == null || operationId == null || !operationId.matches("[a-f0-9]{32}")
                || bytes == null || bytes.length < 1 || bytes.length > MAX_BYTES) {
            throw new IllegalArgumentException("invalid locked exclusive-create publication input");
        }
        lock.assertCurrent();
        int directoryFd = lock.directoryFd();
        String name = targetName(operationId);
        int[] result = NativeRenameNoReplace.createAndSyncTracked(directoryFd, name, bytes);
        if (result == null || result.length != 3 || result[0] < 0 || result[1] < 0
                || (result[2] != 0 && result[2] != 1)) {
            throw new IOException("native exclusive create returned an invalid status tuple");
        }
        boolean created = result[2] == 1;
        if (result[0] != 0 || result[1] != 0) {
            IOException cause = errno(
                result[0] != 0 ? "exclusive create/write/fsync target" : "close exclusive target",
                result[0] != 0 ? result[0] : result[1]);
            if (result[0] != 0 && result[1] != 0) {
                cause.addSuppressed(errno("close exclusive target", result[1]));
            }
            if (created) throw new IncompleteTargetException(name, cause);
            throw cause;
        }

        int syncError = NativeRenameNoReplace.syncDirectory(directoryFd);
        if (syncError != 0) {
            throw new PublishedButUnconfirmedException(name,
                errno("fsync directory after locked exclusive create", syncError));
        }
        byte[] readBack = NativeRenameNoReplace.readFileAt(directoryFd, name, MAX_BYTES);
        try {
            if (!MessageDigest.isEqual(bytes, readBack)) {
                throw new PublishedButUnconfirmedException(name,
                    new IOException("locked exclusive target read-back mismatch"));
            }
        } finally {
            Arrays.fill(readBack, (byte) 0);
        }
        lock.assertCurrent();
        return name;
    }

    static File publish(File directory, String operationId, byte[] bytes) throws Exception {
        if (directory == null || !directory.isDirectory() || bytes == null
                || bytes.length < 1 || bytes.length > MAX_BYTES) {
            throw new IllegalArgumentException("invalid exclusive-create publication input");
        }
        final String name = targetName(operationId);
        final File target = new File(directory, name);
        int directoryFd = NativeRenameNoReplace.openDirectory(directory);
        if (directoryFd < 0) throw errno("open backup directory", -directoryFd);

        Throwable primary = null;
        boolean targetCreated = false;
        boolean verified = false;
        try {
            int[] result = NativeRenameNoReplace.createAndSyncTracked(directoryFd, name, bytes);
            if (result == null || result.length != 3 || result[0] < 0 || result[1] < 0
                    || (result[2] != 0 && result[2] != 1)) {
                throw new IOException("native exclusive create returned an invalid status tuple");
            }
            targetCreated = result[2] == 1;
            if (result[0] != 0 || result[1] != 0) {
                IOException cause = errno(
                    result[0] != 0 ? "exclusive create/write/fsync target" : "close exclusive target",
                    result[0] != 0 ? result[0] : result[1]);
                if (result[0] != 0 && result[1] != 0) {
                    cause.addSuppressed(errno("close exclusive target", result[1]));
                }
                if (targetCreated) throw new IncompleteTargetException(name, cause);
                throw cause;
            }

            int syncError = NativeRenameNoReplace.syncDirectory(directoryFd);
            if (syncError != 0) {
                throw new PublishedButUnconfirmedException(name,
                    errno("fsync directory after exclusive create", syncError));
            }

            byte[] readBack = NativeRenameNoReplace.readFileAt(directoryFd, name, MAX_BYTES);
            try {
                if (!MessageDigest.isEqual(bytes, readBack)) {
                    throw new PublishedButUnconfirmedException(name,
                        new IOException("exclusive target read-back mismatch"));
                }
                verified = true;
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Throwable error) {
            primary = error;
            if (error instanceof Exception) throw (Exception) error;
            if (error instanceof Error) throw (Error) error;
            throw new IOException("unexpected exclusive-create publication failure", error);
        } finally {
            int closeError = NativeRenameNoReplace.closeDirectory(directoryFd);
            if (closeError != 0) {
                IOException closeFailure = errno("close backup directory", closeError);
                if (primary != null) primary.addSuppressed(closeFailure);
                else if (verified) throw new NativeRenameNoReplacePublisher.PublishedAndVerifiedCloseFailureException(
                    target, closeFailure);
                else if (targetCreated) throw new PublishedButUnconfirmedException(name, closeFailure);
                else throw closeFailure;
            }
        }
    }

    /**
     * Reconciles an already-created target. It never creates, replaces, or deletes a file.
     * Returns true only when exact bytes match and a directory fsync succeeds.
     */
    static boolean confirmExisting(File directory, String operationId, byte[] expected) throws Exception {
        if (directory == null || !directory.isDirectory() || expected == null
                || expected.length < 1 || expected.length > MAX_BYTES) {
            throw new IllegalArgumentException("invalid reconciliation input");
        }
        String name = targetName(operationId);
        int directoryFd = NativeRenameNoReplace.openDirectory(directory);
        if (directoryFd < 0) throw errno("open backup directory", -directoryFd);
        Throwable primary = null;
        try {
            byte[] readBack = NativeRenameNoReplace.readFileAt(directoryFd, name, MAX_BYTES);
            try {
                if (!MessageDigest.isEqual(expected, readBack)) {
                    throw new IOException("existing target is incomplete or differs; manual recovery required");
                }
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            int syncError = NativeRenameNoReplace.syncDirectory(directoryFd);
            if (syncError != 0) throw errno("fsync directory during reconciliation", syncError);
            return true;
        } catch (Throwable error) {
            primary = error;
            if (error instanceof Exception) throw (Exception) error;
            if (error instanceof Error) throw (Error) error;
            throw new IOException("unexpected reconciliation failure", error);
        } finally {
            int closeError = NativeRenameNoReplace.closeDirectory(directoryFd);
            if (closeError != 0) {
                IOException closeFailure = errno("close backup directory", closeError);
                if (primary != null) primary.addSuppressed(closeFailure);
                else throw closeFailure;
            }
        }
    }
}
