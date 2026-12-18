package dz.mukhbiri.app;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/**
 * Experimental copy-and-rename OwnerData replacement protocol.
 * Uses only descriptor-relative operations and same-directory renameat.
 * Not wired to Capacitor and not a production AtomicFile replacement.
 */
final class DescriptorRelativeRenameAtomicFileCandidate {
    private static final int MAX_BYTES = 28 * 1024 * 1024;

    interface DurableTempCreator {
        int[] create(int directoryFd, String name, byte[] bytes);
    }

    private final PinnedOwnerDataDirectoryCandidate directory;
    private final DurableTempCreator tempCreator;

    DescriptorRelativeRenameAtomicFileCandidate(PinnedOwnerDataDirectoryCandidate directory) {
        this(directory, NativeRenameNoReplace::createAndSyncTracked);
    }

    DescriptorRelativeRenameAtomicFileCandidate(PinnedOwnerDataDirectoryCandidate directory,
            DurableTempCreator tempCreator) {
        if (directory == null) throw new IllegalArgumentException("pinned directory is required");
        if (tempCreator == null) throw new IllegalArgumentException("durable temp creator is required");
        this.directory = directory;
        this.tempCreator = tempCreator;
    }

    synchronized void write(String name, byte[] bytes) throws IOException {
        validateName(name);
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES) {
            throw new IOException("replacement payload length is invalid");
        }
        recover(name);
        String backup = name + ".bak";
        String backupTemp = tempName(name, "backup");
        String replacementTemp = tempName(name, "replacement");
        boolean backupTempPresent = false;
        boolean replacementTempPresent = false;
        IOException failure = null;
        try {
            directory.assertCurrent();
            if (names().contains(name)) {
                byte[] previous = NativeRenameNoReplace.readFileAt(directory.directoryFd(), name, MAX_BYTES);
                try {
                    createDurable(backupTemp, previous);
                    backupTempPresent = true;
                } finally {
                    Arrays.fill(previous, (byte) 0);
                }
                rename(backupTemp, backup);
                backupTempPresent = false;
                syncDirectory();
            }

            createDurable(replacementTemp, bytes);
            replacementTempPresent = true;
            rename(replacementTemp, name);
            replacementTempPresent = false;
            syncDirectory();

            byte[] actual = NativeRenameNoReplace.readFileAt(directory.directoryFd(), name, MAX_BYTES);
            boolean matches = MessageDigest.isEqual(bytes, actual);
            Arrays.fill(actual, (byte) 0);
            if (!matches) throw new IOException("replacement read-back mismatch");

            if (names().contains(backup)) {
                unlink(backup);
                syncDirectory();
            }
            directory.assertCurrent();
        } catch (IOException error) {
            failure = error;
        } finally {
            if (backupTempPresent) failure = cleanup(backupTemp, failure);
            if (replacementTempPresent) failure = cleanup(replacementTemp, failure);
        }
        if (failure != null) throw failure;
    }

    synchronized byte[] read(String name) throws IOException {
        validateName(name);
        recover(name);
        directory.assertCurrent();
        byte[] bytes = NativeRenameNoReplace.readFileAt(directory.directoryFd(), name, MAX_BYTES);
        directory.assertCurrent();
        return bytes;
    }

    synchronized boolean exists(String name) throws IOException {
        validateName(name);
        recover(name);
        directory.assertCurrent();
        return names().contains(name);
    }

    synchronized void recover(String name) throws IOException {
        validateName(name);
        String backup = name + ".bak";
        if (!names().contains(backup)) {
            directory.assertCurrent();
            return;
        }

        byte[] previous = NativeRenameNoReplace.readFileAt(directory.directoryFd(), backup, MAX_BYTES);
        String restoreTemp = tempName(name, "restore");
        boolean restoreTempPresent = false;
        IOException failure = null;
        try {
            createDurable(restoreTemp, previous);
            restoreTempPresent = true;
            rename(restoreTemp, name);
            restoreTempPresent = false;
            syncDirectory();

            byte[] restored = NativeRenameNoReplace.readFileAt(directory.directoryFd(), name, MAX_BYTES);
            boolean matches = MessageDigest.isEqual(previous, restored);
            Arrays.fill(restored, (byte) 0);
            if (!matches) throw new IOException("restored backup read-back mismatch");

            unlink(backup);
            syncDirectory();
            directory.assertCurrent();
        } catch (IOException error) {
            failure = error;
        } finally {
            Arrays.fill(previous, (byte) 0);
            if (restoreTempPresent) failure = cleanup(restoreTemp, failure);
        }
        if (failure != null) throw failure;
    }

    private void createDurable(String name, byte[] bytes) throws IOException {
        int[] status = tempCreator.create(directory.directoryFd(), name, bytes);
        IOException failure = null;
        if (status == null || status.length != 3) {
            failure = new IOException("invalid native create status");
        } else if (status[0] != 0 || status[1] != 0 || status[2] != 1) {
            failure = new IOException("durable temp creation failed: primary=" + status[0]
                    + " close=" + status[1] + " complete=" + status[2]);
            // The JNI contract reports created=1 even when write/fsync/close fails.
            // Remove that incomplete file here: callers cannot set their presence
            // flag until this method returns successfully.
            if (status[2] != 1) {
                throw failure;
            }
        }
        if (failure == null) {
            try {
                directory.assertCurrent();
            } catch (IOException error) {
                failure = error;
            }
        }
        if (failure != null) {
            // A failed create may nevertheless have left an exclusive temp file.
            // Cleanup is descriptor-relative and preserves the original failure.
            throw cleanup(name, failure);
        }
    }

    private void rename(String source, String target) throws IOException {
        directory.assertCurrent();
        int error = NativeRenameNoReplace.renameAtReplace(directory.directoryFd(), source, target);
        if (error != 0) throw errno("rename " + source + " -> " + target, error);
        directory.assertCurrent();
    }

    private void unlink(String name) throws IOException {
        directory.assertCurrent();
        int error = NativeRenameNoReplace.unlinkAt(directory.directoryFd(), name);
        if (error != 0) throw errno("unlink " + name, error);
        directory.assertCurrent();
    }

    private IOException cleanup(String name, IOException primary) {
        try {
            if (names().contains(name)) {
                unlink(name);
                syncDirectory();
            }
        } catch (IOException cleanupFailure) {
            if (primary == null) return cleanupFailure;
            primary.addSuppressed(cleanupFailure);
        }
        return primary;
    }

    private void syncDirectory() throws IOException {
        directory.assertCurrent();
        int error = NativeRenameNoReplace.syncDirectory(directory.directoryFd());
        if (error != 0) throw errno("fsync OwnerData directory", error);
        directory.assertCurrent();
    }

    private Set<String> names() throws IOException {
        directory.assertCurrent();
        String[] listed = NativeRenameNoReplace.listDirectory(directory.directoryFd());
        Set<String> result = checkedNames(listed);
        directory.assertCurrent();
        return result;
    }

    static Set<String> checkedNames(String[] listed) throws IOException {
        if (listed == null) throw new IOException("unable to list pinned OwnerData directory");
        Set<String> result = new HashSet<>();
        for (String item : listed) result.add(item);
        return result;
    }

    private static String tempName(String name, String purpose) {
        return name + ".tmp-" + purpose + "-" + UUID.randomUUID().toString().replace("-", "");
    }

    private static void validateName(String name) {
        if (name == null || name.isEmpty() || name.contains("/") || name.equals(".")
                || name.equals("..") || name.endsWith(".bak") || name.contains(".tmp-")) {
            throw new IllegalArgumentException("invalid OwnerData file name");
        }
    }

    private static IOException errno(String operation, int error) {
        return new IOException(operation + " failed with errno=" + error);
    }
}
