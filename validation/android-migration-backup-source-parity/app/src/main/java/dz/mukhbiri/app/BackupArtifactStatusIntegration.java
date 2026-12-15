package dz.mukhbiri.app;

import java.io.File;

import javax.crypto.SecretKey;

/**
 * Status-path adapter used by isolated validation.
 *
 * It deliberately delegates to the same cryptographic verifier used by the
 * read-path contract. It is not yet wired into the immutable source snapshot.
 */
final class BackupArtifactStatusIntegration {
    private BackupArtifactStatusIntegration() {}

    static BackupArtifactStatusClassifier.State classify(
        File directory, boolean keyUsable, SecretKey key) {
        return BackupArtifactStatusClassifier.classify(directory, keyUsable,
            artifact -> BackupArtifactVerifier.isRestorable(artifact, key));
    }
}
