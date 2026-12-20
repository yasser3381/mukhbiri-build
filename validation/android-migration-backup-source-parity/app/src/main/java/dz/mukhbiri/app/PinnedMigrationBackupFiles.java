package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.UUID;

/**
 * All backup artifact I/O is relative to the exact directory descriptor owned
 * by DirectoryFlockLockCandidate. This class never opens or closes that descriptor.
 */
final class PinnedMigrationBackupFiles {
    private PinnedMigrationBackupFiles() {}

    static String[] list(DirectoryFlockLockCandidate lock) throws Exception {
        synchronized (lock) {
            lock.assertCurrent();
            String[] names = NativeRenameNoReplace.listDirectory(lock.directoryFd());
            lock.assertCurrent();
            return names;
        }
    }

    static byte[] read(DirectoryFlockLockCandidate lock, String name, int maxBytes) throws Exception {
        requireComponent(name);
        synchronized (lock) {
            lock.assertCurrent();
            byte[] bytes = NativeRenameNoReplace.readFileAt(lock.directoryFd(), name, maxBytes);
            try {
                lock.assertCurrent();
                return bytes;
            } catch (Exception stale) {
                Arrays.fill(bytes, (byte) 0);
                throw stale;
            }
        }
    }

    static void publishNoReplace(DirectoryFlockLockCandidate lock, String targetName,
            byte[] bytes, int maxBytes) throws Exception {
        requireComponent(targetName);
        if (bytes == null || bytes.length < 1 || bytes.length > maxBytes) {
            throw new IllegalArgumentException("invalid descriptor-relative backup publication");
        }
        synchronized (lock) {
            lock.assertCurrent();
            int directoryFd = lock.directoryFd();
            String temporaryName = "." + targetName + "." + UUID.randomUUID().toString().replace("-", "") + ".tmp";
            boolean temporaryMayExist = false;
            boolean published = false;
            Exception primary = null;
            try {
                int[] created = NativeRenameNoReplace.createAndSyncTracked(directoryFd, temporaryName, bytes);
                if (created == null || created.length != 3 || created[0] < 0 || created[1] < 0
                        || (created[2] != 0 && created[2] != 1)) {
                    throw new IOException("native temporary create returned an invalid status");
                }
                temporaryMayExist = created[2] != 0;
                if (created[0] != 0 || created[1] != 0) {
                    IOException failure = new IOException("create/write/fsync temporary backup errno="
                            + (created[0] != 0 ? created[0] : created[1]));
                    if (created[0] != 0 && created[1] != 0) {
                        failure.addSuppressed(new IOException("close temporary backup errno=" + created[1]));
                    }
                    throw failure;
                }
                temporaryMayExist = true;
                lock.assertCurrent();
                int publishError = NativeRenameNoReplace.renameNoReplace(directoryFd, temporaryName, targetName);
                if (publishError == android.system.OsConstants.ENOSYS) {
                    publishError = NativeRenameNoReplace.renameNoReplaceUnderDirectoryLock(
                            directoryFd, temporaryName, targetName);
                }
                if (publishError != 0) throw new IOException("no-replace backup publication errno=" + publishError);
                published = true;
                temporaryMayExist = false;
                int syncError = NativeRenameNoReplace.syncDirectory(directoryFd);
                if (syncError != 0) throw new IOException("backup directory fsync errno=" + syncError);
                lock.assertCurrent();
                byte[] readBack = NativeRenameNoReplace.readFileAt(directoryFd, targetName, maxBytes);
                try {
                    if (!MessageDigest.isEqual(bytes, readBack)) {
                        throw new IOException("descriptor-relative backup read-back mismatch");
                    }
                } finally {
                    Arrays.fill(readBack, (byte) 0);
                }
                lock.assertCurrent();
            } catch (Exception error) {
                primary = error;
                if (temporaryMayExist && !published) {
                    int unlinkError = NativeRenameNoReplace.unlinkAt(directoryFd, temporaryName);
                    if (unlinkError != 0 && unlinkError != android.system.OsConstants.ENOENT) {
                        error.addSuppressed(new IOException("temporary backup cleanup errno=" + unlinkError));
                    } else {
                        int cleanupSync = NativeRenameNoReplace.syncDirectory(directoryFd);
                        if (cleanupSync != 0) error.addSuppressed(new IOException("temporary cleanup directory fsync errno=" + cleanupSync));
                    }
                }
                if (published) throw new PublishedButUnconfirmedException(error);
                throw error;
            }
        }
    }

