package dz.mukhbiri.app;

import static org.junit.Assert.*;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

@RunWith(AndroidJUnit4.class)
public final class ExclusiveCreatePublisherCandidateTest {
    private File newDirectory() {
        File dir = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
            "exclusive-create-candidate-" + UUID.randomUUID());
        assertTrue(dir.mkdir());
        return dir;
    }

    private byte[] readBytes(File file) throws Exception {
        try (FileInputStream input = new FileInputStream(file); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[256]; int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }

    private void removeTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        file.delete();
    }

    @Test
    public void exclusiveCreatePublishesExactBytesAndNeverReplaces() throws Exception {
        File dir = newDirectory();
        String operationId = UUID.randomUUID().toString().replace("-", "");
        byte[] first = new byte[4096];
        byte[] second = new byte[4096];
        Arrays.fill(first, (byte) 0x2a);
        Arrays.fill(second, (byte) 0x6b);
        try {
            File target = ExclusiveCreatePublisherCandidate.publish(dir, operationId, first);
            assertTrue(target.isFile());
            assertTrue(ExclusiveCreatePublisherCandidate.confirmExisting(dir, operationId, first));
            try {
                ExclusiveCreatePublisherCandidate.publish(dir, operationId, second);
                fail("second exclusive create must not replace existing target");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("errno=17"));
            }
            assertTrue("existing bytes must reconcile unchanged",
                ExclusiveCreatePublisherCandidate.confirmExisting(dir, operationId, first));
            try {
                ExclusiveCreatePublisherCandidate.confirmExisting(dir, operationId, second);
                fail("different bytes must not reconcile");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("differs"));
            }
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void interruptedLookingPartialTargetIsNeverAcceptedOrOverwritten() throws Exception {
        File dir = newDirectory();
        String operationId = UUID.randomUUID().toString().replace("-", "");
        String name = ExclusiveCreatePublisherCandidate.targetName(operationId);
        byte[] expected = new byte[512];
        byte[] partial = new byte[] { 1, 2, 3, 4 };
        try {
            try (FileOutputStream output = new FileOutputStream(new File(dir, name))) {
                output.write(partial);
                output.getFD().sync();
            }
            try {
                ExclusiveCreatePublisherCandidate.publish(dir, operationId, expected);
                fail("partial final target must block publication rather than be replaced");
            } catch (java.io.IOException expectedFailure) {
                assertTrue(expectedFailure.getMessage().contains("errno=17"));
            }
            try {
                ExclusiveCreatePublisherCandidate.confirmExisting(dir, operationId, expected);
                fail("partial target must not be accepted as a completed backup");
            } catch (java.io.IOException expectedFailure) {
                assertTrue(expectedFailure.getMessage().contains("read") ||
                    expectedFailure.getMessage().contains("differs") ||
                    expectedFailure.getMessage().contains("invalid"));
            }
            assertArrayEquals(partial, readBytes(new File(dir, name)));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void concurrentExclusiveCreateHasExactlyOneWinner() throws Exception {
        File dir = newDirectory();
        String operationId = UUID.randomUUID().toString().replace("-", "");
        byte[] a = new byte[2048];
        byte[] b = new byte[2048];
        Arrays.fill(a, (byte) 0x11);
        Arrays.fill(b, (byte) 0x22);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> one = pool.submit(() -> {
                ready.countDown(); start.await();
                try { ExclusiveCreatePublisherCandidate.publish(dir, operationId, a); return true; }
                catch (java.io.IOException expected) { return false; }
            });
            Future<Boolean> two = pool.submit(() -> {
                ready.countDown(); start.await();
                try { ExclusiveCreatePublisherCandidate.publish(dir, operationId, b); return true; }
                catch (java.io.IOException expected) { return false; }
            });
            ready.await();
            start.countDown();
            boolean firstSucceeded = one.get();
            boolean secondSucceeded = two.get();
            assertNotEquals("exactly one publisher must win", firstSucceeded, secondSucceeded);
            byte[] published = readBytes(new File(dir, ExclusiveCreatePublisherCandidate.targetName(operationId)));
            boolean firstPayloadWon = Arrays.equals(published, a);
            boolean secondPayloadWon = Arrays.equals(published, b);
            assertTrue("published bytes must match one complete contender", firstPayloadWon || secondPayloadWon);
            assertTrue("the successful publisher must match the published bytes",
                (firstSucceeded && firstPayloadWon) || (secondSucceeded && secondPayloadWon));
            byte[] winner = firstPayloadWon ? a : b;
            assertTrue(ExclusiveCreatePublisherCandidate.confirmExisting(dir, operationId, winner));
        } finally {
            pool.shutdownNow();
            removeTree(dir);
        }
    }
}
