package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;

/**
 * Append-only durable generation ledger candidate.
 *
 * Each record is an atomically-created empty directory whose canonical name
 * contains the complete record. mkdirat(O_EXCL semantics) is supported on
 * API24, unlike renameat2(RENAME_NOREPLACE). The child directory and parent
 * directory are fsynced before an operation is reported successful.
 */
final class DurableGenerationLedgerCandidate
        implements MigrationGenerationGateCandidate.DirectoryBoundGenerationLedger {
    private static final String FENCE_PREFIX = ".mgb-fence-";
    private static final String COMMIT_PREFIX = ".mgb-commit-";
    private static final String SUFFIX = ".rec";
    private final DirectoryFlockLockCandidate lock;

    DurableGenerationLedgerCandidate(DirectoryFlockLockCandidate lock) {
        if (lock == null) throw new IllegalArgumentException("directory lock is required");
        lock.assertOpen();
        this.lock = lock;
    }

    @Override public boolean isBoundTo(DirectoryFlockLockCandidate candidate) {
        return lock == candidate;
    }

    @Override public synchronized MigrationGenerationGateCandidate.Snapshot readSnapshot() throws Exception {
        return scanAndSync();
    }

    @Override public synchronized long reserveFence() throws Exception {
        MigrationGenerationGateCandidate.Snapshot snapshot = scanAndSync();
        if (snapshot.lastIssuedFence == Long.MAX_VALUE) throw new IOException("fencing token exhausted");
        long next = snapshot.lastIssuedFence + 1;
        createDurable(fenceName(next));
        return next;
    }

    @Override public synchronized MigrationGenerationGateCandidate.CommitStatus commitIfCurrent(
            long expectedGeneration, long fence, String operationId, String sourceDigest) throws Exception {
        if (expectedGeneration < 0 || expectedGeneration == Long.MAX_VALUE || fence < 1
                || operationId == null || !operationId.matches("[a-f0-9]{32}")
                || sourceDigest == null || !sourceDigest.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("invalid durable commit input");
        }
        MigrationGenerationGateCandidate.Snapshot snapshot = scanAndSync();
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
        createDurable(commitName(expectedGeneration + 1, fence, operationId, sourceDigest));
        return MigrationGenerationGateCandidate.CommitStatus.COMMITTED;
    }

    private MigrationGenerationGateCandidate.Snapshot scanAndSync() throws Exception {
        lock.assertCurrent();
        int fd = lock.directoryFd();
        int syncError = NativeRenameNoReplace.syncDirectory(fd);
        if (syncError != 0) throw errno("fsync generation ledger parent directory", syncError);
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
            if (!name.endsWith(SUFFIX)) throw new IOException("invalid fencing record suffix: " + name);
            long id = parseSequence(name.substring(FENCE_PREFIX.length(), name.length() - SUFFIX.length()), name);
            if (!name.equals(fenceName(id))) throw new IOException("non-canonical fencing record name: " + name);
            verifyRecordDirectory(name);
            if (records.put(id, new FenceRecord(id)) != null) throw new IOException("duplicate fencing record");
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
            if (!name.endsWith(SUFFIX)) throw new IOException("invalid commit record suffix: " + name);
            String body = name.substring(COMMIT_PREFIX.length(), name.length() - SUFFIX.length());
            String[] fields = body.split("-", -1);
            if (fields.length != 4 || !fields[2].matches("[a-f0-9]{32}")
                    || !fields[3].matches("[a-f0-9]{64}")) {
                throw new IOException("malformed generation commit record name: " + name);
            }
            long generation = parseSequence(fields[0], name);
            long fence = parseSequence(fields[1], name);
            if (!name.equals(commitName(generation, fence, fields[2], fields[3]))) {
                throw new IOException("non-canonical generation commit record name: " + name);
            }
            verifyRecordDirectory(name);
            if (!fences.containsKey(fence)) throw new IOException("commit references missing fence");
            CommitRecord record = new CommitRecord(generation, fence, fields[2], fields[3]);
            if (records.put(generation, record) != null) throw new IOException("duplicate commit generation");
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

    private void verifyRecordDirectory(String name) throws IOException {
        int childFd = NativeRenameNoReplace.openDirectoryAt(lock.directoryFd(), name);
        if (childFd < 0) throw errno("open no-follow ledger record directory " + name, -childFd);
        IOException failure = null;
        try {
            int syncError = NativeRenameNoReplace.syncDirectory(childFd);
            if (syncError != 0) throw errno("fsync ledger record directory " + name, syncError);
            String[] entries = NativeRenameNoReplace.listDirectory(childFd);
            if (entries.length != 0) {
                throw new IOException("ledger record directory must be empty: " + name);
            }
        } catch (IOException error) {
            failure = error;
        }
        int closeError = NativeRenameNoReplace.closeDirectory(childFd);
        if (failure != null) {
            if (closeError != 0) failure.addSuppressed(errno("close ledger record directory", closeError));
            throw failure;
        }
        if (closeError != 0) throw errno("close ledger record directory " + name, closeError);
    }

    private void createDurable(String name) throws Exception {
        lock.assertCurrent();
        int parentFd = lock.directoryFd();
        int mkdirError = NativeRenameNoReplace.mkdirAt(parentFd, name, 0700);
        if (mkdirError != 0) throw errno("mkdirat exclusive ledger record " + name, mkdirError);

        int childFd = NativeRenameNoReplace.openDirectoryAt(parentFd, name);
        if (childFd < 0) {
            throw new IOException("ledger record directory exists but open failed; reconcile on reopen",
                    errno("open new ledger record directory", -childFd));
        }
        int childSyncError = NativeRenameNoReplace.syncDirectory(childFd);
        int closeError = NativeRenameNoReplace.closeDirectory(childFd);
        if (childSyncError != 0) {
            IOException failure = errno("fsync new ledger record directory", childSyncError);
            if (closeError != 0) failure.addSuppressed(errno("close new ledger record directory", closeError));
            throw failure;
        }
        if (closeError != 0) throw errno("close new ledger record directory", closeError);

        lock.assertCurrent();
        int parentSyncError = NativeRenameNoReplace.syncDirectory(parentFd);
        if (parentSyncError != 0) {
            throw new IOException("ledger record may exist but parent durability is unconfirmed; reconcile on reopen",
                    errno("fsync generation ledger parent directory", parentSyncError));
        }
    }

    private static long parseSequence(String value, String recordName) throws IOException {
        if (!value.matches("[0-9]{20}")) throw new IOException("invalid ledger sequence in " + recordName);
        try {
            long parsed = Long.parseLong(value);
            if (parsed < 1 || !String.format(java.util.Locale.ROOT, "%020d", parsed).equals(value)) {
                throw new IOException("non-canonical ledger sequence in " + recordName);
            }
            return parsed;
        } catch (NumberFormatException error) {
            throw new IOException("ledger sequence overflow in " + recordName, error);
        }
    }

    private static String fenceName(long value) {
        return FENCE_PREFIX + String.format(java.util.Locale.ROOT, "%020d", value) + SUFFIX;
    }
    private static String commitName(long generation, long fence, String operationId, String sourceDigest) {
        return COMMIT_PREFIX + String.format(java.util.Locale.ROOT, "%020d", generation) + "-"
                + String.format(java.util.Locale.ROOT, "%020d", fence) + "-"
                + operationId + "-" + sourceDigest + SUFFIX;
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
