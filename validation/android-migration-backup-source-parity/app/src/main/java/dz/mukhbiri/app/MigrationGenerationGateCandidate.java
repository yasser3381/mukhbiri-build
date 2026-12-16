package dz.mukhbiri.app;

/** Preview/commit contract. Durable atomic semantics belong to the GenerationLedger implementation. */
final class MigrationGenerationGateCandidate {
    enum CommitStatus { COMMITTED, STALE_GENERATION, STALE_FENCE, ALREADY_COMMITTED }
    interface GenerationLedger {
        Snapshot readSnapshot() throws Exception;
        long reserveFence() throws Exception;
        CommitStatus commitIfCurrent(long expectedGeneration, long fence, String operationId, String sourceDigest) throws Exception;
    }
    interface DirectoryBoundGenerationLedger extends GenerationLedger {
        boolean isBoundTo(DirectoryFlockLockCandidate lock);
    }
    static final class Snapshot {
        final long generation, lastIssuedFence, lastCommittedFence;
        Snapshot(long generation, long lastIssuedFence, long lastCommittedFence) {
            if (generation < 0 || lastIssuedFence < 0 || lastCommittedFence < 0 || lastCommittedFence > lastIssuedFence)
                throw new IllegalArgumentException("invalid generation ledger snapshot");
            this.generation=generation; this.lastIssuedFence=lastIssuedFence; this.lastCommittedFence=lastCommittedFence;
        }
    }
    static final class Preview {
        final long sourceGeneration, fence;
        final String operationId, sourceDigest;
        private Preview(long generation,long fence,String operationId,String digest) {
            this.sourceGeneration=generation; this.fence=fence; this.operationId=operationId; this.sourceDigest=digest;
        }
    }
    private MigrationGenerationGateCandidate() {}
    private static void requireMatchingLock(DirectoryFlockLockCandidate lock, GenerationLedger ledger) {
        if (ledger instanceof DirectoryBoundGenerationLedger
                && !((DirectoryBoundGenerationLedger) ledger).isBoundTo(lock)) {
            throw new IllegalArgumentException("generation ledger and operation must share the exact directory lock instance");
        }
    }
    static Preview createPreview(DirectoryFlockLockCandidate lock, GenerationLedger ledger,
                                  String operationId, String sourceDigest) throws Exception {
        if(lock==null || ledger==null || operationId==null || !operationId.matches("[a-f0-9]{32}")
                || sourceDigest==null || !sourceDigest.matches("[a-f0-9]{64}"))
            throw new IllegalArgumentException("invalid preview input");
        requireMatchingLock(lock, ledger);
        lock.assertOpen();
        Snapshot snapshot=ledger.readSnapshot();
        long fence=ledger.reserveFence();
        if(fence<=snapshot.lastIssuedFence) throw new IllegalStateException("fence is not strictly increasing");
        return new Preview(snapshot.generation,fence,operationId,sourceDigest);
    }
    static CommitStatus commit(DirectoryFlockLockCandidate lock, GenerationLedger ledger,
                               Preview preview, boolean explicitlyConfirmed) throws Exception {
        if(lock==null || ledger==null || preview==null) throw new IllegalArgumentException("missing commit input");
        requireMatchingLock(lock, ledger);
        if(!explicitlyConfirmed) throw new SecurityException("explicit user confirmation is required");
        lock.assertOpen();
        CommitStatus status=ledger.commitIfCurrent(preview.sourceGeneration,preview.fence,preview.operationId,preview.sourceDigest);
        if(status==null) throw new IllegalStateException("ledger returned no commit status");
        return status;
    }
}
