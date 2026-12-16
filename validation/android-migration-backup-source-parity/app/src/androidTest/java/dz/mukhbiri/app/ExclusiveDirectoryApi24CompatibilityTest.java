package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.os.Build;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Assume;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.util.Arrays;
import java.util.UUID;
import javax.crypto.spec.SecretKeySpec;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicInteger;

@RunWith(AndroidJUnit4.class)
public final class ExclusiveDirectoryApi24CompatibilityTest {
    @Test
    public void exclusiveBundleMarkerAndRecoveryPrimitivesWorkOnApi24() throws Exception {
        Assume.assumeTrue("API24-only feasibility gate", Build.VERSION.SDK_INT == 24);
        File root = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "exclusive-directory-api24-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue("create root", root.mkdir());
        int rootFd = NativeRenameNoReplace.openDirectory(root);
        assertTrue("open root errno=" + (-rootFd), rootFd >= 0);
        int childFd = -1;
        int incompleteFd = -1;
        try {
            assertEquals("mkdirat exclusive claim", 0,
                    NativeRenameNoReplace.mkdirAt(rootFd, "operation.bundle", 0700));
            assertEquals("duplicate claim must not replace", 17,
                    NativeRenameNoReplace.mkdirAt(rootFd, "operation.bundle", 0700));
            File bundle = new File(root, "operation.bundle");
            childFd = NativeRenameNoReplace.openDirectory(bundle);
            assertTrue("open claimed directory errno=" + (-childFd), childFd >= 0);

            String operationId = "0123456789abcdef0123456789abcdef";
            byte[] payload = new byte[] { 3, 1, 4, 1, 5, 9, 2, 6 };
            int[] payloadResult = NativeRenameNoReplace.createAndSyncTracked(childFd, "payload.bin", payload);
            assertEquals("payload create/write/fsync primary error", 0, payloadResult[0]);
            assertEquals("payload close error", 0, payloadResult[1]);
            assertEquals("payload created", 1, payloadResult[2]);
            assertEquals("fsync payload directory entry", 0, NativeRenameNoReplace.syncDirectory(childFd));

            byte[] storedPayload = NativeRenameNoReplace.readFileAt(childFd, "payload.bin", 1024);
            try {
                assertArrayEquals("payload read-back before completion marker", payload, storedPayload);
            } finally {
                Arrays.fill(storedPayload, (byte) 0);
            }

            byte[] markerBytes = ExclusiveDirectoryBundleProtocolCandidate.createMarker(operationId, payload);
            int[] markerResult = NativeRenameNoReplace.createAndSyncTracked(childFd, "COMPLETE", markerBytes);
            assertEquals("exclusive completion marker create", 0, markerResult[0]);
            assertEquals("completion marker close", 0, markerResult[1]);
            assertEquals("completion marker created", 1, markerResult[2]);
            assertEquals("fsync completion marker", 0, NativeRenameNoReplace.syncDirectory(childFd));
            assertEquals("fsync parent directory claim", 0, NativeRenameNoReplace.syncDirectory(rootFd));

            byte[] storedMarker = NativeRenameNoReplace.readFileAt(childFd, "COMPLETE", 1024);
            try {
                assertTrue("marker must bind operation id, payload length and digest",
                        ExclusiveDirectoryBundleProtocolCandidate.validates(storedMarker, operationId, payload));
                assertFalse("marker must reject a different operation id",
                        ExclusiveDirectoryBundleProtocolCandidate.validates(storedMarker,
                                "fedcba9876543210fedcba9876543210", payload));
                byte[] changedPayload = payload.clone();
                changedPayload[0] ^= 0x7f;
                assertFalse("marker must reject changed payload bytes",
                        ExclusiveDirectoryBundleProtocolCandidate.validates(storedMarker, operationId, changedPayload));
                Arrays.fill(changedPayload, (byte) 0);
                byte[] corruptedMarker = storedMarker.clone();
                corruptedMarker[corruptedMarker.length - 1] ^= 0x01;
                assertFalse("marker must reject a changed digest", ExclusiveDirectoryBundleProtocolCandidate
                        .validates(corruptedMarker, operationId, payload));
                assertFalse("marker must reject truncation", ExclusiveDirectoryBundleProtocolCandidate
                        .validates(Arrays.copyOf(storedMarker, storedMarker.length - 1), operationId, payload));
                Arrays.fill(corruptedMarker, (byte) 0);
            } finally {
                Arrays.fill(storedMarker, (byte) 0);
                Arrays.fill(markerBytes, (byte) 0);
            }

            assertEquals("duplicate completion marker must fail EEXIST", 17,
                    NativeRenameNoReplace.createAndSyncTracked(childFd, "COMPLETE", new byte[] { 2 })[0]);

            String incompleteName = "daily-report-migration-" + operationId + ".bundle";
            assertEquals("claim an interrupted/incomplete bundle", 0,
                    NativeRenameNoReplace.mkdirAt(rootFd, incompleteName, 0700));
            incompleteFd = NativeRenameNoReplace.openDirectory(new File(root, incompleteName));
            assertTrue("open incomplete bundle errno=" + (-incompleteFd), incompleteFd >= 0);
            int[] incompletePayload = NativeRenameNoReplace.createAndSyncTracked(
                    incompleteFd, "payload.bin", new byte[] { 8, 8, 8 });
            assertEquals("incomplete payload write", 0, incompletePayload[0]);
            assertEquals("incomplete payload close", 0, incompletePayload[1]);
            assertEquals("sync incomplete payload", 0, NativeRenameNoReplace.syncDirectory(incompleteFd));
            assertFalse("bundle without COMPLETE marker remains incomplete",
                    new File(root, incompleteName + "/COMPLETE").exists());
            try {
                BackupArtifactBundleReader.readSourceSnapshotFromOpenedBundle(
                        rootFd, incompleteFd, incompleteName,
                        new SecretKeySpec(new byte[32], "AES"));
                throw new AssertionError("reader must reject a bundle without COMPLETE");
            } catch (java.io.IOException expected) {
                assertTrue("reader must classify missing completion marker as incomplete",
                        expected.getMessage().contains("incomplete"));
            }

            CountDownLatch ready = new CountDownLatch(2);
            CountDownLatch start = new CountDownLatch(1);
            AtomicInteger winners = new AtomicInteger();
            AtomicInteger collisions = new AtomicInteger();
            AtomicInteger unexpected = new AtomicInteger();
            Runnable claim = () -> {
                ready.countDown();
                try {
                    start.await();
                    int result = NativeRenameNoReplace.mkdirAt(rootFd, "racing.bundle", 0700);
                    if (result == 0) winners.incrementAndGet();
                    else if (result == 17) collisions.incrementAndGet();
                    else unexpected.incrementAndGet();
                } catch (Throwable failure) {
                    unexpected.incrementAndGet();
                }
            };
            Thread first = new Thread(claim, "bundle-claim-1");
            Thread second = new Thread(claim, "bundle-claim-2");
            first.start();
            second.start();
            ready.await();
            start.countDown();
            first.join();
            second.join();
            assertEquals("exactly one concurrent directory claim wins", 1, winners.get());
            assertEquals("loser receives EEXIST", 1, collisions.get());
            assertEquals("no unexpected concurrent claim errors", 0, unexpected.get());

            Log.i("ExclusiveDirectoryApi24", "EXCLUSIVE_DIRECTORY_API24 PASS mkdirat=PASS marker_binding=PASS incomplete_recovery=PASS concurrent_one_winner=PASS");
        } finally {
            if (incompleteFd >= 0) NativeRenameNoReplace.closeDirectory(incompleteFd);
            if (childFd >= 0) NativeRenameNoReplace.closeDirectory(childFd);
            NativeRenameNoReplace.closeDirectory(rootFd);
            deleteTree(new File(root, "operation.bundle"));
            deleteTree(new File(root, "daily-report-migration-0123456789abcdef0123456789abcdef.bundle"));
            deleteTree(new File(root, "racing.bundle"));
            root.delete();
        }
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }
}
