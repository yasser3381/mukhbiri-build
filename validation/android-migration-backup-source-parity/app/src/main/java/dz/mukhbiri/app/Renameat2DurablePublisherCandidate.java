package dz.mukhbiri.app;

import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.UUID;

/** Validation-only candidate: durable no-replace publication via renameat2. */
final class Renameat2DurablePublisherCandidate {
    static final int MAX_STORED_BYTES = 27 * 1024 * 1024 + 1024;

    private Renameat2DurablePublisherCandidate() {}

    static final class PublishedButUnconfirmedException extends java.io.IOException {
        private final File target;
        PublishedButUnconfirmedException(File target, Exception cause) {
            super("backup was published but durability/read-back confirmation failed: " + cause.getMessage());
            this.target = target;
            initCause(cause);
        }
        File target() { return target; }
    }

    /** Reconcile a prior published-but-unconfirmed result without creating or replacing a file. */
    static File confirmPublishedTarget(File directory, String operationId, byte[] expectedBytes) throws Exception {
        if (directory == null || operationId == null || !operationId.matches("[a-f0-9]{32}")
                || expectedBytes == null || expectedBytes.length == 0
                || expectedBytes.length > MAX_STORED_BYTES
                || !directory.isDirectory() || MukhbiriMigrationBackupPlugin.isSymbolicLink(directory)) {
            throw new IllegalArgumentException("invalid candidate confirmation input");
        }
        File target = new File(directory, "daily-report-migration-" + operationId + ".mgbak");
        int directoryFd = NoReplacePublicationProbe.openDirectory(directory.getAbsolutePath());
        if (directoryFd < 0) throw new java.io.IOException("open directory for confirmation errno=" + (-directoryFd));
        Exception primaryError = null;
        try {
            int syncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
            if (syncError != 0) throw new java.io.IOException("directory fsync during confirmation errno=" + syncError);
            byte[] readBack = readFile(target);
            try {
                if (!MessageDigest.isEqual(expectedBytes, readBack)) {
                    throw new java.io.IOException("published target does not match expected operation bytes");
                }
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Exception error) {
            primaryError = error;
            throw error;
        } finally {
            int closeError = NoReplacePublicationProbe.closeDirectory(directoryFd);
            if (closeError != 0) {
                java.io.IOException closeFailure =
                    new java.io.IOException("close confirmation directory descriptor errno=" + closeError);
                if (primaryError != null) primaryError.addSuppressed(closeFailure);
                else throw closeFailure;
            }
        }
    }

    private static byte[] readFile(File file) throws Exception {
        if (file == null || MukhbiriMigrationBackupPlugin.isSymbolicLink(file)
                || !file.isFile() || file.length() < 1 || file.length() > MAX_STORED_BYTES) {
            throw new java.io.IOException("candidate target length or type invalid");
        }
        long expectedLength = file.length();
        try (FileInputStream input = new FileInputStream(file);
             ByteArrayOutputStream output = new ByteArrayOutputStream((int) expectedLength)) {
            byte[] buffer = new byte[8192];
            int total = 0;
            try {
                int count;
                while ((count = input.read(buffer)) != -1) {
                    if (count == 0) continue;
                    if (count > MAX_STORED_BYTES - total) {
                        throw new java.io.IOException("candidate target exceeds stored byte limit");
                    }
                    output.write(buffer, 0, count);
                    total += count;
                }
            } finally {
                Arrays.fill(buffer, (byte) 0);
            }
            if (total != expectedLength || file.length() != expectedLength) {
                byte[] partial = output.toByteArray();
                Arrays.fill(partial, (byte) 0);
                throw new java.io.IOException("candidate target changed during read-back");
            }
            return output.toByteArray();
        }
    }

    interface ReadBackReader { byte[] read(File file) throws Exception; }
    interface DirectoryCloser { int close(int directoryFd); }

    static final class PublishedAndVerifiedCloseFailureException extends java.io.IOException {
        private final File target;
        PublishedAndVerifiedCloseFailureException(File target, Exception cause) {
            super("backup was published and read-back verified, but directory descriptor close failed: " + cause.getMessage());
            this.target = target;
            initCause(cause);
        }
        File target() { return target; }
    }

    static File writeExclusiveDurable(File directory, String operationId, byte[] bytes) throws Exception {
        return writeExclusiveDurable(directory, operationId, bytes,
            Renameat2DurablePublisherCandidate::readFile, NoReplacePublicationProbe::closeDirectory);
    }

    static File writeExclusiveDurable(File directory, String operationId, byte[] bytes, ReadBackReader readBackReader) throws Exception {
        return writeExclusiveDurable(directory, operationId, bytes,
            readBackReader, NoReplacePublicationProbe::closeDirectory);
    }

    static File writeExclusiveDurable(File directory, String operationId, byte[] bytes,
            ReadBackReader readBackReader, DirectoryCloser directoryCloser) throws Exception {
        if (directory == null || operationId == null || !operationId.matches("[a-f0-9]{32}")
                || bytes == null || bytes.length == 0 || bytes.length > MAX_STORED_BYTES
                || readBackReader == null || directoryCloser == null) {
            throw new IllegalArgumentException("invalid candidate publication input");
        }
        if (!directory.isDirectory() || MukhbiriMigrationBackupPlugin.isSymbolicLink(directory)) {
            throw new IllegalStateException("unsafe candidate directory");
        }
        String targetName = "daily-report-migration-" + operationId + ".mgbak";
        String temporaryName = "." + targetName + "." + UUID.randomUUID() + ".tmp";
        File target = new File(directory, targetName);
        int directoryFd = NoReplacePublicationProbe.openDirectory(directory.getAbsolutePath());
        if (directoryFd < 0) throw new java.io.IOException("open directory errno=" + (-directoryFd));
        boolean published = false;
        boolean tempMayExist = false;
        boolean readBackVerified = false;
        Exception primaryError = null;
        try {
            int createResult = NoReplacePublicationProbe.createAndSyncTracked(directoryFd, temporaryName, bytes);
            if (createResult != 0) {
                tempMayExist = createResult > 0;
                throw new java.io.IOException("create/write/fsync temp errno=" + Math.abs(createResult));
            }
            tempMayExist = true;
            int publishError = NoReplacePublicationProbe.renameNoReplace(directoryFd, temporaryName, targetName);
            if (publishError != 0) throw new java.io.IOException("renameat2 no-replace errno=" + publishError);
            published = true;
            tempMayExist = false;
            int directorySyncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
            if (directorySyncError != 0) throw new java.io.IOException("directory fsync after publish errno=" + directorySyncError);
            byte[] readBack = readBackReader.read(target);
            try {
                if (!MessageDigest.isEqual(bytes, readBack)) throw new java.io.IOException("candidate read-back mismatch");
                readBackVerified = true;
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Exception error) {
            if (published) {
                PublishedButUnconfirmedException state = new PublishedButUnconfirmedException(target, error);
                primaryError = state;
                throw state;
            }
            primaryError = error;
            if (tempMayExist) {
                int unlinkError = NoReplacePublicationProbe.unlinkAt(directoryFd, temporaryName);
                if (unlinkError != 0 && unlinkError != 2) error.addSuppressed(new java.io.IOException("temp cleanup errno=" + unlinkError));
                else {
                    int cleanupSyncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
                    if (cleanupSyncError != 0) error.addSuppressed(new java.io.IOException("directory fsync after cleanup errno=" + cleanupSyncError));
                }
            }
            throw error;
        } finally {
            int closeError = directoryCloser.close(directoryFd);
            if (closeError != 0) {
                java.io.IOException closeFailure =
                    new java.io.IOException("close directory descriptor errno=" + closeError);
                if (primaryError != null) primaryError.addSuppressed(closeFailure);
                else if (published && readBackVerified) {
                    throw new PublishedAndVerifiedCloseFailureException(target, closeFailure);
                } else throw closeFailure;
            }
        }
    }
}
