package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileInputStream;
import java.nio.file.Files;
import java.io.ByteArrayOutputStream;
import java.util.UUID;
import java.util.Arrays;
import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupFilesystemInstrumentedTest {
    private File directory;

    @Before
    public void setUp() {
        MukhbiriMigrationBackupPlugin.TestFaults.clear();
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        directory = new File(context.getCacheDir(), "migration-backup-test-" + UUID.randomUUID());
        assertTrue("test directory must be created", directory.mkdirs());
    }

    @After
    public void tearDown() throws Exception {
        try {
            if (directory != null && directory.exists()) {
                deleteTree(directory);
            }
        } finally {
            MukhbiriMigrationBackupPlugin.TestFaults.clear();
        }
    }

    private static void deleteTree(File entry) throws Exception {
        if (entry == null) return;
        java.nio.file.Path path = entry.toPath();
        // Do not follow symlinks during cleanup: their targets may be removed
        // earlier in directory iteration, leaving a dangling link behind.
        if (Files.isSymbolicLink(path)) {
            assertTrue("test-only cleanup must unlink " + entry.getAbsolutePath(),
                    Files.deleteIfExists(path));
            return;
        }
        if (!entry.exists()) return;
        File[] children = entry.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        assertTrue("test-only cleanup must remove " + entry.getAbsolutePath(),
                Files.deleteIfExists(path));
    }

    @Test
    public void syncDirectorySurfacesDirectoryFsyncFailure() throws Exception {
        int openedBefore = MukhbiriMigrationBackupPlugin.TestFaults.openedCount();
        int closedBefore = MukhbiriMigrationBackupPlugin.TestFaults.closedCount();
        MukhbiriMigrationBackupPlugin.TestFaults.failNext(
                MukhbiriMigrationBackupPlugin.TestFaults.Point.DIRECTORY_FSYNC);
        try {
            MukhbiriMigrationBackupPlugin.syncDirectory(directory);
            fail("directory fsync failure must be surfaced");
        } catch (java.io.IOException expected) {
            assertTrue(expected.getMessage().contains("DIRECTORY_FSYNC"));
        }
        assertEquals("directory descriptor must close after fsync failure",
                MukhbiriMigrationBackupPlugin.TestFaults.openedCount() - openedBefore,
                MukhbiriMigrationBackupPlugin.TestFaults.closedCount() - closedBefore);
    }

    @Test
    public void syncDirectorySurfacesDirectoryCloseFailure() throws Exception {
        int openedBefore = MukhbiriMigrationBackupPlugin.TestFaults.openedCount();
        int closedBefore = MukhbiriMigrationBackupPlugin.TestFaults.closedCount();
        MukhbiriMigrationBackupPlugin.TestFaults.failNextDirectoryClose();
        try {
            MukhbiriMigrationBackupPlugin.syncDirectory(directory);
            fail("directory close failure must be surfaced");
        } catch (java.io.IOException expected) {
            assertTrue(expected.getMessage().contains("DIRECTORY_CLOSE"));
        }
        assertEquals("directory descriptor must be closed even when close reports failure",
                MukhbiriMigrationBackupPlugin.TestFaults.openedCount() - openedBefore,
                MukhbiriMigrationBackupPlugin.TestFaults.closedCount() - closedBefore);
    }

    @Test
    public void syncDirectoryKeepsFsyncFailurePrimaryWhenCloseAlsoFails() throws Exception {
        int openedBefore = MukhbiriMigrationBackupPlugin.TestFaults.openedCount();
        int closedBefore = MukhbiriMigrationBackupPlugin.TestFaults.closedCount();
        MukhbiriMigrationBackupPlugin.TestFaults.failNext(
                MukhbiriMigrationBackupPlugin.TestFaults.Point.DIRECTORY_FSYNC);
        MukhbiriMigrationBackupPlugin.TestFaults.failNextDirectoryClose();
        try {
            MukhbiriMigrationBackupPlugin.syncDirectory(directory);
            fail("combined directory fsync and close failures must be surfaced");
        } catch (java.io.IOException expected) {
            assertTrue("fsync must remain the primary failure", expected.getMessage().contains("DIRECTORY_FSYNC"));
            assertEquals("close failure must be retained as suppressed", 1, expected.getSuppressed().length);
            assertTrue("suppressed error must identify directory close",
                    expected.getSuppressed()[0].getMessage().contains("DIRECTORY_CLOSE"));
        }
        assertEquals("directory descriptor must close after combined failures",
                MukhbiriMigrationBackupPlugin.TestFaults.openedCount() - openedBefore,
                MukhbiriMigrationBackupPlugin.TestFaults.closedCount() - closedBefore);
    }

    @Test
    public void descriptorRelativeReadRejectsSymlinksAndNonRegularFiles() throws Exception {
        byte[] expected = new byte[] { 0x11, 0x22, 0x33, 0x44 };
        File regular = new File(directory, "regular-backup.mgbak");
        Files.write(regular.toPath(), expected);

        File target = new File(directory, "symlink-target.bin");
        Files.write(target.toPath(), new byte[] { 0x55, 0x66 });
        File link = new File(directory, "linked-backup.mgbak");
        android.system.Os.symlink(target.getAbsolutePath(), link.getAbsolutePath());

        File childDirectory = new File(directory, "directory-entry");
        assertTrue(childDirectory.mkdir());

        try (NativeDirectoryOps.DirectoryHandle handle =
                NativeDirectoryOps.openTrustedDirectory(directory.getAbsolutePath())) {
            assertArrayEquals("descriptor-relative read must return the complete regular file",
                    expected, handle.readFile(regular.getName(), expected.length));
            assertReadRejected(handle, link.getName(), "symbolic links must be rejected by O_NOFOLLOW");
            assertReadRejected(handle, childDirectory.getName(), "directories must not be accepted as backup files");
            assertReadRejectedWithLimit(handle, regular.getName(),
                    "a file larger than the caller's bound must be rejected");
        }
        assertTrue("the symlink target must remain intact", target.isFile());
    }

    private static void assertReadRejected(NativeDirectoryOps.DirectoryHandle handle,
            String name, String message) throws Exception {
        try {
            handle.readFile(name, 1024);
            fail(message);
        } catch (java.io.IOException expected) {
            assertFalse("present but unsafe entries must not be classified as missing",
                    expected instanceof java.io.FileNotFoundException);
            // Expected: openat(O_NOFOLLOW) or fstat rejects this entry.
        }
    }

    private static void assertReadRejectedWithLimit(NativeDirectoryOps.DirectoryHandle handle,
            String name, String message) throws Exception {
        try {
            handle.readFile(name, 1);
            fail(message);
        } catch (java.io.IOException expected) {
            // Expected: descriptor-backed fstat/read enforces the supplied maximum.
        }
    }

    @Test
    public void descriptorRelativeReadClassifiesOnlyMissingEntryAsFileNotFound() throws Exception {
        try (NativeDirectoryOps.DirectoryHandle handle =
                NativeDirectoryOps.openTrustedDirectory(directory.getAbsolutePath())) {
            try {
                handle.readFile("absent-operation-backup.mgbak", 1024);
                fail("an absent backup entry must be reported as missing");
            } catch (java.io.FileNotFoundException expected) {
                assertEquals("backup file not found", expected.getMessage());
                assertTrue("original ENOENT must remain available as the cause",
                        expected.getCause() instanceof java.io.IOException);
                assertTrue(expected.getCause().getMessage().contains("openat read failed; errno=2"));
            }

            File target = new File(directory, "present-target.bin");
            Files.write(target.toPath(), new byte[] { 0x31 });
            File link = new File(directory, "present-symlink.mgbak");
            Os.symlink(target.getAbsolutePath(), link.getAbsolutePath());
            try {
                handle.readFile(link.getName(), 1024);
                fail("a symlink must be rejected, not classified as missing");
            } catch (java.io.FileNotFoundException wrongClassification) {
                fail("a symlink failure must never become BACKUP_NOT_FOUND");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("errno=40"));
            }
        }
    }

    @Test
    public void backupDirectoryRejectsUnsafeParentAndExistingChildTypes() throws Exception {
        File missingParent = new File(directory, "missing-parent");
        assertBackupDirectoryRejected(missingParent,
                "missing parent must not be created implicitly");

        File regularFileParent = new File(directory, "regular-file-parent");
        assertTrue(regularFileParent.createNewFile());
        assertBackupDirectoryRejected(regularFileParent,
                "regular file cannot be used as backup parent");

        File parentTarget = new File(directory, "parent-symlink-target");
        assertTrue(parentTarget.mkdir());
        File parentLink = new File(directory, "parent-symlink");
        android.system.Os.symlink(parentTarget.getAbsolutePath(), parentLink.getAbsolutePath());
        assertBackupDirectoryRejected(parentLink,
                "symbolic-link parent must be rejected");

        File childFileParent = new File(directory, "child-file-parent");
        assertTrue(childFileParent.mkdir());
        File childFile = new File(childFileParent, "mukhbiri-migration-backups");
        assertTrue(childFile.createNewFile());
        assertBackupDirectoryRejected(childFileParent,
                "regular file at reserved backup-directory name must be rejected");

        File childLinkParent = new File(directory, "child-link-parent");
        assertTrue(childLinkParent.mkdir());
        File childTarget = new File(directory, "child-symlink-target");
        assertTrue(childTarget.mkdir());
        File childLink = new File(childLinkParent, "mukhbiri-migration-backups");
        android.system.Os.symlink(childTarget.getAbsolutePath(), childLink.getAbsolutePath());
        assertBackupDirectoryRejected(childLinkParent,
                "symbolic link at reserved backup-directory name must be rejected");

        assertTrue("symlink targets must remain intact", parentTarget.isDirectory());
        assertTrue("child symlink target must remain intact", childTarget.isDirectory());
    }

    private static void assertBackupDirectoryRejected(File parent, String message) throws Exception {
        try {
            MukhbiriMigrationBackupPlugin.ensureBackupDirectory(parent);
            fail(message);
        } catch (IllegalStateException expected) {
            // The helper must fail closed for missing, non-directory, or symlink paths.
        }
    }

    @Test
    public void newlyCreatedBackupDirectorySyncsItsParentAndIsIdempotent() throws Exception {
        File parent = new File(directory, "backup-parent");
        assertTrue(parent.mkdir());

        File first = MukhbiriMigrationBackupPlugin.ensureBackupDirectory(parent);
        assertTrue(first.isDirectory());
        assertEquals(new File(parent, "mukhbiri-migration-backups").getCanonicalPath(),
                first.getCanonicalPath());

        File second = MukhbiriMigrationBackupPlugin.ensureBackupDirectory(parent);
        assertEquals(first.getCanonicalPath(), second.getCanonicalPath());
    }

    @Test
    public void parentDirectoryFsyncFailureIsRetriedForExistingBackupDirectory() throws Exception {
        File parent = new File(directory, "backup-parent-fsync-retry");
        assertTrue(parent.mkdir());

        MukhbiriMigrationBackupPlugin.TestFaults.failNext(
                MukhbiriMigrationBackupPlugin.TestFaults.Point.DIRECTORY_FSYNC);
        try {
            MukhbiriMigrationBackupPlugin.ensureBackupDirectory(parent);
            fail("first parent directory fsync failure must be surfaced");
        } catch (java.io.IOException expected) {
            // mkdir succeeded, but durability was not confirmed.
        }

        File backupDirectory = new File(parent, "mukhbiri-migration-backups");
        assertTrue("created directory remains available for a safe retry", backupDirectory.isDirectory());

        MukhbiriMigrationBackupPlugin.TestFaults.failNext(
                MukhbiriMigrationBackupPlugin.TestFaults.Point.DIRECTORY_FSYNC);
        try {
            MukhbiriMigrationBackupPlugin.ensureBackupDirectory(parent);
            fail("EEXIST retry must fsync the parent again rather than skip durability");
        } catch (java.io.IOException expected) {
            // The existing-directory path must perform the parent fsync too.
        }

        File recovered = MukhbiriMigrationBackupPlugin.ensureBackupDirectory(parent);
        assertEquals("retry after transient fsync failures must return the same directory",
                backupDirectory.getCanonicalPath(), recovered.getCanonicalPath());
    }

    @Test
    public void concurrentFullPublicationForSameOperationHasOneWinner() throws Exception {
        final String operationId = "fedcba9876543210fedcba9876543210";
        final byte[] firstBytes = validStoredBackup(operationId, (byte) 0x21);
        final byte[] secondBytes = validStoredBackup(operationId, (byte) 0x62);
        final CountDownLatch ready = new CountDownLatch(2);
        final CountDownLatch start = new CountDownLatch(1);
        final AtomicInteger successes = new AtomicInteger();
        final AtomicInteger collisions = new AtomicInteger();
        final AtomicReference<Throwable> unexpected = new AtomicReference<>();

        Runnable first = new Runnable() {
            @Override public void run() {
                ready.countDown();
                try {
                    if (!start.await(10, TimeUnit.SECONDS)) throw new AssertionError("start barrier timed out");
                    MukhbiriMigrationBackupPlugin.PublicationResult result =
                            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                                    directory, operationId, firstBytes);
                    try {
                        assertArrayEquals("first contender read-back must match its payload",
                                firstBytes, result.readBack);
                        successes.incrementAndGet();
                    } finally {
                        java.util.Arrays.fill(result.readBack, (byte) 0);
                    }
                } catch (NativeErrnoException error) {
                    if (error.errno() == OsConstants.EEXIST) collisions.incrementAndGet();
                    else unexpected.compareAndSet(null, error);
                } catch (Throwable error) {
                    unexpected.compareAndSet(null, error);
                }
            }
        };
        Runnable second = new Runnable() {
            @Override public void run() {
                ready.countDown();
                try {
                    if (!start.await(10, TimeUnit.SECONDS)) throw new AssertionError("start barrier timed out");
                    MukhbiriMigrationBackupPlugin.PublicationResult result =
                            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                                    directory, operationId, secondBytes);
                    try {
                        assertArrayEquals("second contender read-back must match its payload",
                                secondBytes, result.readBack);
                        successes.incrementAndGet();
                    } finally {
                        java.util.Arrays.fill(result.readBack, (byte) 0);
                    }
                } catch (NativeErrnoException error) {
                    if (error.errno() == OsConstants.EEXIST) collisions.incrementAndGet();
                    else unexpected.compareAndSet(null, error);
                } catch (Throwable error) {
                    unexpected.compareAndSet(null, error);
                }
            }
        };

        Thread one = new Thread(first, "full-publication-contender-1");
        Thread two = new Thread(second, "full-publication-contender-2");
        one.start();
        two.start();
        assertTrue("both writers must reach the start barrier", ready.await(10, TimeUnit.SECONDS));
        start.countDown();
        one.join(15000);
        two.join(15000);
        assertFalse("first writer must finish", one.isAlive());
        assertFalse("second writer must finish", two.isAlive());
        if (unexpected.get() != null) throw new AssertionError("unexpected publication race failure", unexpected.get());

        assertEquals("exactly one full publication must succeed", 1, successes.get());
        assertEquals("the losing full publication must receive EEXIST", 1, collisions.get());

        File target = new File(directory, "daily-report-migration-" + operationId + ".mgbak");
        byte[] actual = readAll(target);
        assertTrue("target must exactly match one contender",
                java.util.Arrays.equals(firstBytes, actual) || java.util.Arrays.equals(secondBytes, actual));
        File[] children = directory.listFiles();
        assertEquals("no temporary files should remain after a completed race", 1,
                children == null ? 0 : children.length);
    }

    @Test
    public void publishesBytesDurablyAndLeavesNoTemporaryFile() throws Exception {
        String operationId = "0123456789abcdef0123456789abcdef";
        byte[] expected = validStoredBackup(operationId, (byte) 0x2a);

        MukhbiriMigrationBackupPlugin.PublicationResult result =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        directory, operationId, expected);
        try {
            assertTrue(result.target.isFile());
            assertArrayEquals(expected, result.readBack);
            assertArrayEquals(expected, readAll(result.target));
            File[] children = directory.listFiles();
            assertEquals("only the published backup should remain", 1,
                    children == null ? 0 : children.length);
            assertEquals("daily-report-migration-" + operationId + ".mgbak",
                    result.target.getName());
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
        }
    }

    @Test
    public void durableReadBackSupportsBackupLargerThanOneMiB() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        byte[] expected = new byte[1024 * 1024 + 37];
        for (int i = 0; i < expected.length; i++) {
            expected[i] = (byte) ((i * 31 + 17) & 0xff);
        }

        MukhbiriMigrationBackupPlugin.PublicationResult result =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        directory, operationId, expected);
        try {
            assertTrue("large backup must be published",
                    result.target.isFile());
            assertEquals("read-back must retain the complete large payload length",
                    expected.length, result.readBack.length);
            assertArrayEquals("descriptor-relative read-back must match every byte",
                    expected, result.readBack);
            assertArrayEquals("published file must match the original payload",
                    expected, readAll(result.target));
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
            java.util.Arrays.fill(expected, (byte) 0);
        }
    }

    @Test
    public void existingOperationIdIsNeverReplaced() throws Exception {
        String operationId = "abcdef0123456789abcdef0123456789";
        byte[] original = validStoredBackup(operationId, (byte) 0x31);
        byte[] attemptedReplacement = validStoredBackup(operationId, (byte) 0x72);

        MukhbiriMigrationBackupPlugin.PublicationResult published =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        directory, operationId, original);
        try {
            try {
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        directory, operationId, attemptedReplacement);
                fail("duplicate operationId must not replace an existing backup");
            } catch (NativeErrnoException expectedCollision) {
                assertEquals("existing target must be rejected atomically",
                        OsConstants.EEXIST, expectedCollision.errno());
            }

            assertArrayEquals("the original backup must remain byte-for-byte unchanged",
                    original, published.readBack);
            assertArrayEquals("the published file must remain unchanged",
                    original, readAll(published.target));
            File[] children = directory.listFiles();
            assertEquals("failed duplicate publication must clean its temporary file", 1,
                    children == null ? 0 : children.length);
        } finally {
            java.util.Arrays.fill(published.readBack, (byte) 0);
        }
    }


    @Test
    public void utf8SizePreflightCountsEncodedBytesWithoutAcceptingMalformedSurrogates() {
        assertEquals(5, MukhbiriMigrationBackupPlugin.checkedUtf8Length("ASCII", 5));
        assertEquals(2, MukhbiriMigrationBackupPlugin.checkedUtf8Length("\u00e9", 2));
        assertEquals(3, MukhbiriMigrationBackupPlugin.checkedUtf8Length("\u20ac", 3));
        assertEquals(4, MukhbiriMigrationBackupPlugin.checkedUtf8Length("\ud83d\ude80", 4));
        try {
            MukhbiriMigrationBackupPlugin.checkedUtf8Length("A\u00e9", 2);
            fail("UTF-8 byte count above budget must be rejected");
        } catch (IllegalArgumentException expected) { }
        try {
            MukhbiriMigrationBackupPlugin.checkedUtf8Length("\ud800", 8);
            fail("unpaired high surrogate must be rejected");
        } catch (IllegalArgumentException expected) { }
        try {
            MukhbiriMigrationBackupPlugin.checkedUtf8Length("\udc00", 8);
            fail("unpaired low surrogate must be rejected");
        } catch (IllegalArgumentException expected) { }
        try {
            MukhbiriMigrationBackupPlugin.checkedUtf8Length("x", -1);
            fail("negative byte budget must be rejected");
        } catch (IllegalArgumentException expected) { }
    }

    @Test
    public void aesGcmRejectsModifiedCiphertextAndAuthenticationTag() throws Exception {
        String operationId = "1234567890abcdef1234567890abcdef";
        byte[] keyBytes = new byte[32];
        byte[] iv = new byte[12];
        byte[] plaintext = "authenticated migration backup payload".getBytes(
                java.nio.charset.StandardCharsets.UTF_8);
        for (int i = 0; i < keyBytes.length; i++) keyBytes[i] = (byte) (i * 13 + 7);
        for (int i = 0; i < iv.length; i++) iv[i] = (byte) (i * 5 + 3);
        javax.crypto.SecretKey key = new SecretKeySpec(keyBytes, "AES");
        byte[] ciphertext = null;
        byte[] stored = null;
        byte[] decoded = null;
        try {
            Cipher encrypt = Cipher.getInstance("AES/GCM/NoPadding");
            encrypt.init(Cipher.ENCRYPT_MODE, key, new GCMParameterSpec(128, iv));
            encrypt.updateAAD(MukhbiriMigrationBackupPlugin.aad(operationId));
            ciphertext = encrypt.doFinal(plaintext);

            byte[] magic = "MUKHBIRI-MIGRATION-BACKUP".getBytes(
                    java.nio.charset.StandardCharsets.US_ASCII);
            stored = new byte[magic.length + 1 + 16 + iv.length + ciphertext.length];
            int offset = 0;
            System.arraycopy(magic, 0, stored, offset, magic.length);
            offset += magic.length;
            stored[offset++] = 1;
            for (int i = 0; i < 16; i++) {
                stored[offset++] = (byte) Integer.parseInt(operationId.substring(i * 2, i * 2 + 2), 16);
            }
            System.arraycopy(iv, 0, stored, offset, iv.length);
            offset += iv.length;
            System.arraycopy(ciphertext, 0, stored, offset, ciphertext.length);

            String otherOperationId = "fedcba0987654321fedcba0987654321";
            try {
                MukhbiriMigrationBackupPlugin.decryptStored(stored, otherOperationId, key);
                fail("backup must reject a different operation ID");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("operation ID mismatch"));
            }

            decoded = MukhbiriMigrationBackupPlugin.decryptStored(stored, operationId, key);
            assertArrayEquals("valid authenticated ciphertext must decrypt exactly", plaintext, decoded);
            Arrays.fill(decoded, (byte) 0);
            decoded = null;

            int tagOffset = stored.length - 1;
            stored[tagOffset] ^= 0x01;
            try {
                MukhbiriMigrationBackupPlugin.decryptStored(stored, operationId, key);
                fail("modified GCM authentication tag must be rejected");
            } catch (AEADBadTagException expected) {
                // Authentication failure must not return plaintext.
            }
            stored[tagOffset] ^= 0x01;

            int ciphertextOffset = magic.length + 1 + 16 + iv.length;
            stored[ciphertextOffset] ^= 0x40;
            try {
                MukhbiriMigrationBackupPlugin.decryptStored(stored, operationId, key);
                fail("modified ciphertext must be rejected");
            } catch (AEADBadTagException expected) {
                // GCM integrity check rejects ciphertext alteration.
            }
        } finally {
            Arrays.fill(keyBytes, (byte) 0);
            Arrays.fill(iv, (byte) 0);
            Arrays.fill(plaintext, (byte) 0);
            if (ciphertext != null) Arrays.fill(ciphertext, (byte) 0);
            if (stored != null) Arrays.fill(stored, (byte) 0);
            if (decoded != null) Arrays.fill(decoded, (byte) 0);
        }
    }

    @Test
    public void descriptorRelativeReadRejectsDanglingSymlinkInsteadOfTreatingItAsMissing() throws Exception {
        String operationId = "abcdef0123456789abcdef0123456789";
        File dangling = new File(directory, "daily-report-migration-" + operationId + ".mgbak");
        File missingTarget = new File(directory, "missing-backup-target");
        Os.symlink(missingTarget.getAbsolutePath(), dangling.getAbsolutePath());
        try {
            assertFalse("dangling symlink must appear absent to File.exists()", dangling.exists());
            try (NativeDirectoryOps.DirectoryHandle handle =
                    NativeDirectoryOps.openTrustedDirectory(directory.getAbsolutePath())) {
                try {
                    handle.readFile(dangling.getName(), 1024);
                    fail("descriptor-relative O_NOFOLLOW read must reject a dangling symlink");
                } catch (java.io.IOException expected) {
                    // A dangling symlink is an unsafe existing directory entry, not a missing backup.
                }
            }
            assertTrue("the dangling symlink entry must remain present for diagnosis",
                    Files.isSymbolicLink(dangling.toPath()));
            assertFalse("the symlink target must remain absent", missingTarget.exists());
        } finally {
            assertTrue("dangling symlink cleanup must remove the link itself", dangling.delete());
        }
    }

    private static byte[] validStoredBackup(String operationId, byte seed) {
        byte[] magic = "MUKHBIRI-MIGRATION-BACKUP".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        byte[] encoded = new byte[magic.length + 1 + 16 + 12 + 16];
        int offset = 0;
        System.arraycopy(magic, 0, encoded, offset, magic.length);
        offset += magic.length;
        encoded[offset++] = 1; // Stored backup format version.
        for (int i = 0; i < 16; i++) {
            int high = Character.digit(operationId.charAt(i * 2), 16);
            int low = Character.digit(operationId.charAt(i * 2 + 1), 16);
            if (high < 0 || low < 0) throw new IllegalArgumentException("invalid operation ID fixture");
            encoded[offset++] = (byte) ((high << 4) | low);
        }
        for (int i = 0; i < 12; i++) encoded[offset++] = (byte) (seed + i);
        for (int i = 0; i < 16; i++) encoded[offset++] = (byte) (seed ^ (i * 7));
        return encoded;
    }

    private static byte[] readAll(File file) throws Exception {
        FileInputStream input = new FileInputStream(file);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        try {
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
        } finally {
            input.close();
        }
        return output.toByteArray();
    }
}