    static void replaceAtomically(DirectoryFlockLockCandidate lock, String targetName,
            byte[] bytes, int maxBytes) throws Exception {
        requireComponent(targetName);
        if (bytes == null || bytes.length < 1 || bytes.length > maxBytes) {
            throw new IllegalArgumentException("invalid descriptor-relative replacement");
        }
        synchronized (lock) {
            lock.assertCurrent();
            int fd = lock.directoryFd();
            String temporaryName = "." + targetName + "." + UUID.randomUUID().toString().replace("-", "") + ".tmp";
            boolean tempMayExist = false;
            boolean published = false;
            try {
                int[] created = NativeRenameNoReplace.createAndSyncTracked(fd, temporaryName, bytes);
                if (created == null || created.length != 3 || created[0] < 0 || created[1] < 0
                        || (created[2] != 0 && created[2] != 1)) {
                    throw new IOException("native fence create returned invalid status");
                }
                tempMayExist = created[2] != 0;
                if (created[0] != 0 || created[1] != 0) {
                    throw new IOException("fence temp create/write/fsync errno="
                            + (created[0] != 0 ? created[0] : created[1]));
                }
                tempMayExist = true;
                lock.assertCurrent();
                int renameError = NativeRenameNoReplace.renameAtReplace(fd, temporaryName, targetName);
                if (renameError != 0) throw new IOException("atomic fence rename errno=" + renameError);
                published = true;
                tempMayExist = false;
                int syncError = NativeRenameNoReplace.syncDirectory(fd);
                if (syncError != 0) throw new IOException("fence directory fsync errno=" + syncError);
                lock.assertCurrent();
                byte[] readBack = NativeRenameNoReplace.readFileAt(fd, targetName, maxBytes);
                try {
                    if (!MessageDigest.isEqual(bytes, readBack)) throw new IOException("fence read-back mismatch");
                } finally {
                    Arrays.fill(readBack, (byte) 0);
                }
                lock.assertCurrent();
            } catch (Exception error) {
                if (tempMayExist && !published) {
                    int unlinkError = NativeRenameNoReplace.unlinkAt(fd, temporaryName);
                    if (unlinkError != 0 && unlinkError != android.system.OsConstants.ENOENT) {
                        error.addSuppressed(new IOException("fence temp cleanup errno=" + unlinkError));
                    } else {
                        int syncError = NativeRenameNoReplace.syncDirectory(fd);
                        if (syncError != 0) error.addSuppressed(new IOException("fence cleanup fsync errno=" + syncError));
                    }
                }
                if (published) throw new PublishedButUnconfirmedException(error);
                throw error;
            }
        }
    }

    static boolean containsBackupFiles(DirectoryFlockLockCandidate lock) throws Exception {
        for (String name : list(lock)) {
            if (name.endsWith(".mgbak") || name.endsWith(".tmp") || name.endsWith(".bundle")) return true;
        }
        return false;
    }

    private static void requireComponent(String name) {
        if (name == null || name.isEmpty() || name.equals(".") || name.equals("..") || name.contains("/")) {
            throw new IllegalArgumentException("invalid descriptor-relative filename");
        }
    }

    static final class PublishedButUnconfirmedException extends IOException {
        PublishedButUnconfirmedException(Throwable cause) {
            super("backup/fence was published but durable read-back was not confirmed", cause);
        }
    }
}
