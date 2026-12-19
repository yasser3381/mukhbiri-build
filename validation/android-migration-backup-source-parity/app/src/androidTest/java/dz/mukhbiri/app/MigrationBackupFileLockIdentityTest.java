package dz.mukhbiri.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileDescriptor;
import java.io.RandomAccessFile;
import java.nio.channels.FileLock;
import java.util.UUID;

/**
 * Isolated proof of what Android FileLock proves and what it does not:
 * the open descriptor can be fstat'ed without reflection, while a pathname
 * can be rebound to a different inode without invalidating the held lock.
 */
@RunWith(AndroidJUnit4.class)
public final class MigrationBackupFileLockIdentityTest {
    private static final String TAG = "FileLockIdentityProbe";

    @Test
    public void openFileAndDirectoryDescriptorsExposeIdentityAcrossPathReplacement() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File cache = context.getCacheDir();
        File root = new File(cache, "filelock-identity-" + UUID.randomUUID().toString().replace("-", ""));
        File movedRoot = new File(cache, root.getName() + "-moved");
        File lockPath = new File(root, "daily-report-migration.lock");
        File movedLock = new File(root, "daily-report-migration.lock-moved");

        FileDescriptor directoryFd = null;
        RandomAccessFile openedLockFile = null;
        FileLock heldLock = null;
        RandomAccessFile replacementLockFile = null;
        boolean rootMoved = false;
        try {
            Os.mkdir(root.getAbsolutePath(), 0700);
            directoryFd = Os.open(root.getAbsolutePath(),
                    OsConstants.O_RDONLY | OsConstants.O_DIRECTORY | OsConstants.O_CLOEXEC, 0);

            openedLockFile = new RandomAccessFile(lockPath, "rw");
            heldLock = openedLockFile.getChannel().tryLock();
            assertNotNull("exclusive FileLock must be acquired", heldLock);

            StructStat pinnedDirectory = Os.fstat(directoryFd);
            StructStat currentDirectory = Os.stat(root.getAbsolutePath());
            assertSameIdentity("directory identity before replacement", pinnedDirectory, currentDirectory);

            StructStat openedLock = Os.fstat(openedLockFile.getFD());
            StructStat currentLock = Os.stat(lockPath.getAbsolutePath());
            assertSameIdentity("lock-file identity before replacement", openedLock, currentLock);

            Os.rename(lockPath.getAbsolutePath(), movedLock.getAbsolutePath());
            replacementLockFile = new RandomAccessFile(lockPath, "rw");
            replacementLockFile.close();
            replacementLockFile = null;

            StructStat replacementLock = Os.stat(lockPath.getAbsolutePath());
            assertDifferentIdentity("replaced lock-file pathname", openedLock, replacementLock);
            assertTrue("FileLock validity alone remains true for the originally opened inode", heldLock.isValid());

            Os.rename(root.getAbsolutePath(), movedRoot.getAbsolutePath());
            rootMoved = true;
            Os.mkdir(root.getAbsolutePath(), 0700);
            StructStat replacementDirectory = Os.stat(root.getAbsolutePath());
            assertDifferentIdentity("replaced backup-directory pathname", pinnedDirectory, replacementDirectory);
            assertTrue("renaming the directory does not by itself invalidate the open FileLock", heldLock.isValid());

            Log.i(TAG, "FILELOCK_FD_FSTAT=PASS"
                    + " LOCK_FILE_PATH_REPLACEMENT_DETECTED=PASS"
                    + " DIRECTORY_PATH_REPLACEMENT_DETECTED=PASS"
                    + " FILELOCK_VALIDITY_IS_NOT_PATH_IDENTITY=CONFIRMED");
        } finally {
            if (replacementLockFile != null) try { replacementLockFile.close(); } catch (Exception ignored) {}
            if (heldLock != null) try { heldLock.release(); } catch (Exception ignored) {}
            if (openedLockFile != null) try { openedLockFile.close(); } catch (Exception ignored) {}
            if (directoryFd != null) try { Os.close(directoryFd); } catch (Exception ignored) {}
            deleteTree(root);
            deleteTree(movedRoot);
            if (!rootMoved) deleteTree(movedRoot);
        }
    }

    private static void assertSameIdentity(String label, StructStat first, StructStat second) {
        assertTrue(label + " must have matching device and inode",
                first.st_dev == second.st_dev && first.st_ino == second.st_ino);
    }

    private static void assertDifferentIdentity(String label, StructStat first, StructStat second) {
        assertFalse(label + " must not retain the opened device/inode",
                first.st_dev == second.st_dev && first.st_ino == second.st_ino);
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        // Best-effort cleanup is confined to this UUID-scoped cache fixture.
        file.delete();
    }
}
