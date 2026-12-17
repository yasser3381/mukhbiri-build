package dz.mukhbiri.app;

import static org.junit.Assert.*;

import android.os.Build;

import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class Renameat2DurablePublisherCandidateTest {
    private static File newDirectory() throws IOException {
        File directory = new File(
            InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir(),
            "renameat2-candidate-" + UUID.randomUUID());
        if (!directory.mkdir()) throw new IOException("could not create test directory");
        return directory;
    }

    private static void removeTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        if (!file.delete()) throw new AssertionError("could not delete test path: " + file);
    }

    private static byte[] read(File file) throws IOException {
        return Files.readAllBytes(file.toPath());
    }

    @Test
    public void publishesDurablyAndRejectsCollisionWithoutReplacingTarget() throws Exception {
        File directory = newDirectory();
        String operationId = UUID.randomUUID().toString().replace("-", "");
        byte[] original = new byte[] { 1, 3, 5, 7, 9 };
        byte[] replacement = new byte[] { 2, 4, 6, 8, 10 };
        try {
            File target = Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                directory, operationId, original);
            assertArrayEquals(original, read(target));
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    directory, operationId, replacement);
                fail("collision must not replace an existing target");
            } catch (IOException expected) {
                assertTrue(expected.getMessage(), expected.getMessage().contains("errno=17"));
            }
            assertArrayEquals("existing target must remain unchanged", original, read(target));
            File[] remaining = directory.listFiles();
            assertNotNull(remaining);
            assertEquals(1, remaining.length);
            assertEquals(target, remaining[0]);
        } finally {
            removeTree(directory);
        }
    }

    @Test
    public void concurrentWritersHaveExactlyOneWinner() throws Exception {
        File directory = newDirectory();
        String operationId = UUID.randomUUID().toString().replace("-", "");
        byte[] first = new byte[4096];
        byte[] second = new byte[4096];
        java.util.Arrays.fill(first, (byte) 0x31);
        java.util.Arrays.fill(second, (byte) 0x72);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        AtomicInteger successes = new AtomicInteger();
        AtomicInteger collisions = new AtomicInteger();
        AtomicReference<Throwable> unexpected = new AtomicReference<>();
        Runnable a = () -> publishContender(directory, operationId, first, ready, start,
            successes, collisions, unexpected);
        Runnable b = () -> publishContender(directory, operationId, second, ready, start,
            successes, collisions, unexpected);
        Thread t1 = new Thread(a, "renameat2-writer-a");
        Thread t2 = new Thread(b, "renameat2-writer-b");
        try {
            t1.start();
            t2.start();
            assertTrue("both contenders ready", ready.await(10, TimeUnit.SECONDS));
            start.countDown();
            t1.join(15000);
            t2.join(15000);
            assertFalse("writer A must finish", t1.isAlive());
            assertFalse("writer B must finish", t2.isAlive());
            if (unexpected.get() != null) throw new AssertionError("unexpected contender error", unexpected.get());
            assertEquals(1, successes.get());
            assertEquals(1, collisions.get());
            File target = new File(directory,
                "daily-report-migration-" + operationId + ".mgbak");
            byte[] actual = read(target);
            assertTrue(java.util.Arrays.equals(first, actual) || java.util.Arrays.equals(second, actual));
            File[] remaining = directory.listFiles();
            assertNotNull(remaining);
            assertEquals("losing temporary file must be cleaned", 1, remaining.length);
        } finally {
            start.countDown();
            t1.join(1000);
            t2.join(1000);
            removeTree(directory);
        }
    }

    private static void publishContender(File directory, String operationId, byte[] bytes,
            CountDownLatch ready, CountDownLatch start, AtomicInteger successes,
            AtomicInteger collisions, AtomicReference<Throwable> unexpected) {
        ready.countDown();
        try {
            if (!start.await(10, TimeUnit.SECONDS)) throw new AssertionError("start barrier timeout");
            Renameat2DurablePublisherCandidate.writeExclusiveDurable(directory, operationId, bytes);
            successes.incrementAndGet();
        } catch (IOException error) {
            if (error.getMessage() != null && error.getMessage().contains("errno=17")) {
                collisions.incrementAndGet();
            } else {
                unexpected.compareAndSet(null, error);
            }
        } catch (Throwable error) {
            unexpected.compareAndSet(null, error);
        }
    }

    @Test
    public void api24Renameat2UnsupportedFailsClosedWithoutPublishing() throws Exception {
        org.junit.Assume.assumeTrue("API24-specific kernel compatibility assertion",
            Build.VERSION.SDK_INT == 24);
        File directory = newDirectory();
        String operationId = UUID.randomUUID().toString().replace("-", "");
        try {
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    directory, operationId, new byte[] { 4, 2, 4, 2 });
                fail("API24 unsupported renameat2 must not fall back to a weaker publication method");
            } catch (IOException expected) {
                assertTrue("expected ENOSYS errno=38: " + expected.getMessage(),
                    expected.getMessage().contains("errno=38"));
            }
            File[] remaining = directory.listFiles();
            assertNotNull(remaining);
            assertEquals("no target or temporary artifact may remain", 0, remaining.length);
        } finally {
            removeTree(directory);
        }
    }
}
