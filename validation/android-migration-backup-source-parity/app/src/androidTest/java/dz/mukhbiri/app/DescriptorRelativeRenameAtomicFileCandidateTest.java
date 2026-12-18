package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class DescriptorRelativeRenameAtomicFileCandidateTest {
    @Test
    public void copiesPreviousGenerationAndAtomicallyReplacesTarget() throws Exception {
        try (Fixture f = new Fixture()) {
            byte[] oldBytes = "old-generation-قديم".getBytes(StandardCharsets.UTF_8);
            byte[] newBytes = "new-generation-جديد".getBytes(StandardCharsets.UTF_8);
            f.create("ledger.bin", oldBytes);
            new DescriptorRelativeRenameAtomicFileCandidate(f.pinned).write("ledger.bin", newBytes);
            assertArrayEquals(newBytes, new DescriptorRelativeRenameAtomicFileCandidate(f.pinned).read("ledger.bin"));
            assertFalse(f.contains("ledger.bin.bak"));
            assertFalse(f.hasTempFiles());
        }
    }

    @Test
    public void recoveryRestoresBackupOverPossiblyUncommittedTarget() throws Exception {
        try (Fixture f = new Fixture()) {
            byte[] oldBytes = "committed-generation".getBytes(StandardCharsets.UTF_8);
            byte[] uncommitted = "possibly-uncommitted".getBytes(StandardCharsets.UTF_8);
            f.create("ledger.bin.bak", oldBytes);
            f.create("ledger.bin", uncommitted);
            DescriptorRelativeRenameAtomicFileCandidate candidate =
                    new DescriptorRelativeRenameAtomicFileCandidate(f.pinned);
            assertArrayEquals(oldBytes, candidate.read("ledger.bin"));
            assertFalse(f.contains("ledger.bin.bak"));
            assertFalse(f.hasTempFiles());
        }
    }

    @Test
    public void firstPublicationUsesRenameAtWithoutBackup() throws Exception {
        try (Fixture f = new Fixture()) {
            byte[] bytes = "first-generation".getBytes(StandardCharsets.UTF_8);
            new DescriptorRelativeRenameAtomicFileCandidate(f.pinned).write("ledger.bin", bytes);
            assertArrayEquals(bytes, NativeRenameNoReplace.readFileAt(f.pinned.directoryFd(), "ledger.bin", 1024));
            assertFalse(f.contains("ledger.bin.bak"));
        }
    }

    private static final class Fixture implements AutoCloseable {
        final File parent;
        final DirectoryFlockLockCandidate lock;
        final PinnedOwnerDataDirectoryCandidate pinned;
        Fixture() throws Exception {
            parent = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                    "rename-atomic-test-" + UUID.randomUUID().toString().replace("-", ""));
            assertTrue(parent.mkdir());
            File lockDir = new File(parent, "backup-lock");
            assertTrue(lockDir.mkdir());
            lock = DirectoryFlockLockCandidate.acquire(lockDir);
            pinned = PinnedOwnerDataDirectoryCandidate.acquire(lock, true);
        }
        void create(String name, byte[] bytes) throws Exception {
            int[] status = NativeRenameNoReplace.createAndSyncTracked(pinned.directoryFd(), name, bytes);
            assertTrue(status != null && status.length == 3 && status[0] == 0
                    && status[1] == 0 && status[2] == 1);
        }
        boolean contains(String name) throws Exception {
            for (String item : NativeRenameNoReplace.listDirectory(pinned.directoryFd())) {
                if (name.equals(item)) return true;
            }
            return false;
        }
        boolean hasTempFiles() throws Exception {
            for (String item : NativeRenameNoReplace.listDirectory(pinned.directoryFd())) {
                if (item.contains(".tmp-")) return true;
            }
            return false;
        }
        @Override public void close() throws Exception {
            pinned.close();
            lock.close();
        }
    }
}
