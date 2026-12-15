package dz.mukhbiri.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.os.Build;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.util.UUID;

/**
 * API24 feasibility test for an exclusive-directory publication layout.
 * This tests primitives only; it does not change the existing backup file format.
 */
@RunWith(AndroidJUnit4.class)
public final class ExclusiveDirectoryApi24CompatibilityTest {
    @Test
    public void mkdiratExclusiveClaimAndCompletionMarkerWorkOnApi24() throws Exception {
        Assume.assumeTrue("API24-only feasibility gate", Build.VERSION.SDK_INT == 24);
        File root = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "exclusive-directory-api24-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue("create root", root.mkdir());
        int rootFd = NativeRenameNoReplace.openDirectory(root);
        assertTrue("open root errno=" + (-rootFd), rootFd >= 0);
        int childFd = -1;
        try {
            assertEquals("mkdirat exclusive claim", 0,
                    NativeRenameNoReplace.mkdirAt(rootFd, "operation.bundle", 0700));
            assertEquals("duplicate claim must not replace", 17,
                    NativeRenameNoReplace.mkdirAt(rootFd, "operation.bundle", 0700));
            File bundle = new File(root, "operation.bundle");
            childFd = NativeRenameNoReplace.openDirectory(bundle);
            assertTrue("open claimed directory errno=" + (-childFd), childFd >= 0);
            byte[] payload = new byte[] { 3, 1, 4, 1, 5, 9 };
            int[] result = NativeRenameNoReplace.createAndSyncTracked(childFd, "payload.bin", payload);
            assertEquals("payload create/write/fsync primary error", 0, result[0]);
            assertEquals("payload close error", 0, result[1]);
            assertEquals("payload created", 1, result[2]);
            assertEquals("fsync bundle contents", 0, NativeRenameNoReplace.syncDirectory(childFd));
            int[] marker = NativeRenameNoReplace.createAndSyncTracked(childFd, "COMPLETE", new byte[] { 1 });
            assertEquals("exclusive completion marker", 0, marker[0]);
            assertEquals("completion marker close", 0, marker[1]);
            assertEquals("completion marker created", 1, marker[2]);
            assertEquals("fsync completion marker", 0, NativeRenameNoReplace.syncDirectory(childFd));
            assertEquals("fsync parent directory claim", 0, NativeRenameNoReplace.syncDirectory(rootFd));
            assertEquals("duplicate completion marker must fail EEXIST", 17,
                    NativeRenameNoReplace.createAndSyncTracked(childFd, "COMPLETE", new byte[] { 2 })[0]);
            Log.i("ExclusiveDirectoryApi24", "EXCLUSIVE_DIRECTORY_API24 PASS mkdirat=PASS duplicate=EEXIST payload=PASS marker=PASS");
        } finally {
            if (childFd >= 0) NativeRenameNoReplace.closeDirectory(childFd);
            NativeRenameNoReplace.closeDirectory(rootFd);
            File bundle = new File(root, "operation.bundle");
            File[] children = bundle.listFiles();
            if (children != null) for (File child : children) child.delete();
            bundle.delete();
            root.delete();
        }
    }
}
