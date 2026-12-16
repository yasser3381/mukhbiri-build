package dz.mukhbiri.app;

import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileDescriptor;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Adapted-source verifier used by isolated validation.
 *
 * This verifies the existing encrypted artifact envelope with a supplied key.
 * It does not yet solve directory enumeration races; production use still
 * requires a pinned directory descriptor and descriptor-relative enumeration.
 */
final class BackupArtifactVerifier {
    private static final String APP_ID = "dz.mukhbiri.app";
    private static final String FORMAT = "mukhbiri-daily-report-migration-backup";
    private static final int VERSION = 1;
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int MAX_PLAIN_BYTES = 27 * 1024 * 1024;
    static final int MAX_STORED_BYTES = MAX_PLAIN_BYTES + 1024;
    private static final byte[] MAGIC =
        "MUKHBIRI-MIGRATION-BACKUP".getBytes(StandardCharsets.US_ASCII);
    private static final Pattern FILE_NAME = Pattern.compile(
        "daily-report-migration-([a-f0-9]{32})\\.mgbak");

    private BackupArtifactVerifier() {}

    static boolean isRestorable(File artifact, SecretKey key) throws Exception {
        if (artifact == null) throw new IllegalArgumentException("artifact is required");
        byte[] stored = readBoundedRegularFileNoFollow(artifact);
        try {
            return isRestorable(stored, artifact.getName(), key);
        } finally {
            Arrays.fill(stored, (byte) 0);
        }
    }

    static boolean isRestorable(byte[] stored, String artifactName, SecretKey key) throws Exception {
        if (stored == null || artifactName == null || key == null) {
            throw new IllegalArgumentException("stored bytes, artifact name and key are required");
        }
        Matcher matcher = FILE_NAME.matcher(artifactName);
        if (!matcher.matches()) throw new IllegalArgumentException("invalid backup artifact name");
        String operationId = matcher.group(1);
        byte[] plain = null;
        try {
            plain = decryptStored(stored, operationId, key);
            String envelopeText = decodeUtf8Strict(plain);
            validateEnvelope(envelopeText, operationId);
            return true;
        } finally {
            if (plain != null) Arrays.fill(plain, (byte) 0);
        }
    }

    static byte[] restoreSourceSnapshot(byte[] stored, String artifactName, SecretKey key) throws Exception {
        if (stored == null || artifactName == null || key == null) {
            throw new IllegalArgumentException("stored bytes, artifact name and key are required");
        }
        Matcher matcher = FILE_NAME.matcher(artifactName);
        if (!matcher.matches()) throw new IllegalArgumentException("invalid backup artifact name");
        String operationId = matcher.group(1);
        byte[] plain = null;
        byte[] source = null;
        try {
            plain = decryptStored(stored, operationId, key);
            String envelopeText = decodeUtf8Strict(plain);
            validateEnvelope(envelopeText, operationId);
            JSONObject envelope = new JSONObject(envelopeText);
            source = envelope.getString("sourceText").getBytes(StandardCharsets.UTF_8);
            if (source.length > 25 * 1024 * 1024) {
                throw new IllegalArgumentException("restored source snapshot exceeds size bound");
            }
            byte[] result = source;
            source = null;
            return result;
        } finally {
            if (plain != null) Arrays.fill(plain, (byte) 0);
            if (source != null) Arrays.fill(source, (byte) 0);
        }
    }

