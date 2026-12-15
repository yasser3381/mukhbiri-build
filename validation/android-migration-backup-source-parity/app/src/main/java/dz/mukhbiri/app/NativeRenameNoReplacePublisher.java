package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.UUID;

/**
 * Production-shaped durable publisher isolated in the validation repository.
 * All post-open filesystem operations are relative to one pinned directory FD.
 */
final class NativeRenameNoReplacePublisher {
    static final int MAX_STORED_BYTES = 27 * 1024 * 1024 + 1024;

    private NativeRenameNoReplacePublisher() {}

    static final class PublishedButUnconfirmedException extends IOException {
        private final File target;
        PublishedButUnconfirmedException(File target, Throwable cause) {
            super("backup was published but durability/read-back confirmation failed");
            this.target = target;
            if (cause != null) initCause(cause);
        }
        File target() { return target; }
    }

    static final class PublishedAndVerifiedCloseFailureException extends IOException {
        private final File target;
        PublishedAndVerifiedCloseFailureException(File target, Throwable cause) {
            super("backup was published and verified, but directory close failed");
            this.target = target;
            if (cause != null) initCause(cause);
        }
        File target() { return target; }
    }

    static File publish(File trustedAppPrivateDirectory, String operationId, byte[] bytes) throws Exception {
        if (trustedAppPrivateDirectory == null || operationId == null
                || !operationId.matches("[a-f0-9]{32}") || bytes == null
                || bytes.length < 1 || bytes.length > MAX_STORED_BYTES
                || !trustedAppPrivateDirectory.isDirectory()) {
            throw new IllegalArgumentException("invalid migration backup publication input");
        }

        String targetName = "daily-report-migration-" + operationId + ".mgbak";
        String temporaryName = "." + targetName + "." + UUID.randomUUID() + ".tmp";
        File target = new File(trustedAppPrivateDirectory, targetName);

        int directoryFd = NativeRenameNoReplace.openDirectory(trustedAppPrivateDirectory);
        if (directoryFd < 0) throw errno("open trusted backup directory", -directoryFd);

        boolean tempMayExist = false;
        boolean published = false;
        boolean readBackVerified = false;
        Throwable primaryError = null;
        try {
            // Treat the name as potentially created if JNI exits unexpectedly;
            // unlinkat(ENOENT) is harmless when openat failed before creation.
            tempMayExist = true;
            int[] createResult = NativeRenameNoReplace.createAndSyncTracked(directoryFd, temporaryName, bytes);
            if (createResult == null || createResult.length != 3) {
                throw new IOException("native create returned an invalid status tuple");
            }
            tempMayExist = createResult[2] != 0;
            IOException createFailure = createFailureFromResult(createResult);
            if (createFailure != null) throw createFailure;
            tempMayExist = true;

            int publishError = NativeRenameNoReplace.renameNoReplace(directoryFd, temporaryName, targetName);
            if (publishError != 0) throw errno("renameat2(RENAME_NOREPLACE)", publishError);
            published = true;
            tempMayExist = false;

            int syncError = NativeRenameNoReplace.syncDirectory(directoryFd);
            if (syncError != 0) throw errno("fsync directory after publication", syncError);

            byte[] readBack = NativeRenameNoReplace.readFileAt(directoryFd, targetName, MAX_STORED_BYTES);
            try {
                if (!MessageDigest.isEqual(bytes, readBack)) throw new IOException("published backup read-back mismatch");
                readBackVerified = true;
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Throwable error) {
            if (published) {
                Throwable state = publicationFailurePreservingFatalError(target, error);
                primaryError = state;
                if (state instanceof Error) throw (Error) state;
                throw (PublishedButUnconfirmedException) state;
            }
            primaryError = error;
            if (tempMayExist) {
                try {
                    int unlinkError = NativeRenameNoReplace.unlinkAt(directoryFd, temporaryName);
                    if (unlinkError != 0 && unlinkError != 2) {
                        error.addSuppressed(errno("unlink temporary backup", unlinkError));
                    } else {
                        int cleanupSyncError = NativeRenameNoReplace.syncDirectory(directoryFd);
                        if (cleanupSyncError != 0) {
                            error.addSuppressed(errno("fsync directory after temporary cleanup", cleanupSyncError));
                        }
                    }
                } catch (Throwable cleanupFailure) {
                    error.addSuppressed(cleanupFailure);
                }
            }
            if (error instanceof Exception) throw (Exception) error;
            if (error instanceof Error) throw (Error) error;
            throw new IOException("unexpected throwable during backup publication", error);
        } finally {
            int closeError = NativeRenameNoReplace.closeDirectory(directoryFd);
            if (closeError != 0) {
                IOException closeFailure = errno("close backup directory", closeError);
                if (primaryError != null) primaryError.addSuppressed(closeFailure);
                else if (published && readBackVerified) {
                    throw new PublishedAndVerifiedCloseFailureException(target, closeFailure);
                } else throw closeFailure;
            }
        }
    }

    /** Reconcile a published-but-unconfirmed result; never creates or replaces the target. */
    static File confirmPublished(File trustedAppPrivateDirectory, String operationId, byte[] expectedBytes)
            throws Exception {
        if (trustedAppPrivateDirectory == null || operationId == null
                || !operationId.matches("[a-f0-9]{32}") || expectedBytes == null
                || expectedBytes.length < 1 || expectedBytes.length > MAX_STORED_BYTES
                || !trustedAppPrivateDirectory.isDirectory()) {
            throw new IllegalArgumentException("invalid migration backup confirmation input");
        }
        String targetName = "daily-report-migration-" + operationId + ".mgbak";
        File target = new File(trustedAppPrivateDirectory, targetName);
        int directoryFd = NativeRenameNoReplace.openDirectory(trustedAppPrivateDirectory);
        if (directoryFd < 0) throw errno("open backup directory for confirmation", -directoryFd);

        Throwable primaryError = null;
        boolean readBackVerified = false;
        try {
            int syncError = NativeRenameNoReplace.syncDirectory(directoryFd);
            if (syncError != 0) throw errno("fsync directory during confirmation", syncError);
            byte[] readBack = NativeRenameNoReplace.readFileAt(directoryFd, targetName, MAX_STORED_BYTES);
            try {
                if (!MessageDigest.isEqual(expectedBytes, readBack)) {
                    throw new IOException("published backup does not match expected bytes");
                }
                readBackVerified = true;
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Throwable error) {
            primaryError = error;
            if (error instanceof Exception) throw (Exception) error;
            if (error instanceof Error) throw (Error) error;
            throw new IOException("unexpected throwable during backup confirmation", error);
        } finally {
            int closeError = NativeRenameNoReplace.closeDirectory(directoryFd);
            if (closeError != 0) {
                if (primaryError != null) {
                    primaryError.addSuppressed(errno("close confirmation directory", closeError));
                } else if (readBackVerified) {
                    throw confirmationCloseFailure(target, closeError);
                } else {
                    throw errno("close confirmation directory", closeError);
                }
            }
        }
    }

    /**
     * Keeps fatal JVM errors primary while attaching an explicit publication-state marker.
     * Ordinary exceptions are wrapped with the same state and retained as the cause.
     */
    static Throwable publicationFailurePreservingFatalError(File target, Throwable failure) {
        if (failure instanceof Error) {
            failure.addSuppressed(new PublishedButUnconfirmedException(target, null));
            return failure;
        }
        return new PublishedButUnconfirmedException(target, failure);
    }

    /** Reports a verified existing publication when only the confirmation FD close fails. */
    static PublishedAndVerifiedCloseFailureException confirmationCloseFailure(File target, int closeError) {
        return new PublishedAndVerifiedCloseFailureException(
                target, errno("close confirmation directory", closeError));
    }


    /** Builds read-back failure with the primary errno and any secondary close errno. */
    static IOException readFailureFromErrors(int primaryError, int closeError) {
        if (primaryError < 0 || closeError < 0) {
            return new IOException("native read-back returned an invalid error status");
        }
        if (primaryError == 0 && closeError == 0) return null;
        IOException failure = errno(
                primaryError != 0 ? "descriptor-relative read-back" : "close read-back descriptor",
                primaryError != 0 ? primaryError : closeError);
        if (primaryError != 0 && closeError != 0) {
            failure.addSuppressed(errno("close read-back descriptor", closeError));
        }
        return failure;
    }

    /** Converts {primary errno, close errno, created flag} without hiding either failure. */
    static IOException createFailureFromResult(int[] result) {
        if (result == null || result.length != 3 || result[0] < 0 || result[1] < 0
                || (result[2] != 0 && result[2] != 1)) {
            return new IOException("native create returned an invalid status tuple");
        }
        if (result[0] == 0 && result[1] == 0) return null;
        IOException failure = errno(
                result[0] != 0 ? "create/write/fsync temporary backup" : "close temporary backup",
                result[0] != 0 ? result[0] : result[1]);
        if (result[0] != 0 && result[1] != 0) {
            failure.addSuppressed(errno("close temporary backup", result[1]));
        }
        return failure;
    }

    private static IOException errno(String operation, int value) {
        return new IOException(operation + " failed with errno=" + value);
    }
}
