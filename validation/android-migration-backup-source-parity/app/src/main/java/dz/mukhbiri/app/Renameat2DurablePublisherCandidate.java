package dz.mukhbiri.app;

import java.io.File;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.UUID;

/** Validation-only candidate: durable no-replace publication via renameat2. */
final class Renameat2DurablePublisherCandidate {
    private Renameat2DurablePublisherCandidate() {}

    private static byte[] readFile(File file) throws Exception {\n        try (FileInputStream input = new FileInputStream(file);\n             ByteArrayOutputStream output = new ByteArrayOutputStream((int) file.length())) {\n            byte[] buffer = new byte[8192];\n            int count;\n            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);\n            Arrays.fill(buffer, (byte) 0);\n            return output.toByteArray();\n        }\n    }\n\n    static File writeExclusiveDurable(File directory, String operationId, byte[] bytes) throws Exception {
        if (directory == null || operationId == null || !operationId.matches("[a-f0-9]{32}")
                || bytes == null || bytes.length == 0) {
            throw new IllegalArgumentException("invalid candidate publication input");
        }
        if (!directory.isDirectory() || MukhbiriMigrationBackupPlugin.isSymbolicLink(directory)) {
            throw new IllegalStateException("unsafe candidate directory");
        }
        String targetName = "daily-report-migration-" + operationId + ".mgbak";
        String temporaryName = "." + targetName + "." + UUID.randomUUID() + ".tmp";
        File target = new File(directory, targetName);
        int directoryFd = NoReplacePublicationProbe.openDirectory(directory.getAbsolutePath());
        if (directoryFd < 0) throw new java.io.IOException("open directory errno=" + (-directoryFd));
        boolean published = false;
        boolean tempMayExist = false;
        try {
            int createError = NoReplacePublicationProbe.createAndSync(directoryFd, temporaryName, bytes);
            if (createError != 0) throw new java.io.IOException("create/write/fsync temp errno=" + createError);
            tempMayExist = true;
            int publishError = NoReplacePublicationProbe.renameNoReplace(directoryFd, temporaryName, targetName);
            if (publishError != 0) throw new java.io.IOException("renameat2 no-replace errno=" + publishError);
            published = true;
            tempMayExist = false;
            int directorySyncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
            if (directorySyncError != 0) throw new java.io.IOException("directory fsync after publish errno=" + directorySyncError);
            byte[] readBack = readFile(target);
            try {
                if (!MessageDigest.isEqual(bytes, readBack)) throw new java.io.IOException("candidate read-back mismatch");
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Exception error) {
            if (tempMayExist) {
                int unlinkError = NoReplacePublicationProbe.unlinkAt(directoryFd, temporaryName);
                if (unlinkError != 0 && unlinkError != 2) error.addSuppressed(new java.io.IOException("temp cleanup errno=" + unlinkError));
                else {
                    int cleanupSyncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
                    if (cleanupSyncError != 0) error.addSuppressed(new java.io.IOException("directory fsync after cleanup errno=" + cleanupSyncError));
                }
            }
            throw error;
        } finally {
            int closeError = NoReplacePublicationProbe.closeDirectory(directoryFd);
            if (closeError != 0) throw new java.io.IOException("close directory descriptor errno=" + closeError);
        }
    }
}
