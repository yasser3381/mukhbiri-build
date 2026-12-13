package dz.mukhbiri.app;

import static org.junit.Assert.fail;

import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Parser-parity regression tests for the Android migration-backup envelope. */
@RunWith(AndroidJUnit4.class)
public final class MigrationBackupEnvelopeValidationInstrumentedTest {
    private static final String OPERATION_ID = "0123456789abcdef0123456789abcdef";
    private static final String CREATED_AT = "2026-12-13T00:00:00.000Z";
    private static final String SOURCE = "{\"settings\":{},\"reference\":{}}";

    @Test
    public void acceptsCanonicalGoldenEnvelope() throws Exception {
        validate(validEnvelope());
    }

    @Test
    public void rejectsUnknownEnvelopeField() throws Exception {
        JSONObject value = new JSONObject(validEnvelope());
        value.put("unexpected", true);
        assertRejected(value.toString());
    }

    @Test
    public void rejectsEachMissingRequiredEnvelopeField() throws Exception {
        String[] keys = {"app", "format", "version", "operationId", "createdAt",
                "sourceEncoding", "sourceBytes", "sourceSha256", "sourceText", "envelopeSha256"};
        for (String key : keys) {
            JSONObject value = new JSONObject(validEnvelope());
            value.remove(key);
            assertRejected(value.toString());
        }
    }

    @Test
    public void rejectsNonIntegerJsonTypesForVersion() throws Exception {
        assertRejected(replaceOnce(validEnvelope(), "\"version\":1", "\"version\":\"1\""));
        assertRejected(replaceOnce(validEnvelope(), "\"version\":1", "\"version\":1.0"));
        assertRejected(replaceOnce(validEnvelope(), "\"version\":1", "\"version\":true"));
        assertRejected(replaceOnce(validEnvelope(), "\"version\":1", "\"version\":null"));
    }

    @Test
    public void rejectsNonIntegerJsonTypesForSourceBytes() throws Exception {
        String valid = validEnvelope();
        String needle = "\"sourceBytes\":" + SOURCE.getBytes(StandardCharsets.UTF_8).length;
        assertRejected(replaceOnce(valid, needle, "\"sourceBytes\":\""+SOURCE.getBytes(StandardCharsets.UTF_8).length+"\""));
        assertRejected(replaceOnce(valid, needle, "\"sourceBytes\":"+SOURCE.getBytes(StandardCharsets.UTF_8).length+".0"));
        assertRejected(replaceOnce(valid, needle, "\"sourceBytes\":true"));
        assertRejected(replaceOnce(valid, needle, "\"sourceBytes\":null"));
    }

    @Test
    public void rejectsDuplicateEnvelopeKeys() throws Exception {
        String valid = validEnvelope();
        assertRejected(replaceOnce(valid, "\"app\":\"mukhbiri\"",
                "\"app\":\"mukhbiri\",\"app\":\"mukhbiri\""));
    }

    @Test
    public void rejectsNonCanonicalWhitespaceAndFormatting() throws Exception {
        String valid = validEnvelope();
        assertRejected(" " + valid);
        assertRejected(new JSONObject(valid).toString(2));
    }

    private static void validate(String envelope) throws Exception {
        Method method = MukhbiriMigrationBackupPlugin.class
                .getDeclaredMethod("validateEnvelope", String.class, String.class);
        method.setAccessible(true);
        try {
            method.invoke(null, envelope, null);
        } catch (java.lang.reflect.InvocationTargetException error) {
            Throwable cause = error.getCause();
            if (cause instanceof Exception) throw (Exception) cause;
            throw error;
        }
    }

    private static void assertRejected(String envelope) throws Exception {
        try {
            validate(envelope);
            fail("malformed or non-canonical envelope must be rejected");
        } catch (IllegalArgumentException expected) {
            // Expected fail-closed parser behavior.
        }
    }

    private static String validEnvelope() throws Exception {
        byte[] source = SOURCE.getBytes(StandardCharsets.UTF_8);
        String sourceSha = hex(MessageDigest.getInstance("SHA-256").digest(source));
        JSONObject unsigned = new JSONObject();
        unsigned.put("app", "mukhbiri");
        unsigned.put("format", "mukhbiri-daily-report-migration-backup");
        unsigned.put("version", 1);
        unsigned.put("operationId", OPERATION_ID);
        unsigned.put("createdAt", CREATED_AT);
        unsigned.put("sourceEncoding", "utf-8");
        unsigned.put("sourceBytes", source.length);
        unsigned.put("sourceSha256", sourceSha);
        unsigned.put("sourceText", SOURCE);
        String envelopeSha = hex(MessageDigest.getInstance("SHA-256")
                .digest(unsigned.toString().getBytes(StandardCharsets.UTF_8)));
        unsigned.put("envelopeSha256", envelopeSha);
        return unsigned.toString();
    }

    private static String replaceOnce(String value, String from, String to) {
        int at = value.indexOf(from);
        if (at < 0) throw new AssertionError("fixture token not found: " + from);
        return value.substring(0, at) + to + value.substring(at + from.length());
    }

    private static String hex(byte[] bytes) {
        StringBuilder out = new StringBuilder(bytes.length * 2);
        for (byte value : bytes) out.append(String.format(java.util.Locale.ROOT, "%02x", value & 0xff));
        return out.toString();
    }
}
