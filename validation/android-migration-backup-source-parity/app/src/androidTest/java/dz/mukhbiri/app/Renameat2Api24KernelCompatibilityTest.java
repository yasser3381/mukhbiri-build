package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.util.Log;
import android.os.Build;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileInputStream;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public class Renameat2Api24KernelCompatibilityTest {
    @Test
    public void renameat2NoReplaceIsAvailableAndNeverReplacesExistingTarget() throws Exception {
        assertEquals("this compatibility gate must run on the minimum supported Android API", 24, Build.VERSION.SDK_INT);
        File root = new File(
            InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
            "renameat2-kernel-compat-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue("create isolated app-private test directory", root.mkdir());

        int directoryFd = NoReplacePublicationProbe.openDirectory(root.getAbsolutePath());
        assertTrue("open directory descriptor errno=" + (-directoryFd), directoryFd >= 0);
        String firstTemp = ".first.tmp";
        String secondTemp = ".second.tmp";
        String targetName = "published.mgbak";
        byte[] first = new byte[] { 11, 22, 33, 44 };
        byte[] second = new byte[] { 55, 66, 77, 88 };
        try {
            assertEquals("first temp create/write/fsync", 0,
                NoReplacePublicationProbe.createAndSyncTracked(directoryFd, firstTemp, first));
            int firstPublish = NoReplacePublicationProbe.renameNoReplace(directoryFd, firstTemp, targetName);
            assertEquals("renameat2(RENAME_NOREPLACE) must publish on this Android kernel", 0, firstPublish);

            assertEquals("second temp create/write/fsync", 0,
                NoReplacePublicationProbe.createAndSyncTracked(directoryFd, secondTemp, second));
            int collision = NoReplacePublicationProbe.renameNoReplace(directoryFd, secondTemp, targetName);
            assertEquals("existing target must be preserved with EEXIST", 17, collision);

            File published = new File(root, targetName);
            byte[] actual = new byte[(int) published.length()];
            try (FileInputStream input = new FileInputStream(published)) {
                int offset = 0;
                while (offset < actual.length) {
                    int count = input.read(actual, offset, actual.length - offset);
                    assertTrue("published file read must make progress", count > 0);
                    offset += count;
                }
                assertEquals("published file has no trailing bytes", -1, input.read());
            }
            assertArrayEquals("collision must not replace original bytes", first, actual);
            assertEquals("remove unconsumed collision temp", 0,
                NoReplacePublicationProbe.unlinkAt(directoryFd, secondTemp));
            assertEquals("directory fsync after collision cleanup", 0,
                NoReplacePublicationProbe.syncDirectory(directoryFd));
            Log.i("Renameat2Api24KernelCompatibility", "RENAMEAT2_KERNEL_COMPAT PASS publish=PASS collision=EEXIST original_preserved=PASS");
        } finally {
            int closeError = NoReplacePublicationProbe.closeDirectory(directoryFd);
            assertEquals("close directory descriptor", 0, closeError);
            File[] leftovers = root.listFiles();
            if (leftovers != null) for (File item : leftovers) item.delete();
            assertTrue("remove isolated test directory", root.delete());
        }
    }
}
