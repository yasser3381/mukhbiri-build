package dz.mukhbiri.app;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.Arrays;

/**
 * Exploratory completion-marker contract for an exclusive-directory bundle.
 * This is validation-only and does not define or change the production backup format.
 */
final class ExclusiveDirectoryBundleProtocolCandidate {
    private static final int MAGIC = 0x4d474231; // MGB1
    private static final byte VERSION = 1;
    private static final int OPERATION_ID_BYTES = 32;
    private static final int DIGEST_BYTES = 32;
    private static final int MARKER_BYTES = 4 + 1 + OPERATION_ID_BYTES + 8 + DIGEST_BYTES;
    static final int MAX_PAYLOAD_BYTES = 27 * 1024 * 1024 + 1024;

    private ExclusiveDirectoryBundleProtocolCandidate() {}

    static byte[] createMarker(String operationId, byte[] payload) throws IOException {
        validateInputs(operationId, payload);
        byte[] id = operationId.getBytes(StandardCharsets.US_ASCII);
        byte[] digest = sha256(payload);
        try {
            ByteBuffer marker = ByteBuffer.allocate(MARKER_BYTES).order(ByteOrder.BIG_ENDIAN);
            marker.putInt(MAGIC);
            marker.put(VERSION);
            marker.put(id);
            marker.putLong(payload.length);
            marker.put(digest);
            return marker.array();
        } finally {
            Arrays.fill(digest, (byte) 0);
        }
    }

    static boolean validates(byte[] markerBytes, String expectedOperationId, byte[] payload) throws IOException {
        validateInputs(expectedOperationId, payload);
        if (markerBytes == null || markerBytes.length != MARKER_BYTES) return false;
        ByteBuffer marker = ByteBuffer.wrap(markerBytes).order(ByteOrder.BIG_ENDIAN);
        if (marker.getInt() != MAGIC || marker.get() != VERSION) return false;
        byte[] id = new byte[OPERATION_ID_BYTES];
        marker.get(id);
        byte[] expectedId = expectedOperationId.getBytes(StandardCharsets.US_ASCII);
        long storedLength = marker.getLong();
        byte[] storedDigest = new byte[DIGEST_BYTES];
        marker.get(storedDigest);
        byte[] actualDigest = sha256(payload);
        try {
            return MessageDigest.isEqual(id, expectedId)
                    && storedLength == payload.length
                    && MessageDigest.isEqual(storedDigest, actualDigest);
        } finally {
            Arrays.fill(id, (byte) 0);
            Arrays.fill(storedDigest, (byte) 0);
            Arrays.fill(actualDigest, (byte) 0);
        }
    }

    private static void validateInputs(String operationId, byte[] payload) throws IOException {
        if (operationId == null || !operationId.matches("[a-f0-9]{32}")
                || payload == null || payload.length < 1 || payload.length > MAX_PAYLOAD_BYTES) {
            throw new IOException("invalid bundle marker inputs");
        }
    }

    private static byte[] sha256(byte[] payload) throws IOException {
        try {
            return MessageDigest.getInstance("SHA-256").digest(payload);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IOException("SHA-256 unavailable", impossible);
        }
    }
}
