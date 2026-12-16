package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/**
 * Append-only durable generation ledger candidate.
 *
 * Every mutation is a new O_EXCL file created relative to the exact directory
 * descriptor owned by the already-held DirectoryFlockLockCandidate. File
 * contents are fsynced by nativeCreateAndSyncTracked; the directory is fsynced
 * before a fence/commit is reported. No mutable index or replace operation is
 * used. Any malformed, missing, non-contiguous, or conflicting record fails
 * closed. This is a harness candidate, not yet wired to a real migration path.
 */
final class DurableGenerationLedgerCandidate
        implements MigrationGenerationGateCandidate.GenerationLedger {
    private static final String FENCE_PREFIX = ".mgb-fence-";
    private static final String COMMIT_PREFIX = ".mgb-commit-";
    private static final String SUFFIX = ".rec";
    private static final int MAX_RECORD_BYTES = 512;

    private final DirectoryFlockLockCandidate lock;

    DurableGenerationLedgerCandidate(DirectoryFlockLockCandidate lock) {
        if (lock == null) throw new IllegalArgumentException("directory lock is required");
        lock.assertOpen();
        this.lock = lock;
    }

    @Override public synchronized MigrationGenerationGateCandidate.Snapshot readSnapshot() throws Exception {
        return scanAndSync();
    }

    @Override public synchronized long reserveFence() throws Exception {
        MigrationGenerationGateCandidate.Snapshot snapshot = scanAndSync();
        if (snapshot.lastIssuedFence == Long.MAX_VALUE) throw new IOException("fencing token exhausted");
        long next = snapshot.lastIssuedFence + 1;
        String name = fenceName(next);
        byte[] bytes = ("F1\n" + next + "\n").getBytes(StandardCharsets.US_ASCII);
        createDurable(name, bytes);
        return next;
    }

    @Override public synchronized MigrationGenerationGateCandidate.CommitStatus commitIfCurrent(
            long expectedGeneration, long fence, String operationId, String sourceDigest) throws Exception {
        if (expectedGeneration < 0 || fence < 1 || operationId == null
                || !operationId.matches("[a-f0-9]{32}") || sourceDigest == null
                || !sourceDigest.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("invalid durable commit input");
        }
        MigrationGenerationGateCandidate.Snapshot snapshot = scanAndSync();
        removeAbandonedTemporaryRecords();
        Map<Long, FenceRecord> fences = readFences();
        Map<Long, CommitRecord> commits = readCommits(fences);

        for (CommitRecord record : commits.values()) {
            if (record.operationId.equals(operationId)) {
                if (!record.sourceDigest.equals(sourceDigest)) {
                    throw new SecurityException("operationId replayed with a different source digest");
                }
                return MigrationGenerationGateCandidate.CommitStatus.ALREADY_COMMITTED;
            }
        }
        if (snapshot.generation != expectedGeneration) {
            return MigrationGenerationGateCandidate.CommitStatus.STALE_GENERATION;
        }
        if (!fences.containsKey(fence) || fence <= snapshot.lastCommittedFence
                || fence != snapshot.lastIssuedFence) {
            return MigrationGenerationGateCandidate.CommitStatus.STALE_FENCE;
        }

        String name = commitName(expectedGeneration + 1);
        byte[] bytes = ("C1\n" + (expectedGeneration + 1) + "\n" + fence + "\n"
                + operationId + "\n" + sourceDigest + "\n").getBytes(StandardCharsets.US_ASCII);
        createDurable(name, bytes);
        return MigrationGenerationGateCandidate.CommitStatus.COMMITTED;
    }

    private MigrationGenerationGateCandidate.Snapshot scanAndSync() throws Exception {
        lock.assertOpen();
        int fd = lock.directoryFd();
        int syncError = NativeRenameNoReplace.syncDirectory(fd);
        if (syncError != 0) throw errno("fsync generation ledger directory", syncError);
        Map<Long, FenceRecord> fences = readFences();
        Map<Long, CommitRecord> commits = readCommits(fences);
        long generation = commits.size();
        long lastCommittedFence = 0;
        for (long i = 1; i <= generation; i++) {
            CommitRecord record = commits.get(i);
            if (record == null) throw new IOException("generation commit sequence has a gap");
            lastCommittedFence = record.fence;
        }
        return new MigrationGenerationGateCandidate.Snapshot(generation, fences.size(), lastCommittedFence);
    }

    private Map<Long, FenceRecord> readFences() throws Exception {
        Map<Long, FenceRecord> records = new HashMap<>();
        for (String name : NativeRenameNoReplace.listDirectory(lock.directoryFd())) {
            if (!name.startsWith(FENCE_PREFIX)) continue;
            long id = parseNameId(name, FENCE_PREFIX);
            byte[] bytes = NativeRenameNoReplace.readFileAt(lock.directoryFd(), name, MAX_RECORD_BYTES);
            try {
                String expected = "F1\n" + id + "\n";
                if (!expected.equals(ascii(bytes))) throw new IOException("malformed fencing record: " + name);
                if (records.put(id, new FenceRecord(id)) != null) throw new IOException("duplicate fencing record");
            } finally { Arrays.fill(bytes, (byte) 0); }
        }
        for (long i = 1; i <= records.size(); i++) {
            if (!records.containsKey(i)) throw new IOException("fencing record sequence has a gap");
        }
        return records;
    }

    private Map<Long, CommitRecord> readCommits(Map<Long, FenceRecord> fences) throws Exception {
        Map<Long, CommitRecord> records = new HashMap<>();
        for (String name : NativeRenameNoReplace.listDirectory(lock.directoryFd())) {
            if (!name.startsWith(COMMIT_PREFIX)) continue;
            long generation = parseNameId(name, COMMIT_PREFIX);
            byte[] bytes = NativeRenameNoReplace.readFileAt(lock.directoryFd(), name, MAX_RECORD_BYTES);
            try {
                String[] fields = ascii(bytes).split("\n", -1);
                if (fields.length != 6 || !"C1".equals(fields[0]) || !Long.toString(generation).equals(fields[1])
                        || !fields[2].matches("[1-9][0-9]*") || !fields[3].matches("[a-f0-9]{32}")
                        || !fields[4].matches("[a-f0-9]{64}") || !fields[5].isEmpty()) {
                    throw new IOException("malformed generation commit record: " + name);
                }
                long fence = Long.parseLong(fields[2]);
                if (!fences.containsKey(fence)) throw new IOException("commit references missing fence");
                CommitRecord record = new CommitRecord(generation, fence, fields[3], fields[4]);
                if (records.put(generation, record) != null) throw new IOException("duplicate commit generation");
            } finally { Arrays.fill(bytes, (byte) 0); }
        }
        long previousFence = 0;
        for (long i = 1; i <= records.size(); i++) {
            CommitRecord record = records.get(i);
            if (record == null || record.fence <= previousFence) {
                throw new IOException("commit generations/fences are not strictly monotonic");
            }
            previousFence = record.fence;
        }
        return records;
    }

    private void createDurable(String name, byte[] bytes) throws Exception {
        lock.assertOpen();
        String temporaryName = ".mgb-ledger-tmp-" + UUID.randomUUID().toString().replace("-", "") + ".tmp";
        int[] result = NativeRenameNoReplace.createAndSyncTracked(lock.directoryFd(), temporaryName, bytes);
        IOException failure = NativeRenameNoReplacePublisher.createFailureFromResult(result);
        if (failure != null) { cleanupTemporaryRecord(temporaryName, failure); throw failure; }
        int renameError = NativeRenameNoReplace.renameNoReplace(lock.directoryFd(), temporaryName, name);
        if (renameError != 0) {
            IOException renameFailure = errno("publish ledger record with renameat2(RENAME_NOREPLACE)", renameError);
            cleanupTemporaryRecord(temporaryName, renameFailure);
            throw renameFailure;
        }
        int syncError = NativeRenameNoReplace.syncDirectory(lock.directoryFd());
        if (syncError != 0) {
            throw new IOException("ledger record may be published but directory durability is unconfirmed; reconcile on reopen",
                    errno("fsync generation ledger record", syncError));
        }
    }

    private void removeAbandonedTemporaryRecords() throws Exception {
        lock.assertOpen();
        boolean removed = false;
        for (String name : NativeRenameNoReplace.listDirectory(lock.directoryFd())) {
            if (!name.startsWith(".mgb-ledger-tmp-")) continue;
            if (!name.matches("\\.mgb-ledger-tmp-[a-f0-9]{32}\\.tmp")) {
                throw new IOException("invalid temporary ledger record name: " + name);
            }
            int unlinkError = NativeRenameNoReplace.unlinkAt(lock.directoryFd(), name);
            if (unlinkError != 0 && unlinkError != 2) throw errno("remove abandoned temporary ledger record", unlinkError);
            removed = true;
        }
        if (removed) {
            int syncError = NativeRenameNoReplace.syncDirectory(lock.directoryFd());
            if (syncError != 0) throw errno("fsync directory after abandoned ledger cleanup", syncError);
        }
    }

    private void cleanupTemporaryRecord(String name, IOException primary) {
        int unlinkError = NativeRenameNoReplace.unlinkAt(lock.directoryFd(), name);
        if (unlinkError != 0 && unlinkError != 2) { primary.addSuppressed(errno("cleanup temporary ledger record", unlinkError)); return; }
        int syncError = NativeRenameNoReplace.syncDirectory(lock.directoryFd());
        if (syncError != 0) primary.addSuppressed(errno("fsync directory after ledger cleanup", syncError));
    }
    private static long parseNameId(String name, String prefix) throws IOException {
        if (!name.startsWith(prefix) || !name.endsWith(SUFFIX)) throw new IOException("invalid ledger record name");
        String number = name.substring(prefix.length(), name.length() - SUFFIX.length());
        if (!number.matches("[0-9]{20}")) throw new IOException("invalid ledger record sequence name");
        try {
            long value = Long.parseLong(number);
            if (value < 1 || !name.equals(prefix + String.format(java.util.Locale.ROOT, "%020d", value) + SUFFIX))
                throw new IOException("non-canonical ledger record name");
            return value;
        } catch (NumberFormatException error) {
            throw new IOException("ledger record sequence overflow", error);
        }
    }

    private static String fenceName(long value) {
        return FENCE_PREFIX + String.format(java.util.Locale.ROOT, "%020d", value) + SUFFIX;
    }
    private static String commitName(long value) {
        return COMMIT_PREFIX + String.format(java.util.Locale.ROOT, "%020d", value) + SUFFIX;
    }
    private static String ascii(byte[] bytes) throws IOException {
        for (byte value : bytes) if ((value & 0x80) != 0) throw new IOException("non-ASCII ledger record");
        return new String(bytes, StandardCharsets.US_ASCII);
    }
    private static IOException errno(String operation, int error) {
        return new IOException(operation + " failed with errno=" + error);
    }
    private static final class FenceRecord { final long id; FenceRecord(long id) { this.id = id; } }
    private static final class CommitRecord {
        final long generation, fence;
        final String operationId, sourceDigest;
        CommitRecord(long generation, long fence, String operationId, String sourceDigest) {
            this.generation=generation; this.fence=fence; this.operationId=operationId; this.sourceDigest=sourceDigest;
        }
    }
}