    private static byte[] readBoundedRegularFileNoFollow(File file) throws Exception {
        FileDescriptor descriptor = null;
        Exception primary = null;
        try {
            descriptor = Os.open(file.getAbsolutePath(),
                OsConstants.O_RDONLY | OsConstants.O_NOFOLLOW | OsConstants.O_CLOEXEC, 0);
            StructStat stat = Os.fstat(descriptor);
            if ((stat.st_mode & OsConstants.S_IFMT) != OsConstants.S_IFREG
                || stat.st_size < MAGIC.length + 1 + 16 + IV_BYTES + 16
                || stat.st_size > MAX_STORED_BYTES) {
                throw new IllegalArgumentException("invalid migration backup file metadata");
            }

            ByteArrayOutputStream output = new ByteArrayOutputStream((int) stat.st_size);
            byte[] buffer = new byte[8192];
            int total = 0;
            try {
                while (true) {
                    int count = Os.read(descriptor, buffer, 0, buffer.length);
                    if (count == 0) break;
                    if (count < 0 || total > MAX_STORED_BYTES - count) {
                        throw new IllegalArgumentException("migration backup exceeds size bound");
                    }
                    output.write(buffer, 0, count);
                    total += count;
                }
            } finally {
                Arrays.fill(buffer, (byte) 0);
            }
            if (total != stat.st_size) throw new IllegalArgumentException("migration backup length changed while reading");
            return output.toByteArray();
        } catch (Exception error) {
            primary = error;
            throw error;
        } finally {
            if (descriptor != null) {
                try {
                    Os.close(descriptor);
                } catch (Exception closeError) {
                    if (primary != null) primary.addSuppressed(closeError);
                    else throw closeError;
                }
            }
        }
    }

    private static byte[] decryptStored(byte[] stored, String operationId, SecretKey key) throws Exception {
        int header = MAGIC.length + 1 + 16 + IV_BYTES;
        if (stored == null || stored.length < header + 16 || stored.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("invalid encrypted backup length");
        }
        for (int i = 0; i < MAGIC.length; i++) {
            if (stored[i] != MAGIC[i]) throw new IllegalArgumentException("invalid backup magic");
        }
        if ((stored[MAGIC.length] & 0xff) != VERSION) {
            throw new IllegalArgumentException("unsupported backup version");
        }

        byte[] expectedId = hexToBytes(operationId);
        byte[] storedId = Arrays.copyOfRange(stored, MAGIC.length + 1, MAGIC.length + 17);
        byte[] iv = Arrays.copyOfRange(stored, MAGIC.length + 17, header);
        byte[] ciphertext = Arrays.copyOfRange(stored, header, stored.length);
        try {
            if (!MessageDigest.isEqual(storedId, expectedId)) {
                throw new IllegalArgumentException("operation ID mismatch");
            }
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            cipher.updateAAD(aad(operationId));
            return cipher.doFinal(ciphertext);
        } finally {
            Arrays.fill(expectedId, (byte) 0);
            Arrays.fill(storedId, (byte) 0);
            Arrays.fill(iv, (byte) 0);
            Arrays.fill(ciphertext, (byte) 0);
        }
    }

    private static String decodeUtf8Strict(byte[] bytes) throws CharacterCodingException {
        return StandardCharsets.UTF_8.newDecoder()
            .onMalformedInput(CodingErrorAction.REPORT)
            .onUnmappableCharacter(CodingErrorAction.REPORT)
            .decode(ByteBuffer.wrap(bytes)).toString();
    }

    private static void validateEnvelope(String text, String expectedOperationId) throws Exception {
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > MAX_PLAIN_BYTES) {
            throw new IllegalArgumentException("invalid migration backup size");
        }
        rejectDuplicateJsonKeys(text);
        JSONObject value = new JSONObject(text);
        Set<String> expectedKeys = new HashSet<>(Arrays.asList(
            "app", "format", "version", "operationId", "createdAt",
            "sourceEncoding", "sourceBytes", "sourceSha256", "sourceText", "envelopeSha256"));
        Set<String> actualKeys = new HashSet<>();
        Iterator<String> keyIterator = value.keys();
        while (keyIterator.hasNext()) actualKeys.add(keyIterator.next());
        if (!expectedKeys.equals(actualKeys)) throw new IllegalArgumentException("invalid envelope key set");

        String app = requireString(value, "app");
        String format = requireString(value, "format");
        Object versionValue = value.get("version");
        String operationId = requireString(value, "operationId");
        String createdAt = requireString(value, "createdAt");
        String sourceEncoding = requireString(value, "sourceEncoding");
        Object sourceBytesValue = value.get("sourceBytes");
        String sourceSha = requireString(value, "sourceSha256");
        String sourceText = requireString(value, "sourceText");
        String envelopeSha = requireString(value, "envelopeSha256");

