package dz.mukhbiri.app;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

/**
 * Experimental descriptor-relative replacement protocol for OwnerData files.
 *
 * Recovery is deliberately rollback-oriented: if a .bak exists, it is the
 * authoritative previous generation and is restored before reads or writes.
 * This is not wired into the Capacitor plugin and is not a drop-in Android
 * AtomicFile replacement.
 */
final class DescriptorRelativeAtomicFileCandidate {
    private static final int ENOENT = 2;
    private static final int MAX_BYTES = 28 * 1024 * 1024;

    private final PinnedOwnerDataDirectoryCandidate directory;

    DescriptorRelativeAtomicFileCandidate(PinnedOwnerDataDirectoryCandidate directory) {
        if (directory == null) throw new IllegalArgumentException("pinned directory is required");
        this.directory = directory;
    }

    synchronized void write(String name, byte[] bytes) throws IOException {
        validateName(name);
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_BYTES) {
            throw new IOException("replacement payload length is invalid");
        }
        recover(name);
        String backup = name + ".bak";
        String temp = name + ".tmp-" + UUID.randomUUID().toString().replace("-", "");
        boolean tempCreated = false;
        boolean published = false;
        IOException failure = null;
        try {
            directory.assertCurrent();
            int[] status = NativeRenameNoReplace.createAndSyncTracked(
                    directory.directoryFd(), temp, bytes);
            tempCreated = status != null && status.length == 3 && status[2] == 1;
            if (status == null || status.length != 3) {
                throw new IOException("temporary file creation returned an invalid status");
            }
            if (status[0] != 0 || status[1] != 0) {
                throw new IOException("temporary file write/fsync/close failed: primary="
                        + status[0] + " close=" + status[1]);
            }

            Set<String> names = names();
            if (names.contains(name)) {
                link(name, backup);
                syncDirectory();
                unlink(name);
                syncDirectory();
            }

            link(temp, name);
            published = true; // Namespace publication occurred even if the following fsync fails.
            syncDirectory();
            unlink(temp);
            tempCreated = false;
            syncDirectory();

            byte[] readBack = NativeRenameNoReplace.readFileAt(
                    directory.directoryFd(), name, MAX_BYTES);
            boolean matches = MessageDigest.isEqual(bytes, readBack);
            java.util.Arrays.fill(readBack, (byte) 0);
            if (!matches) {
                throw new IOException("published replacement failed byte-for-byte verification");
            }

            if (names().contains(backup)) {
                unlink(backup);
                syncDirectory();
            }
            directory.assertCurrent();
        } catch (IOException error) {
            failure = error;
            if (published && namesQuietly().contains(backup)) {
                try {
                    recover(name);
                } catch (IOException recoveryFailure) {
                    failure.addSuppressed(recoveryFailure);
                }
            }
        } finally {
            if (tempCreated) {
                try {
                    unlinkIfPresent(temp);
                    syncDirectory();
                } catch (IOException cleanupFailure) {
                    if (failure == null) failure = cleanupFailure;
                    else failure.addSuppressed(cleanupFailure);
                }
            }
        }
        if (failure != null) throw failure;
    }

    synchronized byte[] read(String name) throws IOException {
        validateName(name);
        recover(name);
        directory.assertCurrent();
        byte[] result = NativeRenameNoReplace.readFileAt(
                directory.directoryFd(), name, MAX_BYTES);
        directory.assertCurrent();
        return result;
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
        Set<String> names = names();
        if (!names.contains(backup)) {
            directory.assertCurrent();
            return;
        }

        // If both names exist, .bak wins: discard the possibly-uncommitted base.
        if (names.contains(name)) {
            unlink(name);
            syncDirectory();
        }
        link(backup, name);
        syncDirectory();
        unlink(backup);
        syncDirectory();
        directory.assertCurrent();
    }

    private Set<String> names() throws IOException {
        directory.assertCurrent();
        String[] listed = NativeRenameNoReplace.listDirectory(directory.directoryFd());
        Set<String> result = new HashSet<>();
        if (listed != null) {
            for (String item : listed) result.add(item);
        }
        directory.assertCurrent();
        return result;
    }

    private Set<String> namesQuietly() {
        try { return names(); } catch (IOException ignored) { return new HashSet<>(); }
    }

    private void link(String source, String target) throws IOException {
        directory.assertCurrent();
        int error = NativeRenameNoReplace.linkAt(directory.directoryFd(), source, target);
        if (error != 0) throw errno("link " + source + " -> " + target, error);
        directory.assertCurrent();
    }

    private void unlink(String name) throws IOException {
        directory.assertCurrent();
        int error = NativeRenameNoReplace.unlinkAt(directory.directoryFd(), name);
        if (error != 0) throw errno("unlink " + name, error);
        directory.assertCurrent();
    }

    private void unlinkIfPresent(String name) throws IOException {
        if (!names().contains(name)) return;
        unlink(name);
    }

    private void syncDirectory() throws IOException {
        directory.assertCurrent();
        int error = NativeRenameNoReplace.syncDirectory(directory.directoryFd());
        if (error != 0) throw errno("fsync OwnerData directory", error);
        directory.assertCurrent();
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
