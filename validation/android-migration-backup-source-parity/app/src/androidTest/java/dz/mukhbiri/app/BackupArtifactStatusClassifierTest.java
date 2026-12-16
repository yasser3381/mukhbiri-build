package dz.mukhbiri.app;

import static org.junit.Assert.*;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import android.system.Os;
import android.system.OsConstants;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.atomic.AtomicInteger;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

@RunWith(AndroidJUnit4.class)
public final class BackupArtifactStatusClassifierTest {
    private static final String OPERATION_ID = "0123456789abcdef0123456789abcdef";
    private static final String OTHER_OPERATION_ID = "fedcba9876543210fedcba9876543210";
    private static final byte[] MAGIC = "MUKHBIRI-MIGRATION-BACKUP".getBytes(StandardCharsets.US_ASCII);
    private static final SecretKeySpec TEST_KEY = new SecretKeySpec(new byte[32], "AES");

    private File newDirectory() {
        File dir = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
            "backup-status-classifier-" + UUID.randomUUID());
        assertTrue(dir.mkdir());
        return dir;
    }

    private File write(File dir, String name, byte[] bytes) throws Exception {
        File file = new File(dir, name);
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(bytes);
            output.getFD().sync();
        }
        return file;
    }

    private byte[] readBytes(File file) throws Exception {
        try (FileInputStream input = new FileInputStream(file); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            Arrays.fill(buffer, (byte) 0);
            return output.toByteArray();
        }
    }

    private void removeTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        file.delete();
    }

    // This fake verifier tests only the classifier contract, not cryptographic restorability.
    private BackupArtifactStatusClassifier.ArtifactVerifier acceptsNonEmptyFiles() {
        return file -> file.isFile() && file.length() >= 8;
    }

    private BackupArtifactStatusClassifier.ArtifactVerifier realVerifier() {
        return file -> BackupArtifactVerifier.isRestorable(file, TEST_KEY);
    }

    private BackupArtifactStatusClassifier.State classifyWithRealVerifier(File dir) {
        return BackupArtifactStatusClassifier.classify(dir, true, realVerifier());
    }

    private byte[] validEnvelopeBytes(String operationId) throws Exception {
        String sourceText = "{\"settings\":{},\"reference\":{}}";
        byte[] source = sourceText.getBytes(StandardCharsets.UTF_8);
        String sourceSha = hex(MessageDigest.getInstance("SHA-256").digest(source));
        String createdAt = "2026-12-15T20:00:00.000Z";

        JSONObject unsigned = new JSONObject();
        unsigned.put("app", "mukhbiri");
        unsigned.put("format", "mukhbiri-daily-report-migration-backup");
        unsigned.put("version", 1);
        unsigned.put("operationId", operationId);
        unsigned.put("createdAt", createdAt);
        unsigned.put("sourceEncoding", "utf-8");
        unsigned.put("sourceBytes", source.length);
        unsigned.put("sourceSha256", sourceSha);
        unsigned.put("sourceText", sourceText);
        String envelopeSha = hex(MessageDigest.getInstance("SHA-256")
            .digest(unsigned.toString().getBytes(StandardCharsets.UTF_8)));

        JSONObject envelope = new JSONObject();
        envelope.put("app", "mukhbiri");
        envelope.put("format", "mukhbiri-daily-report-migration-backup");
        envelope.put("version", 1);
        envelope.put("operationId", operationId);
        envelope.put("createdAt", createdAt);
        envelope.put("sourceEncoding", "utf-8");
        envelope.put("sourceBytes", source.length);
        envelope.put("sourceSha256", sourceSha);
        envelope.put("sourceText", sourceText);
        envelope.put("envelopeSha256", envelopeSha);
        Arrays.fill(source, (byte) 0);
        return envelope.toString().getBytes(StandardCharsets.UTF_8);
    }

    private byte[] encrypt(String operationId, byte[] plain) throws Exception {
        byte[] iv = new byte[12];
        Arrays.fill(iv, (byte) 0x2a);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, TEST_KEY, new GCMParameterSpec(128, iv));
        cipher.updateAAD(("dz.mukhbiri.app|migration-backup|v1|" + operationId)
            .getBytes(StandardCharsets.UTF_8));
        byte[] ciphertext = cipher.doFinal(plain);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        output.write(MAGIC);
        output.write(1);
        output.write(hexToBytes(operationId));
        output.write(iv);
        output.write(ciphertext);
        Arrays.fill(ciphertext, (byte) 0);
        Arrays.fill(iv, (byte) 0);
        return output.toByteArray();
    }

    private File writeRealArtifact(File dir, String fileOperationId, String storedOperationId,
                                   byte[] plain) throws Exception {
        byte[] stored = encrypt(storedOperationId, plain);
        try {
            return write(dir, "daily-report-migration-" + fileOperationId + ".mgbak", stored);
        } finally {
            Arrays.fill(stored, (byte) 0);
        }
    }

    private static byte[] hexToBytes(String value) {
        byte[] result = new byte[value.length() / 2];
        for (int i = 0; i < result.length; i++) {
            result[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        }
        return result;
    }

    private static String hex(byte[] value) {
        StringBuilder result = new StringBuilder(value.length * 2);
        for (byte item : value) result.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return result.toString();
    }

    @Test
    public void emptyDirectoryIsEmpty() {
        File dir = newDirectory();
        try {
            assertEquals(BackupArtifactStatusClassifier.State.EMPTY,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void verifierAcceptedArtifactCanBeReportedPresent() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-" + OPERATION_ID + ".mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            assertEquals(BackupArtifactStatusClassifier.State.BACKUPS_PRESENT,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void truncatedArtifactRequiresRecovery() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-" + OPERATION_ID + ".mgbak",
                new byte[] {1,2,3});
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void orphanTemporaryFileRequiresRecoveryEvenBesideValidBackup() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-" + OPERATION_ID + ".mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            write(dir, ".daily-report-migration-" + OPERATION_ID + ".tmp",
                new byte[] {1,2,3,4});
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void verifierFailureRequiresRecovery() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-" + OPERATION_ID + ".mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            BackupArtifactStatusClassifier.ArtifactVerifier verifier = file -> {
                throw new java.io.IOException("simulated authentication failure");
            };
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, verifier));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void symbolicLinkArtifactRequiresRecovery() throws Exception {
        File dir = newDirectory();
        File outside = new File(dir.getParentFile(), "outside-" + UUID.randomUUID());
        try {
            write(outside.getParentFile(), outside.getName(), new byte[] {1,2,3,4,5,6,7,8});
            File link = new File(dir, "daily-report-migration-" + OPERATION_ID + ".mgbak");
            Os.symlink(outside.getAbsolutePath(), link.getAbsolutePath());
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
            outside.delete();
        }
    }

    @Test
    public void truncatedAuthenticatedArtifactRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] plain = validEnvelopeBytes(OPERATION_ID);
        try {
            byte[] stored = encrypt(OPERATION_ID, plain);
            write(dir, "daily-report-migration-" + OPERATION_ID + ".mgbak",
                Arrays.copyOf(stored, stored.length - 1));
            Arrays.fill(stored, (byte) 0);
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                classifyWithRealVerifier(dir));
        } finally {
            Arrays.fill(plain, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void malformedUtf8PlaintextRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] malformed = new byte[] {(byte) 0xc3, (byte) 0x28};
        try {
            writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, malformed);
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                classifyWithRealVerifier(dir));
        } finally {
            Arrays.fill(malformed, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void duplicateEnvelopeKeyRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] valid = validEnvelopeBytes(OPERATION_ID);
        try {
            String json = new String(valid, StandardCharsets.UTF_8);
            String duplicate = json.replaceFirst("\\\"version\\\":1,", "\\\"version\\\":1,\\\"version\\\":1,");
            assertNotEquals(json, duplicate);
            byte[] plain = duplicate.getBytes(StandardCharsets.UTF_8);
            try {
                writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
                assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                    classifyWithRealVerifier(dir));
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
        } finally {
            Arrays.fill(valid, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void extraEnvelopeFieldRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] valid = validEnvelopeBytes(OPERATION_ID);
        try {
            String json = new String(valid, StandardCharsets.UTF_8);
            String extra = json.substring(0, json.length() - 1) + ",\"unexpected\":true}";
            byte[] plain = extra.getBytes(StandardCharsets.UTF_8);
            try {
                writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
                assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                    classifyWithRealVerifier(dir));
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
        } finally {
            Arrays.fill(valid, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void decimalVersionRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] valid = validEnvelopeBytes(OPERATION_ID);
        try {
            String json = new String(valid, StandardCharsets.UTF_8).replaceFirst("\\\"version\\\":1,", "\\\"version\\\":1.0,");
            byte[] plain = json.getBytes(StandardCharsets.UTF_8);
            try {
                writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
                assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                    classifyWithRealVerifier(dir));
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
        } finally {
            Arrays.fill(valid, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void stringSourceBytesRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] valid = validEnvelopeBytes(OPERATION_ID);
        try {
            String json = new String(valid, StandardCharsets.UTF_8);
            String wrongType = json.replaceFirst("\\\"sourceBytes\\\":([0-9]+)", "\\\"sourceBytes\\\":\\\"$1\\\"");
            byte[] plain = wrongType.getBytes(StandardCharsets.UTF_8);
            try {
                writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
                assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                    classifyWithRealVerifier(dir));
            } finally {
                Arrays.fill(plain, (byte) 0);
            }
        } finally {
            Arrays.fill(valid, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void filenameOperationIdMismatchRequiresRecovery() throws Exception {
        File dir = newDirectory();
        byte[] plain = validEnvelopeBytes(OTHER_OPERATION_ID);
        try {
            writeRealArtifact(dir, OPERATION_ID, OTHER_OPERATION_ID, plain);
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                classifyWithRealVerifier(dir));
        } finally {
            Arrays.fill(plain, (byte) 0);
            removeTree(dir);
        }
    }
    @Test
    public void integratedStatusAdapterReportsAuthenticatedBackupPresent() throws Exception {
        File dir = newDirectory();
        byte[] plain = validEnvelopeBytes(OPERATION_ID);
        try {
            writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
            assertEquals(BackupArtifactStatusClassifier.State.BACKUPS_PRESENT,
                BackupArtifactStatusIntegration.classify(dir, true, TEST_KEY));
        } finally {
            Arrays.fill(plain, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void integratedStatusAdapterRejectsModifiedCiphertext() throws Exception {
        File dir = newDirectory();
        byte[] plain = validEnvelopeBytes(OPERATION_ID);
        try {
            File artifact = writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
            byte[] stored = readBytes(artifact);
            stored[stored.length - 1] ^= 0x01;
            write(dir, artifact.getName(), stored);
            Arrays.fill(stored, (byte) 0);
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusIntegration.classify(dir, true, TEST_KEY));
        } finally {
            Arrays.fill(plain, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void integratedStatusAdapterRequiresRecoveryWhenKeyIsUnavailable() throws Exception {
        File dir = newDirectory();
        byte[] plain = validEnvelopeBytes(OPERATION_ID);
        try {
            writeRealArtifact(dir, OPERATION_ID, OPERATION_ID, plain);
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusIntegration.classify(dir, false, null));
        } finally {
            Arrays.fill(plain, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void api24BundleClassifierRejectsIncompleteAndCorruptBundlesAndAcceptsVerifiedPayload() throws Exception {
        File dir = newDirectory();
        int rootFd = -1;
        int bundleFd = -1;
        byte[] plain = validEnvelopeBytes(OPERATION_ID);
        byte[] payload = null;
        byte[] marker = null;
        String bundleName = "daily-report-migration-" + OPERATION_ID + ".bundle";
        try {
            payload = encrypt(OPERATION_ID, plain);
            rootFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue("open backup root", rootFd >= 0);

            assertEquals(0, NativeRenameNoReplace.mkdirAt(rootFd, bundleName, 0700));
            bundleFd = NativeRenameNoReplace.openDirectoryAt(rootFd, bundleName);
            assertTrue("open incomplete bundle", bundleFd >= 0);
            int[] payloadWrite = NativeRenameNoReplace.createAndSyncTracked(bundleFd, "payload.bin", payload);
            assertEquals(0, payloadWrite[0]);
            assertEquals(0, payloadWrite[1]);
            assertEquals(0, NativeRenameNoReplace.syncDirectory(bundleFd));
            assertEquals(0, NativeRenameNoReplace.closeDirectory(bundleFd));
            bundleFd = -1;
            assertEquals("bundle without COMPLETE must require recovery",
                BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusIntegration.classify(dir, true, TEST_KEY));

            bundleFd = NativeRenameNoReplace.openDirectoryAt(rootFd, bundleName);
            assertTrue(bundleFd >= 0);
            marker = ExclusiveDirectoryBundleProtocolCandidate.createMarker(OPERATION_ID, payload);
            int[] markerWrite = NativeRenameNoReplace.createAndSyncTracked(bundleFd, "COMPLETE", marker);
            assertEquals(0, markerWrite[0]);
            assertEquals(0, markerWrite[1]);
            assertEquals(0, NativeRenameNoReplace.syncDirectory(bundleFd));
            assertEquals(0, NativeRenameNoReplace.syncDirectory(rootFd));
            assertEquals(0, NativeRenameNoReplace.closeDirectory(bundleFd));
            bundleFd = -1;

            assertEquals("complete authenticated bundle must be restorable",
                BackupArtifactStatusClassifier.State.BACKUPS_PRESENT,
                BackupArtifactStatusIntegration.classify(dir, true, TEST_KEY));

            File payloadFile = new File(new File(dir, bundleName), "payload.bin");
            byte[] changed = payload.clone();
            changed[changed.length - 1] ^= 0x01;
            write(payloadFile.getParentFile(), "payload.bin", changed);
            Arrays.fill(changed, (byte) 0);
            assertEquals("payload changed after COMPLETE must require recovery",
                BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusIntegration.classify(dir, true, TEST_KEY));
        } finally {
            if (bundleFd >= 0) NativeRenameNoReplace.closeDirectory(bundleFd);
            if (rootFd >= 0) NativeRenameNoReplace.closeDirectory(rootFd);
            if (plain != null) Arrays.fill(plain, (byte) 0);
            if (payload != null) Arrays.fill(payload, (byte) 0);
            if (marker != null) Arrays.fill(marker, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void pinnedDirectoryDescriptorIgnoresReplacementAtOriginalPath() throws Exception {
        File original = newDirectory();
        File moved = new File(original.getParentFile(), original.getName() + "-moved");
        int directoryFd = -1;
        byte[] plain = validEnvelopeBytes(OPERATION_ID);
        try {
            writeRealArtifact(original, OPERATION_ID, OPERATION_ID, plain);
            directoryFd = NativeRenameNoReplace.openDirectory(original);
            assertTrue("directory open failed", directoryFd >= 0);
            assertTrue("could not move opened directory", original.renameTo(moved));
            assertTrue("could not create replacement directory", original.mkdir());
            write(original, "replacement.tmp", new byte[] {1, 2, 3});

            assertEquals(BackupArtifactStatusClassifier.State.BACKUPS_PRESENT,
                BackupArtifactStatusClassifier.classifyPinnedDirectoryFd(directoryFd, true, TEST_KEY));
            assertEquals(BackupArtifactStatusClassifier.State.BACKUPS_PRESENT,
                BackupArtifactStatusClassifier.classifyPinnedDirectoryFd(directoryFd, true, TEST_KEY));
        } finally {
            Arrays.fill(plain, (byte) 0);
            if (directoryFd >= 0) assertEquals(0, NativeRenameNoReplace.closeDirectory(directoryFd));
            removeTree(original);
            removeTree(moved);
        }
    }


    @Test
    public void exclusiveLockSerializesIndependentDirectoryOpens() throws Exception {
        File dir = newDirectory();
        int firstDirectoryFd = -1;
        int firstLockFd = -1;
        java.util.concurrent.ExecutorService executor = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            firstDirectoryFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(firstDirectoryFd >= 0);
            firstLockFd = NativeRenameNoReplace.acquireExclusiveLock(firstDirectoryFd, ".migration-backup.lock");
            assertTrue(firstLockFd >= 0);

            final java.util.concurrent.CountDownLatch attempting = new java.util.concurrent.CountDownLatch(1);
            final java.util.concurrent.atomic.AtomicBoolean acquired = new java.util.concurrent.atomic.AtomicBoolean(false);
            final File lockDirectory = dir;
            java.util.concurrent.Future<Boolean> contender = executor.submit(() -> {
                int contenderDirectoryFd = NativeRenameNoReplace.openDirectory(lockDirectory);
                int contenderLockFd = -1;
                try {
                    attempting.countDown();
                    contenderLockFd = NativeRenameNoReplace.acquireExclusiveLock(
                        contenderDirectoryFd, ".migration-backup.lock");
                    acquired.set(true);
                    return true;
                } finally {
                    if (contenderLockFd >= 0) NativeRenameNoReplace.releaseExclusiveLock(contenderLockFd);
                    NativeRenameNoReplace.closeDirectory(contenderDirectoryFd);
                }
            });

            assertTrue(attempting.await(5, java.util.concurrent.TimeUnit.SECONDS));
            Thread.sleep(250);
            assertFalse("second independent open bypassed exclusive flock", acquired.get());

            assertEquals(0, NativeRenameNoReplace.releaseExclusiveLock(firstLockFd));
            firstLockFd = -1;
            assertTrue("contender did not acquire after release",
                contender.get(5, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(acquired.get());
        } finally {
            if (firstLockFd >= 0) NativeRenameNoReplace.releaseExclusiveLock(firstLockFd);
            if (firstDirectoryFd >= 0) NativeRenameNoReplace.closeDirectory(firstDirectoryFd);
            executor.shutdownNow();
            removeTree(dir);
        }
    }

    @Test
    public void lockCandidateKeepsPersistentLockFileAcrossCloseAndReacquire() throws Exception {
        File dir = newDirectory();
        File lockFile = new File(dir, MigrationBackupLockCandidate.LOCK_FILE_NAME);
        try {
            MigrationBackupLockCandidate first = MigrationBackupLockCandidate.acquire(dir);
            try {
                first.assertCurrent();
                assertTrue(lockFile.isFile());
            } finally {
                first.close();
            }
            assertTrue("closing a lock must never unlink its inode", lockFile.isFile());

            MigrationBackupLockCandidate second = MigrationBackupLockCandidate.acquire(dir);
            try {
                second.assertCurrent();
                assertTrue(lockFile.isFile());
            } finally {
                second.close();
            }
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void lockCandidateDetectsReplacementAndDemonstratesSplitLockRisk() throws Exception {
        File dir = newDirectory();
        MigrationBackupLockCandidate first = null;
        MigrationBackupLockCandidate replacement = null;
        try {
            first = MigrationBackupLockCandidate.acquire(dir);
            first.assertCurrent();

            int unlinkError = NativeRenameNoReplace.unlinkAt(
                first.directoryFd(), MigrationBackupLockCandidate.LOCK_FILE_NAME);
            assertEquals(0, unlinkError);

            // A new inode can be locked while the old inode is still flock-locked.
            replacement = MigrationBackupLockCandidate.acquire(dir);
            replacement.assertCurrent();

            try {
                first.assertCurrent();
                fail("old lock handle must detect that its directory entry was replaced");
            } catch (MigrationBackupLockCandidate.LockLostException expected) {
                // Detection works, but fencing is still required before any protected commit.
            }
        } finally {
            if (replacement != null) replacement.close();
            if (first != null) first.close();
            removeTree(dir);
        }
    }

    @Test
    public void directoryInodeFlockSerializesIndependentOpens() throws Exception {
        File dir = newDirectory();
        int firstDirectoryFd = -1;
        java.util.concurrent.ExecutorService executor = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            firstDirectoryFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(firstDirectoryFd >= 0);
            assertEquals(0, NativeRenameNoReplace.acquireDirectoryFlock(firstDirectoryFd));

            final java.util.concurrent.CountDownLatch attempting = new java.util.concurrent.CountDownLatch(1);
            final java.util.concurrent.atomic.AtomicBoolean acquired = new java.util.concurrent.atomic.AtomicBoolean(false);
            final File lockDirectory = dir;
            java.util.concurrent.Future<Boolean> contender = executor.submit(() -> {
                int contenderDirectoryFd = NativeRenameNoReplace.openDirectory(lockDirectory);
                try {
                    assertTrue(contenderDirectoryFd >= 0);
                    attempting.countDown();
                    int error = NativeRenameNoReplace.acquireDirectoryFlock(contenderDirectoryFd);
                    if (error != 0) throw new java.io.IOException("directory flock failed errno=" + error);
                    acquired.set(true);
                    return true;
                } finally {
                    if (acquired.get()) NativeRenameNoReplace.releaseDirectoryFlock(contenderDirectoryFd);
                    NativeRenameNoReplace.closeDirectory(contenderDirectoryFd);
                }
            });

            assertTrue(attempting.await(5, java.util.concurrent.TimeUnit.SECONDS));
            Thread.sleep(250);
            assertFalse("second open bypassed flock on pinned directory inode", acquired.get());

            assertEquals(0, NativeRenameNoReplace.releaseDirectoryFlock(firstDirectoryFd));
            assertTrue("contender did not acquire directory inode lock after release",
                contender.get(5, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(acquired.get());
        } finally {
            if (firstDirectoryFd >= 0) {
                NativeRenameNoReplace.releaseDirectoryFlock(firstDirectoryFd);
                NativeRenameNoReplace.closeDirectory(firstDirectoryFd);
            }
            executor.shutdownNow();
            removeTree(dir);
        }
    }


    @Test
    public void directoryFlockCandidateCloseIsIdempotentAndInvalidatesHandle() throws Exception {
        File dir = newDirectory();
        try {
            DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir);
            int pinnedFd = lock.directoryFd();
            assertTrue(pinnedFd >= 0);
            lock.assertOpen();
            lock.close();
            lock.close();
            try {
                lock.directoryFd();
                fail("closed directory flock must not expose its descriptor");
            } catch (IllegalStateException expected) {
                // Closed handles cannot be reused.
            }

            DirectoryFlockLockCandidate next = DirectoryFlockLockCandidate.acquire(dir);
            try {
                assertTrue(next.directoryFd() >= 0);
            } finally {
                next.close();
            }
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void directoryFlockCandidateSerializesAndReleasesOnClose() throws Exception {
        File dir = newDirectory();
        DirectoryFlockLockCandidate first = null;
        java.util.concurrent.ExecutorService executor = java.util.concurrent.Executors.newSingleThreadExecutor();
        try {
            first = DirectoryFlockLockCandidate.acquire(dir);
            java.util.concurrent.CountDownLatch attempting = new java.util.concurrent.CountDownLatch(1);
            java.util.concurrent.atomic.AtomicBoolean acquired = new java.util.concurrent.atomic.AtomicBoolean(false);
            final File sharedDirectory = dir;
            java.util.concurrent.Future<Boolean> contender = executor.submit(() -> {
                attempting.countDown();
                DirectoryFlockLockCandidate second = DirectoryFlockLockCandidate.acquire(sharedDirectory);
                try {
                    acquired.set(true);
                    return second.directoryFd() >= 0;
                } finally {
                    second.close();
                }
            });
            assertTrue(attempting.await(5, java.util.concurrent.TimeUnit.SECONDS));
            Thread.sleep(250);
            assertFalse("second candidate bypassed the held directory flock", acquired.get());
            first.close();
            first = null;
            assertTrue("contender did not acquire after close released flock",
                contender.get(5, java.util.concurrent.TimeUnit.SECONDS));
            assertTrue(acquired.get());
        } finally {
            if (first != null) first.close();
            executor.shutdownNow();
            removeTree(dir);
        }
    }


    private static final class InMemoryGenerationLedger
            implements MigrationGenerationGateCandidate.GenerationLedger {
        private long generation, issuedFence, committedFence;
        @Override public synchronized MigrationGenerationGateCandidate.Snapshot readSnapshot() {
            return new MigrationGenerationGateCandidate.Snapshot(generation, issuedFence, committedFence);
        }
        @Override public synchronized long reserveFence() { return ++issuedFence; }
        @Override public synchronized MigrationGenerationGateCandidate.CommitStatus commitIfCurrent(
                long expectedGeneration, long fence, String operationId, String sourceDigest) {
            if (generation != expectedGeneration) return MigrationGenerationGateCandidate.CommitStatus.STALE_GENERATION;
            if (fence <= committedFence || fence > issuedFence) return MigrationGenerationGateCandidate.CommitStatus.STALE_FENCE;
            committedFence = fence;
            generation++;
            return MigrationGenerationGateCandidate.CommitStatus.COMMITTED;
        }
        synchronized void advanceGenerationForTest() { generation++; }
    }

    @Test
    public void generationGateRejectsPreviewAfterSourceGenerationChanges() throws Exception {
        File dir = newDirectory();
        InMemoryGenerationLedger ledger = new InMemoryGenerationLedger();
        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
            MigrationGenerationGateCandidate.Preview preview =
                MigrationGenerationGateCandidate.createPreview(lock, ledger, OPERATION_ID, "a".repeat(64));
            ledger.advanceGenerationForTest();
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.STALE_GENERATION,
                MigrationGenerationGateCandidate.commit(lock, ledger, preview, true));
        } finally { removeTree(dir); }
    }

    @Test
    public void generationGateRequiresExplicitConfirmationAndIncreasingFences() throws Exception {
        File dir = newDirectory();
        InMemoryGenerationLedger ledger = new InMemoryGenerationLedger();
        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
            MigrationGenerationGateCandidate.Preview first =
                MigrationGenerationGateCandidate.createPreview(lock, ledger, OPERATION_ID, "b".repeat(64));
            MigrationGenerationGateCandidate.Preview second =
                MigrationGenerationGateCandidate.createPreview(lock, ledger, OTHER_OPERATION_ID, "c".repeat(64));
            assertTrue(second.fence > first.fence);
            try {
                MigrationGenerationGateCandidate.commit(lock, ledger, second, false);
                fail("commit without explicit confirmation must be rejected");
            } catch (SecurityException expected) { }
            assertEquals(0L, ledger.readSnapshot().generation);
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.COMMITTED,
                MigrationGenerationGateCandidate.commit(lock, ledger, second, true));
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.STALE_GENERATION,
                MigrationGenerationGateCandidate.commit(lock, ledger, first, true));
        } finally { removeTree(dir); }
    }


    @Test
    public void lockedPublisherAndLedgerSharePinnedDirectoryAfterPathReplacement() throws Exception {
        File dir = newDirectory();
        File moved = new File(dir.getParentFile(), dir.getName() + ".pinned");
        File replacement = dir;
        byte[] payload = "locked-backup-payload".getBytes(StandardCharsets.UTF_8);
        DirectoryFlockLockCandidate lock = null;
        try {
            assertFalse("pinned destination must not pre-exist", moved.exists());
            lock = DirectoryFlockLockCandidate.acquire(dir);
            DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
            long fence = ledger.reserveFence();
            assertEquals(1L, fence);

            assertTrue("rename of locked directory for path-replacement probe failed", dir.renameTo(moved));
            assertTrue("replacement directory creation failed", replacement.mkdir());

            try {
                lock.assertCurrent();
                fail("replaced child pathname must invalidate the pinned directory transaction");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("no longer identifies"));
            }
            try {
                ExclusiveCreatePublisherCandidate.publishUnderLock(lock, OPERATION_ID, payload);
                fail("publisher must refuse a replaced live directory path");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("no longer identifies"));
            }
            String targetName = ExclusiveCreatePublisherCandidate.targetName(OPERATION_ID);
            assertFalse("no backup may be published after live path identity is lost",
                new File(moved, targetName).exists());
            assertFalse("replacement path must remain untouched", new File(replacement, targetName).exists());

            String digest = hex(java.security.MessageDigest.getInstance("SHA-256").digest(payload));
            try {
                ledger.commitIfCurrent(0L, fence, OPERATION_ID, digest);
                fail("ledger commit must reject a replaced live directory path");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("no longer identifies"));
            }
            assertTrue("pinned directory should remain available for recovery", moved.isDirectory());
            assertEquals(0, replacement.list().length);
        } finally {
            if (lock != null) lock.close();
            removeTree(moved);
            removeTree(replacement);
        }
    }

    @Test
    public void parentDirectoryFlockSerializesIndependentChildLockOpens() throws Exception {
        File dir = newDirectory();
        DirectoryFlockLockCandidate first = DirectoryFlockLockCandidate.acquire(dir);
        CountDownLatch attempting = new CountDownLatch(1);
        CountDownLatch acquired = new CountDownLatch(1);
        AtomicReference<Throwable> threadFailure = new AtomicReference<>();
        Thread contender = new Thread(() -> {
            attempting.countDown();
            try (DirectoryFlockLockCandidate second = DirectoryFlockLockCandidate.acquire(dir)) {
                acquired.countDown();
            } catch (Throwable error) {
                threadFailure.set(error);
            }
        }, "backup-parent-flock-contender");
        try {
            contender.start();
            assertTrue("contender did not start", attempting.await(5, TimeUnit.SECONDS));
            assertFalse("second independent open must wait on the same parent inode",
                acquired.await(250, TimeUnit.MILLISECONDS));
            first.close();
            assertTrue("contender did not acquire after first lock release",
                acquired.await(5, TimeUnit.SECONDS));
            contender.join(5000);
            assertFalse("contender thread must terminate", contender.isAlive());
            if (threadFailure.get() != null) throw new AssertionError("contender lock acquisition failed", threadFailure.get());
        } finally {
            first.close();
            contender.join(5000);
            removeTree(dir);
        }
    }

    @Test
    public void parentPathReplacementInvalidatesPinnedDirectoryLock() throws Exception {
        File trustedParent = newDirectory();
        File backupDirectory = new File(trustedParent, "backup");
        assertTrue(backupDirectory.mkdir());
        File movedParent = new File(trustedParent.getParentFile(), trustedParent.getName() + "-moved");
        File replacementParent = new File(trustedParent.getParentFile(), trustedParent.getName());
        DirectoryFlockLockCandidate lock = null;
        try {
            lock = DirectoryFlockLockCandidate.acquire(backupDirectory);
            assertTrue("rename original trusted parent", trustedParent.renameTo(movedParent));
            assertTrue("create replacement trusted parent", replacementParent.mkdir());
            File replacementBackup = new File(replacementParent, "backup");
            assertTrue(replacementBackup.mkdir());
            try {
                lock.assertCurrent();
                fail("replaced trusted parent path must invalidate the pinned lock");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("no longer identifies"));
            }
            try {
                ExclusiveCreatePublisherCandidate.publishUnderLock(lock, OPERATION_ID,
                    "must-not-publish".getBytes(StandardCharsets.UTF_8));
                fail("publisher must reject a replaced trusted parent path");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("no longer identifies"));
            }
            assertEquals("no artifact may be published in the pinned old directory",
                0, NativeRenameNoReplace.listDirectory(lock.directoryFd()).length);
            assertEquals("no artifact may be published in the replacement directory",
                0, replacementBackup.list().length);
        } finally {
            if (lock != null) lock.close();
            removeTree(movedParent);
            removeTree(replacementParent);
        }
    }

    @Test
    public void durableLedgerPersistsMonotonicFenceAcrossReopen() throws Exception {
        File dir = newDirectory();
        try {
            try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
                DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
                assertEquals(1L, ledger.reserveFence());
                assertEquals(1L, ledger.readSnapshot().lastIssuedFence);
            }
            try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
                DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
                assertEquals(2L, ledger.reserveFence());
                assertEquals(2L, ledger.readSnapshot().lastIssuedFence);
            }
        } finally { removeTree(dir); }
    }

    @Test
    public void durableLedgerCommitIsIdempotentAndBindsOperationDigest() throws Exception {
        File dir = newDirectory();
        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
            DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
            long fence = ledger.reserveFence();
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.COMMITTED,
                ledger.commitIfCurrent(0, fence, OPERATION_ID, "d".repeat(64)));
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.ALREADY_COMMITTED,
                ledger.commitIfCurrent(0, fence, OPERATION_ID, "d".repeat(64)));
            try {
                ledger.commitIfCurrent(1, fence, OPERATION_ID, "e".repeat(64));
                fail("operation replay with a different source digest must fail closed");
            } catch (SecurityException expected) { }
            assertEquals(1L, ledger.readSnapshot().generation);
            assertEquals(fence, ledger.readSnapshot().lastCommittedFence);
        } finally { removeTree(dir); }
    }

    @Test
    public void durableLedgerRejectsMalformedPersistedFenceRecord() throws Exception {
        File dir = newDirectory();
        int fd = -1;
        try {
            fd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(fd >= 0);
            byte[] corrupt = "not-a-valid-ledger-record\n".getBytes(StandardCharsets.US_ASCII);
            int[] result = NativeRenameNoReplace.createAndSyncTracked(
                fd, ".mgb-fence-00000000000000000001.rec", corrupt);
            assertNull(NativeRenameNoReplacePublisher.createFailureFromResult(result));
            assertEquals(0, NativeRenameNoReplace.syncDirectory(fd));
            Arrays.fill(corrupt, (byte) 0);
            assertEquals(0, NativeRenameNoReplace.closeDirectory(fd));
            fd = -1;

            try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
                new DurableGenerationLedgerCandidate(lock).readSnapshot();
                fail("malformed durable fence record must be rejected");
            } catch (java.io.IOException expected) { }
        } finally {
            if (fd >= 0) NativeRenameNoReplace.closeDirectory(fd);
            removeTree(dir);
        }
    }

    @Test
    public void durableLedgerRejectsFenceRecordMissingCanonicalSuffix() throws Exception {
        File dir = newDirectory();
        int fd = -1;
        try {
            fd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(fd >= 0);
            assertEquals(0, NativeRenameNoReplace.mkdirAt(fd,
                ".mgb-fence-00000000000000000001", 0700));
            assertEquals(0, NativeRenameNoReplace.syncDirectory(fd));
            assertEquals(0, NativeRenameNoReplace.closeDirectory(fd));
            fd = -1;
            try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
                new DurableGenerationLedgerCandidate(lock).readSnapshot();
                fail("fencing record without canonical suffix must be rejected");
            } catch (java.io.IOException expected) { }
        } finally {
            if (fd >= 0) NativeRenameNoReplace.closeDirectory(fd);
            removeTree(dir);
        }
    }

    @Test
    public void durableLedgerRejectsNonEmptyRecordDirectory() throws Exception {
        File dir = newDirectory();
        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
            DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
            assertEquals(1L, ledger.reserveFence());
            int childFd = NativeRenameNoReplace.openDirectoryAt(lock.directoryFd(),
                ".mgb-fence-00000000000000000001.rec");
            assertTrue(childFd >= 0);
            try {
                assertEquals(0, NativeRenameNoReplace.mkdirAt(childFd, "unexpected", 0700));
                assertEquals(0, NativeRenameNoReplace.syncDirectory(childFd));
            } finally {
                assertEquals(0, NativeRenameNoReplace.closeDirectory(childFd));
            }
            assertEquals(0, NativeRenameNoReplace.syncDirectory(lock.directoryFd()));
            try {
                ledger.readSnapshot();
                fail("non-empty ledger record directory must be rejected");
            } catch (java.io.IOException expected) { }
        } finally { removeTree(dir); }
    }

    @Test
    public void durableLedgerRejectsStaleGenerationAndStaleFence() throws Exception {
        File dir = newDirectory();
        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
            DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
            long oldFence = ledger.reserveFence();
            long currentFence = ledger.reserveFence();
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.STALE_FENCE,
                ledger.commitIfCurrent(0, oldFence, OPERATION_ID, "f".repeat(64)));
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.COMMITTED,
                ledger.commitIfCurrent(0, currentFence, OPERATION_ID, "f".repeat(64)));
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.STALE_GENERATION,
                ledger.commitIfCurrent(0, oldFence, OTHER_OPERATION_ID, "1".repeat(64)));
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.STALE_FENCE,
                ledger.commitIfCurrent(1, oldFence, OTHER_OPERATION_ID, "1".repeat(64)));
        } finally { removeTree(dir); }
    }

    @Test
    public void durableLedgerPublishesCompleteAtomicDirectoryRecords() throws Exception {
        File dir = newDirectory();
        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(dir)) {
            DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(lock);
            assertEquals(1L, ledger.reserveFence());
            String name = ".mgb-fence-00000000000000000001.rec";
            int childFd = NativeRenameNoReplace.openDirectoryAt(lock.directoryFd(), name);
            assertTrue("fence record must be an atomic directory entry", childFd >= 0);
            try { assertEquals(0, NativeRenameNoReplace.listDirectory(childFd).length); }
            finally { assertEquals(0, NativeRenameNoReplace.closeDirectory(childFd)); }
            assertEquals(1L, ledger.readSnapshot().lastIssuedFence);
        } finally { removeTree(dir); }
    }
    @Test
    public void generationGateRejectsMismatchedDurableDirectoryLock() throws Exception {
        File firstParent = newDirectory();
        File secondParent = newDirectory();
        File firstDirectory = new File(firstParent, "backup");
        File secondDirectory = new File(secondParent, "backup");
        assertTrue(firstDirectory.mkdir());
        assertTrue(secondDirectory.mkdir());
        try (DirectoryFlockLockCandidate firstLock = DirectoryFlockLockCandidate.acquire(firstDirectory);
             DirectoryFlockLockCandidate secondLock = DirectoryFlockLockCandidate.acquire(secondDirectory)) {
            DurableGenerationLedgerCandidate ledger = new DurableGenerationLedgerCandidate(secondLock);
            try {
                MigrationGenerationGateCandidate.createPreview(
                    firstLock, ledger, OPERATION_ID, "a".repeat(64));
                fail("preview must reject a durable ledger bound to a different directory lock");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("exact directory lock instance"));
            }
            assertEquals("rejected preview must not reserve a fence", 0L, ledger.readSnapshot().lastIssuedFence);

            MigrationGenerationGateCandidate.Preview preview =
                MigrationGenerationGateCandidate.createPreview(
                    secondLock, ledger, OPERATION_ID, "a".repeat(64));
            try {
                MigrationGenerationGateCandidate.commit(firstLock, ledger, preview, true);
                fail("commit must reject a durable ledger bound to a different directory lock");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("exact directory lock instance"));
            }
            assertEquals("rejected commit must not advance generation", 0L, ledger.readSnapshot().generation);
            assertEquals(MigrationGenerationGateCandidate.CommitStatus.COMMITTED,
                MigrationGenerationGateCandidate.commit(secondLock, ledger, preview, true));
            assertEquals(1L, ledger.readSnapshot().generation);
        } finally {
            removeTree(firstParent);
            removeTree(secondParent);
        }
    }

    private String createReaderBundle(File parent, String operationId, boolean complete) throws Exception {
        String name = "daily-report-migration-" + operationId + ".bundle";
        byte[] plain = validEnvelopeBytes(operationId);
        byte[] payload = null;
        byte[] marker = null;
        int parentFd = -1;
        int bundleFd = -1;
        try {
            payload = encrypt(operationId, plain);
            parentFd = NativeRenameNoReplace.openDirectory(parent);
            assertTrue(parentFd >= 0);
            assertEquals(0, NativeRenameNoReplace.mkdirAt(parentFd, name, 0700));
            bundleFd = NativeRenameNoReplace.openDirectoryAt(parentFd, name);
            assertTrue(bundleFd >= 0);
            int[] payloadResult = NativeRenameNoReplace.createAndSyncTracked(bundleFd, "payload.bin", payload);
            assertNull(NativeRenameNoReplacePublisher.createFailureFromResult(payloadResult));
            assertEquals(0, NativeRenameNoReplace.syncDirectory(bundleFd));
            if (complete) {
                marker = ExclusiveDirectoryBundleProtocolCandidate.createMarker(operationId, payload);
                int[] markerResult = NativeRenameNoReplace.createAndSyncTracked(bundleFd, "COMPLETE", marker);
                assertNull(NativeRenameNoReplacePublisher.createFailureFromResult(markerResult));
                assertEquals(0, NativeRenameNoReplace.syncDirectory(bundleFd));
            }
            assertEquals(0, NativeRenameNoReplace.syncDirectory(parentFd));
            return name;
        } finally {
            if (bundleFd >= 0) NativeRenameNoReplace.closeDirectory(bundleFd);
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            if (plain != null) Arrays.fill(plain, (byte) 0);
            if (payload != null) Arrays.fill(payload, (byte) 0);
            if (marker != null) Arrays.fill(marker, (byte) 0);
        }
    }

    @Test
    public void bundleReaderReturnsOnlyAuthenticatedSourceSnapshot() throws Exception {
        File dir = newDirectory();
        byte[] expected = "{\"settings\":{},\"reference\":{}}".getBytes(StandardCharsets.UTF_8);
        byte[] restored = null;
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            restored = BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
            assertArrayEquals(expected, restored);
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            if (restored != null) Arrays.fill(restored, (byte) 0);
            Arrays.fill(expected, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsMissingCompletionMarker() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, false);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("bundle without COMPLETE must not restore");
            } catch (java.io.IOException expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsPayloadChangedAfterCompletion() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            File payloadFile = new File(new File(dir, name), "payload.bin");
            byte[] changed = readBytes(payloadFile);
            changed[changed.length - 1] ^= 0x01;
            write(payloadFile.getParentFile(), "payload.bin", changed);
            Arrays.fill(changed, (byte) 0);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("changed payload must not restore");
            } catch (java.io.IOException expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsUnexpectedSymlinkEntry() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            File bundle = new File(dir, name);
            Os.symlink("payload.bin", new File(bundle, "unexpected").getAbsolutePath());
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("bundle with unexpected symlink entry must not restore");
            } catch (java.io.IOException expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsBundlePathReplacementAfterDescriptorOpen() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        int bundleFd = -1;
        File moved = null;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            bundleFd = NativeRenameNoReplace.openDirectoryAt(parentFd, name);
            assertTrue(bundleFd >= 0);
            File original = new File(dir, name);
            moved = new File(dir, name + ".moved");
            assertTrue("move opened bundle directory", original.renameTo(moved));
            assertTrue("create replacement at original bundle path", original.mkdir());
            try {
                BackupArtifactBundleReader.readSourceSnapshotFromOpenedBundle(
                    parentFd, bundleFd, name, TEST_KEY);
                fail("reader must reject bundle path that no longer identifies pinned directory");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("no longer identifies"));
            }
        } finally {
            if (bundleFd >= 0) NativeRenameNoReplace.closeDirectory(bundleFd);
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsForgedCompletionOperationId() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            File bundle = new File(dir, name);
            byte[] payload = readBytes(new File(bundle, "payload.bin"));
            byte[] forged = ExclusiveDirectoryBundleProtocolCandidate.createMarker(OTHER_OPERATION_ID, payload);
            write(bundle, "COMPLETE", forged);
            Arrays.fill(payload, (byte) 0);
            Arrays.fill(forged, (byte) 0);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("marker with another operation ID must be rejected");
            } catch (Exception expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsUnavailableOrIncorrectKey() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            byte[] wrongBytes = new byte[32];
            Arrays.fill(wrongBytes, (byte) 0x55);
            SecretKeySpec wrongKey = new SecretKeySpec(wrongBytes, "AES");
            Arrays.fill(wrongBytes, (byte) 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, wrongKey);
                fail("wrong encryption key must not restore plaintext");
            } catch (Exception expected) { }
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, null);
                fail("missing encryption key must fail closed");
            } catch (Exception expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsTruncatedPayload() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            File bundle = new File(dir, name);
            byte[] payload = readBytes(new File(bundle, "payload.bin"));
            byte[] truncated = Arrays.copyOf(payload, payload.length - 7);
            write(bundle, "payload.bin", truncated);
            Arrays.fill(payload, (byte) 0);
            Arrays.fill(truncated, (byte) 0);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("truncated payload must not restore");
            } catch (Exception expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsPayloadSymlink() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            File bundle = new File(dir, name);
            File payload = new File(bundle, "payload.bin");
            assertTrue(payload.delete());
            File external = write(dir, "external-payload", new byte[128]);
            Os.symlink(external.getAbsolutePath(), payload.getAbsolutePath());
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("payload symlink must not be followed");
            } catch (Exception expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsCompletionMarkerSymlink() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            File bundle = new File(dir, name);
            File marker = new File(bundle, "COMPLETE");
            assertTrue(marker.delete());
            File external = write(dir, "external-marker", new byte[128]);
            Os.symlink(external.getAbsolutePath(), marker.getAbsolutePath());
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY);
                fail("COMPLETE symlink must not be followed");
            } catch (Exception expected) { }
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }


    @Test
    public void bundleReaderClosesDescriptorWhenPayloadReadFails() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        final AtomicInteger closeCalls = new AtomicInteger();
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            final int pinnedParentFd = parentFd;
            BackupArtifactBundleReader.BundleIo io = new BackupArtifactBundleReader.BundleIo() {
                @Override public int openDirectoryAt(int parent, String child) {
                    assertEquals(pinnedParentFd, parent);
                    return NativeRenameNoReplace.openDirectoryAt(parent, child);
                }
                @Override public int closeDirectory(int fd) {
                    closeCalls.incrementAndGet();
                    return NativeRenameNoReplace.closeDirectory(fd);
                }
                @Override public boolean isDirectoryAtCurrent(int parent, int child, String childName)
                        throws java.io.IOException {
                    return NativeRenameNoReplace.isDirectoryAtCurrent(parent, child, childName);
                }
                @Override public String[] listDirectory(int fd) throws java.io.IOException {
                    return NativeRenameNoReplace.listDirectory(fd);
                }
                @Override public byte[] readFileAt(int fd, String childName, int maxBytes)
                        throws java.io.IOException {
                    if ("payload.bin".equals(childName)) {
                        throw new java.io.IOException("injected payload read failure");
                    }
                    return NativeRenameNoReplace.readFileAt(fd, childName, maxBytes);
                }
            };
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY, io);
                fail("payload read failure must reject restore");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("injected payload read failure"));
            }
            assertEquals("bundle descriptor must be closed after read failure", 1, closeCalls.get());
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }

    @Test
    public void bundleReaderRejectsSnapshotWhenBundleDescriptorCloseFails() throws Exception {
        File dir = newDirectory();
        int parentFd = -1;
        final AtomicInteger closeCalls = new AtomicInteger();
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            parentFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue(parentFd >= 0);
            BackupArtifactBundleReader.BundleIo io = new BackupArtifactBundleReader.BundleIo() {
                @Override public int openDirectoryAt(int parent, String child) {
                    return NativeRenameNoReplace.openDirectoryAt(parent, child);
                }
                @Override public int closeDirectory(int fd) {
                    closeCalls.incrementAndGet();
                    int actual = NativeRenameNoReplace.closeDirectory(fd);
                    return actual == 0 ? OsConstants.EIO : actual;
                }
                @Override public boolean isDirectoryAtCurrent(int parent, int child, String childName)
                        throws java.io.IOException {
                    return NativeRenameNoReplace.isDirectoryAtCurrent(parent, child, childName);
                }
                @Override public String[] listDirectory(int fd) throws java.io.IOException {
                    return NativeRenameNoReplace.listDirectory(fd);
                }
                @Override public byte[] readFileAt(int fd, String childName, int maxBytes)
                        throws java.io.IOException {
                    return NativeRenameNoReplace.readFileAt(fd, childName, maxBytes);
                }
            };
            try {
                BackupArtifactBundleReader.readSourceSnapshot(parentFd, name, TEST_KEY, io);
                fail("descriptor close failure must reject restored snapshot");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("cannot close backup bundle directory"));
            }
            assertEquals("bundle descriptor close must be attempted once", 1, closeCalls.get());
        } finally {
            if (parentFd >= 0) NativeRenameNoReplace.closeDirectory(parentFd);
            removeTree(dir);
        }
    }


    @Test
    public void guardedBundleReaderRequiresAndUsesCurrentDirectoryLock() throws Exception {
        File dir = newDirectory();
        DirectoryFlockLockCandidate lock = null;
        byte[] restored = null;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            lock = DirectoryFlockLockCandidate.acquire(dir);
            restored = BackupArtifactBundleReader.readSourceSnapshot(lock, name, TEST_KEY);
            assertArrayEquals(("{" + (char) 34 + "settings" + (char) 34 + ":{}," + (char) 34 + "reference" + (char) 34 + ":{}}").getBytes(StandardCharsets.UTF_8), restored);
        } finally {
            if (restored != null) Arrays.fill(restored, (byte) 0);
            if (lock != null) lock.close();
            removeTree(dir);
        }
    }

    @Test
    public void guardedBundleReaderDiscardsSnapshotWhenDirectoryPathIsReplacedDuringRead()
            throws Exception {
        File dir = newDirectory();
        File moved = new File(dir.getParentFile(), dir.getName() + "-moved");
        DirectoryFlockLockCandidate lock = null;
        try {
            String name = createReaderBundle(dir, OPERATION_ID, true);
            lock = DirectoryFlockLockCandidate.acquire(dir);
            final File originalPath = dir;
            final AtomicInteger replaced = new AtomicInteger();
            BackupArtifactBundleReader.BundleIo io = new BackupArtifactBundleReader.BundleIo() {
                @Override public int openDirectoryAt(int parent, String child) {
                    return NativeRenameNoReplace.openDirectoryAt(parent, child);
                }
                @Override public int closeDirectory(int fd) {
                    return NativeRenameNoReplace.closeDirectory(fd);
                }
                @Override public boolean isDirectoryAtCurrent(int parent, int child, String childName)
                        throws java.io.IOException {
                    return NativeRenameNoReplace.isDirectoryAtCurrent(parent, child, childName);
                }
                @Override public String[] listDirectory(int fd) throws java.io.IOException {
                    return NativeRenameNoReplace.listDirectory(fd);
                }
                @Override public byte[] readFileAt(int fd, String childName, int maxBytes)
                        throws java.io.IOException {
                    byte[] value = NativeRenameNoReplace.readFileAt(fd, childName, maxBytes);
                    if ("payload.bin".equals(childName) && replaced.compareAndSet(0, 1)) {
                        if (!originalPath.renameTo(moved) || !originalPath.mkdir()) {
                            throw new java.io.IOException("test could not replace backup directory path");
                        }
                    }
                    return value;
                }
            };
            try {
                byte[] unexpected = BackupArtifactBundleReader.readSourceSnapshot(
                    lock, name, TEST_KEY, io);
                Arrays.fill(unexpected, (byte) 0);
                fail("reader must discard plaintext after trusted directory path replacement");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("lock became stale"));
            }
            assertEquals(1, replaced.get());
        } finally {
            if (lock != null) lock.close();
            removeTree(dir);
            removeTree(moved);
        }
    }

    @Test
    public void guardedBundleReaderPreventsConcurrentCloseDuringNativeRead() throws Exception {
        File dir = newDirectory();
        DirectoryFlockLockCandidate lock = null;
        final CountDownLatch payloadReadEntered = new CountDownLatch(1);
        final CountDownLatch allowPayloadRead = new CountDownLatch(1);
        final CountDownLatch closeStarted = new CountDownLatch(1);
        final CountDownLatch closeFinished = new CountDownLatch(1);
        final AtomicReference<byte[]> restored = new AtomicReference<>();
        final AtomicReference<Throwable> readerFailure = new AtomicReference<>();
        final AtomicReference<Throwable> closeFailure = new AtomicReference<>();
        Thread readerThread = null;
        Thread closeThread = null;
        try {
            final String name = createReaderBundle(dir, OPERATION_ID, true);
            lock = DirectoryFlockLockCandidate.acquire(dir);
            final DirectoryFlockLockCandidate heldLock = lock;
            BackupArtifactBundleReader.BundleIo io = new BackupArtifactBundleReader.BundleIo() {
                @Override public int openDirectoryAt(int parent, String child) {
                    return NativeRenameNoReplace.openDirectoryAt(parent, child);
                }
                @Override public int closeDirectory(int fd) {
                    return NativeRenameNoReplace.closeDirectory(fd);
                }
                @Override public boolean isDirectoryAtCurrent(int parent, int child, String childName)
                        throws java.io.IOException {
                    return NativeRenameNoReplace.isDirectoryAtCurrent(parent, child, childName);
                }
                @Override public String[] listDirectory(int fd) throws java.io.IOException {
                    return NativeRenameNoReplace.listDirectory(fd);
                }
                @Override public byte[] readFileAt(int fd, String childName, int maxBytes)
                        throws java.io.IOException {
                    if ("payload.bin".equals(childName)) {
                        payloadReadEntered.countDown();
                        try {
                            if (!allowPayloadRead.await(5, TimeUnit.SECONDS)) {
                                throw new java.io.IOException("timed out waiting to resume payload read");
                            }
                        } catch (InterruptedException interrupted) {
                            Thread.currentThread().interrupt();
                            throw new java.io.IOException("payload read interrupted", interrupted);
                        }
                    }
                    return NativeRenameNoReplace.readFileAt(fd, childName, maxBytes);
                }
            };

            readerThread = new Thread(new Runnable() {
                @Override public void run() {
                    try {
                        restored.set(BackupArtifactBundleReader.readSourceSnapshot(
                            heldLock, name, TEST_KEY, io));
                    } catch (Throwable error) {
                        readerFailure.set(error);
                    }
                }
            }, "guarded-bundle-reader-test");
            readerThread.start();
            assertTrue("reader must reach payload read", payloadReadEntered.await(5, TimeUnit.SECONDS));

            closeThread = new Thread(new Runnable() {
                @Override public void run() {
                    closeStarted.countDown();
                    try {
                        heldLock.close();
                    } catch (Throwable error) {
                        closeFailure.set(error);
                    } finally {
                        closeFinished.countDown();
                    }
                }
            }, "directory-lock-close-test");
            closeThread.start();

            assertTrue("close thread must start", closeStarted.await(5, TimeUnit.SECONDS));
            long blockedDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
            while (closeThread.getState() != Thread.State.BLOCKED
                    && System.nanoTime() < blockedDeadline) {
                Thread.sleep(10);
            }
            assertEquals("close must block on the reader-held lock monitor",
                Thread.State.BLOCKED, closeThread.getState());
            assertEquals("close must not finish while guarded read is active", 1L, closeFinished.getCount());
            allowPayloadRead.countDown();
            readerThread.join(5000);
            closeThread.join(5000);
            assertFalse("reader thread must finish", readerThread.isAlive());
            assertFalse("close thread must finish after reader", closeThread.isAlive());
            assertTrue("close must finish after reader releases monitor",
                closeFinished.await(1, TimeUnit.SECONDS));
            if (readerFailure.get() != null) {
                throw new AssertionError("guarded read failed while lock was held", readerFailure.get());
            }
            if (closeFailure.get() != null) {
                throw new AssertionError("lock close failed after guarded read", closeFailure.get());
            }
            assertNotNull("verified source snapshot must be returned", restored.get());
            assertArrayEquals(("{" + (char) 34 + "settings" + (char) 34 + ":{}," + (char) 34 + "reference" + (char) 34 + ":{}}").getBytes(StandardCharsets.UTF_8), restored.get());
        } finally {
            allowPayloadRead.countDown();
            if (readerThread != null) readerThread.join(5000);
            if (closeThread != null) closeThread.join(5000);
            byte[] value = restored.get();
            if (value != null) Arrays.fill(value, (byte) 0);
            if (lock != null) {
                try { lock.close(); } catch (java.io.IOException ignored) { }
            }
            removeTree(dir);
        }
    }
}