        if (!"mukhbiri".equals(app) || !FORMAT.equals(format)
            || !isIntegerNumber(versionValue) || ((Number) versionValue).longValue() != VERSION
            || !operationId.matches("[a-f0-9]{32}") || !operationId.equals(expectedOperationId)
            || !isCanonicalTimestamp(createdAt) || !"utf-8".equals(sourceEncoding)
            || !isIntegerNumber(sourceBytesValue)
            || !sourceSha.matches("[a-f0-9]{64}") || !envelopeSha.matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("invalid migration backup envelope fields");
        }

        byte[] source = sourceText.getBytes(StandardCharsets.UTF_8);
        try {
            if (source.length > 25 * 1024 * 1024 || ((Number) sourceBytesValue).longValue() != source.length
                || !sourceSha.equals(hex(sha256(source)))) {
                throw new IllegalArgumentException("invalid source snapshot digest or size");
            }

            rejectDuplicateJsonKeys(sourceText);
            JSONObject state = new JSONObject(sourceText);
            if (!(state.opt("settings") instanceof JSONObject)
                || !(state.opt("reference") instanceof JSONObject)) {
                throw new IllegalArgumentException("invalid application state schema");
            }

            JSONObject unsigned = new JSONObject();
            unsigned.put("app", "mukhbiri");
            unsigned.put("format", FORMAT);
            unsigned.put("version", VERSION);
            unsigned.put("operationId", operationId);
            unsigned.put("createdAt", createdAt);
            unsigned.put("sourceEncoding", "utf-8");
            unsigned.put("sourceBytes", source.length);
            unsigned.put("sourceSha256", sourceSha);
            unsigned.put("sourceText", sourceText);
            String expectedEnvelopeSha = hex(sha256(unsigned.toString().getBytes(StandardCharsets.UTF_8)));
            if (!expectedEnvelopeSha.equals(envelopeSha)) {
                throw new IllegalArgumentException("invalid migration envelope digest");
            }
        } finally {
            Arrays.fill(source, (byte) 0);
        }
    }

    private static String requireString(JSONObject value, String key) throws JSONException {
        Object field = value.get(key);
        if (!(field instanceof String)) throw new IllegalArgumentException("invalid field type: " + key);
        return (String) field;
    }

    private static boolean isIntegerNumber(Object value) {
        return value instanceof Integer || value instanceof Long;
    }

    private static void rejectDuplicateJsonKeys(String json) throws Exception {
        JsonScanner scanner = new JsonScanner(json);
        scanner.parseDocument();
    }

    private static final class JsonScanner {
        private final String text;
        private int position;

        JsonScanner(String text) {
            this.text = text;
        }

        void parseDocument() throws Exception {
            parseValue();
            skipWhitespace();
            if (position != text.length()) fail("trailing JSON content");
        }

        private void parseValue() throws Exception {
            skipWhitespace();
            if (position >= text.length()) fail("missing JSON value");
            char current = text.charAt(position);
            if (current == '{') parseObject();
            else if (current == '[') parseArray();
            else if (current == '"') parseString();
            else if (current == 't') parseLiteral("true");
            else if (current == 'f') parseLiteral("false");
            else if (current == 'n') parseLiteral("null");
            else parseNumber();
        }

        private void parseObject() throws Exception {
            position++;
            skipWhitespace();
            Set<String> keys = new HashSet<>();
            if (consume('}')) return;
            while (true) {
                skipWhitespace();
                if (position >= text.length() || text.charAt(position) != '"') fail("object key must be a string");
                String key = parseString();
                if (!keys.add(key)) fail("duplicate JSON object key");
                skipWhitespace();
                require(':');
                parseValue();
                skipWhitespace();
                if (consume('}')) return;
                require(',');
            }
        }

        private void parseArray() throws Exception {
            position++;
            skipWhitespace();
            if (consume(']')) return;
            while (true) {
                parseValue();
                skipWhitespace();
                if (consume(']')) return;
                require(',');
            }
        }

        private String parseString() throws Exception {
            require('"');
            StringBuilder result = new StringBuilder();
            while (position < text.length()) {
                char c = text.charAt(position++);
                if (c == '"') return result.toString();
                if (c < 0x20) fail("unescaped control character");
                if (c != '\\') {
                    result.append(c);
                    continue;
                }
                if (position >= text.length()) fail("unterminated escape");
                char escape = text.charAt(position++);
                switch (escape) {
                    case '"': result.append('"'); break;
                    case '\\': result.append('\\'); break;
                    case '/': result.append('/'); break;
                    case 'b': result.append('\b'); break;
                    case 'f': result.append('\f'); break;
                    case 'n': result.append('\n'); break;
                    case 'r': result.append('\r'); break;
                    case 't': result.append('\t'); break;
                    case 'u':
                        if (position + 4 > text.length()) fail("truncated unicode escape");
                        int code = 0;
                        for (int i = 0; i < 4; i++) {
                            int digit = Character.digit(text.charAt(position++), 16);
                            if (digit < 0) fail("invalid unicode escape");
                            code = (code << 4) | digit;
                        }
                        result.append((char) code);
                        break;
                    default: fail("invalid string escape");
                }
            }
            fail("unterminated JSON string");
            return null;
        }

        private void parseNumber() throws Exception {
            int start = position;
            consume('-');
            if (consume('0')) {
                if (position < text.length() && Character.isDigit(text.charAt(position))) fail("leading zero");
            } else {
                if (position >= text.length() || text.charAt(position) < '1' || text.charAt(position) > '9') {
                    fail("invalid number");
                }
                while (position < text.length() && Character.isDigit(text.charAt(position))) position++;
            }
            if (consume('.')) {
                int fractionStart = position;
                while (position < text.length() && Character.isDigit(text.charAt(position))) position++;
                if (fractionStart == position) fail("invalid fraction");
            }
            if (position < text.length() && (text.charAt(position) == 'e' || text.charAt(position) == 'E')) {
                position++;
                if (position < text.length() && (text.charAt(position) == '+' || text.charAt(position) == '-')) position++;
                int exponentStart = position;
                while (position < text.length() && Character.isDigit(text.charAt(position))) position++;
                if (exponentStart == position) fail("invalid exponent");
            }
            if (start == position) fail("invalid number");
        }

        private void parseLiteral(String literal) throws Exception {
            if (!text.regionMatches(position, literal, 0, literal.length())) fail("invalid JSON literal");
            position += literal.length();
        }

        private void skipWhitespace() {
            while (position < text.length()) {
                char c = text.charAt(position);
                if (c == ' ' || c == '\n' || c == '\r' || c == '\t') position++;
                else break;
            }
        }

        private boolean consume(char expected) {
            if (position < text.length() && text.charAt(position) == expected) {
                position++;
                return true;
            }
            return false;
        }

        private void require(char expected) throws Exception {
            if (!consume(expected)) fail("expected JSON delimiter");
        }

        private void fail(String message) throws Exception {
            throw new IllegalArgumentException(message + " at JSON offset " + position);
        }
    }

    private static boolean isCanonicalTimestamp(String value) {
        if (value == null || !value.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z")) return false;
        java.text.SimpleDateFormat format = new java.text.SimpleDateFormat(
            "yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.ROOT);
        format.setLenient(false);
        format.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        java.text.ParsePosition position = new java.text.ParsePosition(0);
        java.util.Date parsed = format.parse(value, position);
        return parsed != null && position.getIndex() == value.length() && format.format(parsed).equals(value);
    }

    private static byte[] aad(String operationId) {
        return (APP_ID + "|migration-backup|v1|" + operationId).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] hexToBytes(String value) {
        byte[] out = new byte[value.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static byte[] sha256(byte[] value) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(value);
    }

    private static String hex(byte[] value) {
        StringBuilder out = new StringBuilder(value.length * 2);
        for (byte item : value) out.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return out.toString();
    }
}
