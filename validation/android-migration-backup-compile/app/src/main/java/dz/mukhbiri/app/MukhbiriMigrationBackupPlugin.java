package dz.mukhbiri.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileDescriptor;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.nio.charset.StandardCharsets;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.security.Key;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.text.ParsePosition;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Dedicated encrypted, exclusive migration-backup storage.
 * It is isolated from the legacy application-state files and OwnerData prototype.
 */
@CapacitorPlugin(name = "MukhbiriMigrationBackup")
public class MukhbiriMigrationBackupPlugin extends Plugin {
    private static final String ROOT = "mukhbiri-migration-backups";
    private static final String KEY_ALIAS = "mukhbiri.daily-report.migration-backup.v1";
    private static final String APP_ID = "dz.mukhbiri.app";
    private static final String FORMAT = "mukhbiri-daily-report-migration-backup";
    private static final int VERSION = 1;
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int MAX_PLAIN_BYTES = 27 * 1024 * 1024;
    private static final int MAX_STORED_BYTES = MAX_PLAIN_BYTES + 1024;
    private static final byte[] MAGIC = "MUKHBIRI-MIGRATION-BACKUP".getBytes(StandardCharsets.US_ASCII);

    @PluginMethod
    public synchronized void status(PluginCall call) {
        if (!requireOwner(call)) return;
        try {
            File dir = backupDirectory();
            boolean files = containsBackupFiles(dir);
            KeyStore store = keyStore();
            boolean hasKey = store.containsAlias(keyAlias());
            boolean keyUsable = false;
            if (hasKey) {
                try { getExistingKey(); keyUsable = true; } catch (Exception ignored) { keyUsable = false; }
            }
            JSObject out = new JSObject();
            out.put("state", files && !keyUsable ? "RECOVERY_REQUIRED" : (files ? "BACKUPS_PRESENT" : "EMPTY"));
            out.put("hasKey", hasKey);
            out.put("keyUsable", keyUsable);
            out.put("integrationEnabled", false);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر التحقق من حالة نسخة الترحيل الاحتياطية.");
        }
    }

    @PluginMethod
    public synchronized void write(PluginCall call) {
        if (!requireOwner(call)) return;
        String text = call.getString("data");
        if (text == null) {
            call.reject("محتوى النسخة الاحتياطية غير صالح.");
            return;
        }
        try {
            checkedUtf8Length(text, MAX_PLAIN_BYTES);
        } catch (IllegalArgumentException tooLargeOrMalformed) {
            call.reject("محتوى النسخة الاحتياطية غير صالح أو يتجاوز الحد المسموح.");
            return;
        }
        byte[] plain = text.getBytes(StandardCharsets.UTF_8);
        byte[] stored = null;
        byte[] readBack = null;
        byte[] verifiedPlain = null;
        byte[] iv = null;
        try {
            JSONObject envelope = validateEnvelope(text, null);
            String operationId = envelope.getString("operationId");
            if (plain.length > MAX_PLAIN_BYTES) throw new IllegalArgumentException("backup too large");
            File dir = backupDirectory();
            SecretKey key = getOrCreateKey(dir);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            iv = cipher.getIV();
            if (iv == null || iv.length != IV_BYTES) throw new IllegalStateException("invalid AES-GCM IV");
            byte[] associatedData = aad(operationId);
            try {
                cipher.updateAAD(associatedData);
            } finally {
                Arrays.fill(associatedData, (byte) 0);
            }
            byte[] ciphertext = cipher.doFinal(plain);
            try {
                stored = encodeStored(operationId, iv, ciphertext);
            } finally {
                Arrays.fill(ciphertext, (byte) 0);
            }
            PublicationResult publication = writeExclusiveDurableAndReadBack(dir, operationId, stored);
            readBack = publication.readBack;
            if (!MessageDigest.isEqual(stored, readBack)) throw new IllegalStateException("stored bytes differ");
            verifiedPlain = decryptStored(readBack, operationId, key);
            if (!MessageDigest.isEqual(plain, verifiedPlain)) throw new IllegalStateException("read-back plaintext differs");
            validateEnvelope(decodeUtf8Strict(verifiedPlain), operationId);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("operationId", operationId);
            out.put("bytes", stored.length);
            out.put("verified", true);
            out.put("publication", "renameat2-noreplace+file-fsync+directory-fsync+read-back");
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر حفظ نسخة الترحيل المشفرة والتحقق منها؛ لم تُمس ملفات البيانات القديمة.");
        } finally {
            Arrays.fill(plain, (byte) 0);
            if (stored != null) Arrays.fill(stored, (byte) 0);
            if (readBack != null) Arrays.fill(readBack, (byte) 0);
            if (verifiedPlain != null) Arrays.fill(verifiedPlain, (byte) 0);
            if (iv != null) Arrays.fill(iv, (byte) 0);
        }
    }

    @PluginMethod
    public synchronized void read(PluginCall call) {
        if (!requireOwner(call)) return;
        String operationId = call.getString("operationId");
        if (!validOperationId(operationId)) {
            call.reject("معرّف عملية النسخ الاحتياطي غير صالح.");
            return;
        }
        byte[] stored = null;
        byte[] plain = null;
        try {
            File dir = backupDirectory();
            // Pin the trusted backup directory, then open the child relative to its
            // descriptor with O_NOFOLLOW. Avoid a path-based lstat/open TOCTOU window.
            try (NativeDirectoryOps.DirectoryHandle directory =
                    NativeDirectoryOps.openTrustedDirectory(dir.getAbsolutePath())) {
                stored = directory.readFile(fileName(operationId), MAX_STORED_BYTES);
            }
            SecretKey key = getExistingKey();
            plain = decryptStored(stored, operationId, key);
            String text = decodeUtf8Strict(plain);
            validateEnvelope(text, operationId);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("operationId", operationId);
            out.put("data", text);
            call.resolve(out);
        } catch (FileNotFoundException missing) {
            JSObject out = new JSObject();
            out.put("state", "BACKUP_NOT_FOUND");
            out.put("errorCode", "BACKUP_NOT_FOUND");
            call.reject("لا توجد نسخة احتياطية لهذه العملية بعد.", "BACKUP_NOT_FOUND", out);
        } catch (Exception error) {
            JSObject out = new JSObject();
            out.put("state", "RECOVERY_REQUIRED");
            out.put("errorCode", "BACKUP_READ_OR_KEY_FAILURE");
            call.reject("تعذّر فك تشفير نسخة الترحيل أو التحقق منها؛ احتُفظ بالملف دون تعديل.",
                "RECOVERY_REQUIRED", out);
        } finally {
            if (stored != null) Arrays.fill(stored, (byte) 0);
            if (plain != null) Arrays.fill(plain, (byte) 0);
        }
    }

    private boolean requireOwner(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي قبل استخدام نسخة الترحيل الاحتياطية.");
            return false;
        }
        return true;
    }

    private File backupDirectory() throws Exception {
        return ensureBackupDirectory(getContext().getFilesDir());
    }

    static File ensureBackupDirectory(File parent) throws Exception {
        if (parent == null || isSymbolicLink(parent) || !parent.isDirectory()) {
            throw new IllegalStateException("unsafe backup parent directory");
        }
        File dir = new File(parent, ROOT);
        try {
            Os.mkdir(dir.getAbsolutePath(), 0700);
        } catch (ErrnoException error) {
            if (error.errno != OsConstants.EEXIST) throw error;
        }
        if (isSymbolicLink(dir) || !dir.isDirectory()) {
            throw new IllegalStateException("unsafe backup directory");
        }
        // Always sync the parent, not only on the mkdir winner. If mkdir succeeded
        // but the first parent fsync failed, a later EEXIST retry must re-establish
        // the durability guarantee instead of silently treating the entry as durable.
        syncDirectory(parent);
        return dir;
    }

    private KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    private synchronized SecretKey getOrCreateKey(File dir) throws Exception {
        KeyStore store = keyStore();
        if (store.containsAlias(keyAlias())) {
            Key key = store.getKey(keyAlias(), null);
            if (!(key instanceof SecretKey)) throw new IllegalStateException("invalid migration backup key");
            return (SecretKey) key;
        }
        if (containsBackupFiles(dir)) {
            throw new IllegalStateException("RECOVERY_REQUIRED: backup files exist but the Keystore key is missing");
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(keyAlias(),
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
            .build();
        generator.init(spec);
        return generator.generateKey();
    }

    String keyAlias() { return KEY_ALIAS; }

    SecretKey getExistingKey() throws Exception {
        KeyStore store = keyStore();
        if (!store.containsAlias(keyAlias())) throw new IllegalStateException("RECOVERY_REQUIRED: migration key missing");
        Key key = store.getKey(keyAlias(), null);
        if (!(key instanceof SecretKey)) throw new IllegalStateException("RECOVERY_REQUIRED: invalid migration key");
        return (SecretKey) key;
    }

    /**
     * Count UTF-8 bytes without allocating an encoded copy. Reject malformed UTF-16
     * and stop as soon as the caller's byte budget is exceeded.
     */
    static int checkedUtf8Length(String value, int maxBytes) {
        if (value == null || maxBytes < 0) throw new IllegalArgumentException("invalid UTF-8 size input");
        long total = 0;
        for (int i = 0; i < value.length(); i++) {
            char current = value.charAt(i);
            if (current <= 0x7f) {
                total += 1;
            } else if (current <= 0x7ff) {
                total += 2;
            } else if (Character.isHighSurrogate(current)) {
                if (i + 1 >= value.length() || !Character.isLowSurrogate(value.charAt(i + 1))) {
                    throw new IllegalArgumentException("unpaired Unicode surrogate (high)");
                }
                i++;
                total += 4;
            } else if (Character.isLowSurrogate(current)) {
                throw new IllegalArgumentException("unpaired Unicode surrogate (low)");
            } else {
                total += 3;
            }
            if (total > maxBytes) throw new IllegalArgumentException("UTF-8 byte budget exceeded");
        }
        return (int) total;
    }

    /** Decode authenticated backup bytes without silently replacing malformed UTF-8. */
    static String decodeUtf8Strict(byte[] bytes) throws CharacterCodingException {
        return StandardCharsets.UTF_8.newDecoder()
                .onMalformedInput(CodingErrorAction.REPORT)
                .onUnmappableCharacter(CodingErrorAction.REPORT)
                .decode(ByteBuffer.wrap(bytes)).toString();
    }

    private static JSONObject validateEnvelope(String text, String expectedOperationId) throws Exception {
        if (text == null) throw new IllegalArgumentException("invalid migration backup size");
        checkedUtf8Length(text, MAX_PLAIN_BYTES);
        rejectDuplicateEnvelopeKeys(text);
        JSONObject value = new JSONObject(text);
        if (!text.equals(toJavaScriptCanonicalJson(value))) {
            throw new IllegalArgumentException("non-canonical migration backup envelope");
        }
        String[] requiredKeys = {"app", "format", "version", "operationId", "createdAt",
                "sourceEncoding", "sourceBytes", "sourceSha256", "sourceText", "envelopeSha256"};
        if (value.length() != requiredKeys.length) {
            throw new IllegalArgumentException("invalid migration backup key set");
        }
        for (String key : requiredKeys) {
            if (!value.has(key)) throw new IllegalArgumentException("missing migration backup field");
        }

        Object versionValue = value.opt("version");
        Object sourceBytesValue = value.opt("sourceBytes");
        if (!(versionValue instanceof Integer) || ((Integer) versionValue).intValue() != VERSION
            || !(sourceBytesValue instanceof Integer || sourceBytesValue instanceof Long)) {
            throw new IllegalArgumentException("invalid migration backup integer types");
        }
        long declaredSourceBytes = ((Number) sourceBytesValue).longValue();
        if (declaredSourceBytes < 0L) throw new IllegalArgumentException("invalid source byte count");

        Object appValue = value.opt("app");
        Object formatValue = value.opt("format");
        Object operationValue = value.opt("operationId");
        Object createdAtValue = value.opt("createdAt");
        Object encodingValue = value.opt("sourceEncoding");
        Object sourceTextValue = value.opt("sourceText");
        Object sourceShaValue = value.opt("sourceSha256");
        Object envelopeShaValue = value.opt("envelopeSha256");
        if (!(appValue instanceof String) || !(formatValue instanceof String)
            || !(operationValue instanceof String) || !(createdAtValue instanceof String)
            || !(encodingValue instanceof String) || !(sourceTextValue instanceof String)
            || !(sourceShaValue instanceof String) || !(envelopeShaValue instanceof String)) {
            throw new IllegalArgumentException("invalid migration backup field types");
        }
        String operationId = (String) operationValue;
        String sourceText = (String) sourceTextValue;
        String sourceSha = (String) sourceShaValue;
        String createdAt = (String) createdAtValue;
        if (!"mukhbiri".equals(appValue) || !FORMAT.equals(formatValue)
            || !validOperationId(operationId) || (expectedOperationId != null && !expectedOperationId.equals(operationId))
            || !"utf-8".equals(encodingValue) || !isCanonicalTimestamp(createdAt)
            || !sourceSha.matches("[a-f0-9]{64}") || !((String) envelopeShaValue).matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("invalid migration backup envelope");
        }
        int sourceUtf8Length = checkedUtf8Length(sourceText, 25 * 1024 * 1024);
        byte[] source = sourceText.getBytes(StandardCharsets.UTF_8);
        try {
            if (declaredSourceBytes != sourceUtf8Length || declaredSourceBytes != source.length
                || !sourceSha.equals(hex(sha256(source)))) {
                throw new IllegalArgumentException("invalid source snapshot digest");
            }
            JSONObject state = new JSONObject(sourceText);
            if (!(state.opt("settings") instanceof JSONObject) || !(state.opt("reference") instanceof JSONObject)) {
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
            String expectedEnvelopeSha = hex(sha256Utf8(toJavaScriptCanonicalJson(unsigned)));
            if (!expectedEnvelopeSha.equals(envelopeShaValue)) {
                throw new IllegalArgumentException("invalid migration envelope digest");
            }
        } finally {
            Arrays.fill(source, (byte) 0);
        }
        return value;
    }

    /** Match JSON.stringify escaping; Android JSONStringer additionally escapes forward slashes. */
    private static String toJavaScriptCanonicalJson(JSONObject value) {
        return value.toString().replace("\\/", "/");
    }

    /** Reject duplicate top-level envelope keys before JSONObject's last-value-wins parsing. */
    private static void rejectDuplicateEnvelopeKeys(String text) throws Exception {
        int index = skipJsonWhitespace(text, 0);
        if (index >= text.length() || text.charAt(index++) != '{') {
            throw new IllegalArgumentException("migration envelope root must be an object");
        }
        java.util.HashSet<String> seen = new java.util.HashSet<>();
        while (true) {
            index = skipJsonWhitespace(text, index);
            if (index >= text.length()) throw new IllegalArgumentException("truncated migration envelope");
            if (text.charAt(index) == '}') return;
            if (text.charAt(index) != '"') throw new IllegalArgumentException("invalid migration envelope key");
            int keyStart = index;
            index = jsonStringEnd(text, index);
            String key = (String) new org.json.JSONTokener(text.substring(keyStart, index)).nextValue();
            if (!seen.add(key)) throw new IllegalArgumentException("duplicate migration envelope key");
            index = skipJsonWhitespace(text, index);
            if (index >= text.length() || text.charAt(index++) != ':') {
                throw new IllegalArgumentException("invalid migration envelope separator");
            }
            index = skipJsonValue(text, index);
            index = skipJsonWhitespace(text, index);
            if (index >= text.length()) throw new IllegalArgumentException("truncated migration envelope");
            char delimiter = text.charAt(index++);
            if (delimiter == '}') return;
            if (delimiter != ',') throw new IllegalArgumentException("invalid migration envelope delimiter");
        }
    }

    private static int skipJsonWhitespace(String text, int index) {
        while (index < text.length()) {
            char c = text.charAt(index);
            if (c == ' ' || c == '\n' || c == '\r' || c == '\t') index++;
            else break;
        }
        return index;
    }

    private static int jsonStringEnd(String text, int start) {
        int index = start + 1;
        boolean escaped = false;
        while (index < text.length()) {
            char c = text.charAt(index++);
            if (escaped) escaped = false;
            else if (c == '\\') escaped = true;
            else if (c == '"') return index;
        }
        throw new IllegalArgumentException("unterminated JSON string");
    }

    private static int skipJsonValue(String text, int start) {
        int index = start;
        int depth = 0;
        boolean inString = false;
        boolean escaped = false;
        for (; index < text.length(); index++) {
            char c = text.charAt(index);
            if (inString) {
                if (escaped) escaped = false;
                else if (c == '\\') escaped = true;
                else if (c == '"') inString = false;
                continue;
            }
            if (c == '"') inString = true;
            else if (c == '{' || c == '[') depth++;
            else if (c == '}' || c == ']') {
                if (depth == 0) break;
                depth--;
            } else if (c == ',' && depth == 0) break;
        }
        if (inString || depth != 0 || index == start) {
            throw new IllegalArgumentException("invalid migration envelope value");
        }
        return index;
    }

    private static byte[] encodeStored(String operationId, byte[] iv, byte[] ciphertext) throws Exception {
        byte[] output = new byte[MAGIC.length + 1 + 16 + iv.length + ciphertext.length];
        byte[] operationIdBytes = hexToBytes(operationId);
        try {
            int offset = 0;
            System.arraycopy(MAGIC, 0, output, offset, MAGIC.length);
            offset += MAGIC.length;
            output[offset++] = (byte) VERSION;
            System.arraycopy(operationIdBytes, 0, output, offset, operationIdBytes.length);
            offset += operationIdBytes.length;
            System.arraycopy(iv, 0, output, offset, iv.length);
            offset += iv.length;
            System.arraycopy(ciphertext, 0, output, offset, ciphertext.length);
            return output;
        } finally {
            Arrays.fill(operationIdBytes, (byte) 0);
        }
    }

    static byte[] decryptStored(byte[] stored, String operationId, SecretKey key) throws Exception {
        int header = MAGIC.length + 1 + 16 + IV_BYTES;
        if (stored == null || stored.length < header + 16 || stored.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("invalid encrypted backup length");
        }
        for (int i = 0; i < MAGIC.length; i++) if (stored[i] != MAGIC[i]) throw new IllegalArgumentException("invalid backup magic");
        if ((stored[MAGIC.length] & 0xff) != VERSION) throw new IllegalArgumentException("unsupported backup version");
        byte[] storedId = Arrays.copyOfRange(stored, MAGIC.length + 1, MAGIC.length + 17);
        byte[] expectedId = hexToBytes(operationId);
        byte[] iv = null;
        byte[] ciphertext = null;
        try {
            if (!MessageDigest.isEqual(storedId, expectedId)) {
                throw new IllegalArgumentException("operation ID mismatch");
            }
            iv = Arrays.copyOfRange(stored, MAGIC.length + 17, header);
            ciphertext = Arrays.copyOfRange(stored, header, stored.length);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            byte[] associatedData = aad(operationId);
            try {
                cipher.updateAAD(associatedData);
            } finally {
                Arrays.fill(associatedData, (byte) 0);
            }
            return cipher.doFinal(ciphertext);
        } finally {
            Arrays.fill(storedId, (byte) 0);
            Arrays.fill(expectedId, (byte) 0);
            if (iv != null) Arrays.fill(iv, (byte) 0);
            if (ciphertext != null) Arrays.fill(ciphertext, (byte) 0);
        }
    }

    /**
     * Deterministic, one-shot I/O fault seam for this isolated validation copy only.
     * Production sources are not modified. Descriptor counters let instrumentation
     * assert that every descriptor opened by the publication path is closed.
     */
    static final class TestFaults {
        enum Point { FILE_FSYNC, FILE_CLOSE, DIRECTORY_FSYNC, READ_BACK }

        private static final java.util.concurrent.atomic.AtomicReference<Point> NEXT =
            new java.util.concurrent.atomic.AtomicReference<>();
        private static final java.util.concurrent.atomic.AtomicInteger OPENED =
            new java.util.concurrent.atomic.AtomicInteger();
        private static final java.util.concurrent.atomic.AtomicInteger CLOSED =
            new java.util.concurrent.atomic.AtomicInteger();
        private static final java.util.concurrent.atomic.AtomicInteger WRITE_CHUNK_LIMIT =
            new java.util.concurrent.atomic.AtomicInteger();
        private static final java.util.concurrent.atomic.AtomicInteger WRITE_CALLS =
            new java.util.concurrent.atomic.AtomicInteger();
        private static final java.util.concurrent.atomic.AtomicBoolean ZERO_NEXT_WRITE =
            new java.util.concurrent.atomic.AtomicBoolean();
        private static final java.util.concurrent.atomic.AtomicBoolean FAIL_NEXT_DIRECTORY_CLOSE =
            new java.util.concurrent.atomic.AtomicBoolean();

        static void failNext(Point point) { NEXT.set(point); }
        static void failNextDirectoryClose() { FAIL_NEXT_DIRECTORY_CLOSE.set(true); }
        static void setWriteChunkLimit(int limit) { WRITE_CHUNK_LIMIT.set(Math.max(0, limit)); }
        static void failNextWriteWithZero() { ZERO_NEXT_WRITE.set(true); }
        static int writeCalls() { return WRITE_CALLS.get(); }
        static void clear() {
            NEXT.set(null);
            WRITE_CHUNK_LIMIT.set(0);
            ZERO_NEXT_WRITE.set(false);
            FAIL_NEXT_DIRECTORY_CLOSE.set(false);
            WRITE_CALLS.set(0);
        }
        static int openedCount() { return OPENED.get(); }
        static int closedCount() { return CLOSED.get(); }

        private static void maybeFail(Point point) throws java.io.IOException {
            if (NEXT.compareAndSet(point, null)) {
                throw new java.io.IOException("injected migration backup failure: " + point);
            }
        }

        static FileDescriptor open(String path, int flags, int mode) throws Exception {
            FileDescriptor descriptor = Os.open(path, flags, mode);
            OPENED.incrementAndGet();
            return descriptor;
        }

        static void close(FileDescriptor descriptor) throws Exception {
            Os.close(descriptor);
            CLOSED.incrementAndGet();
        }

        static void closeDirectory(FileDescriptor descriptor) throws Exception {
            close(descriptor);
            if (FAIL_NEXT_DIRECTORY_CLOSE.compareAndSet(true, false)) {
                throw new java.io.IOException("injected migration backup failure: DIRECTORY_CLOSE");
            }
        }

        static int write(FileDescriptor descriptor, byte[] bytes, int offset, int length) throws Exception {
            WRITE_CALLS.incrementAndGet();
            if (ZERO_NEXT_WRITE.compareAndSet(true, false)) return 0;
            int limit = WRITE_CHUNK_LIMIT.get();
            int requested = limit > 0 ? Math.min(length, limit) : length;
            return Os.write(descriptor, bytes, offset, requested);
        }

        static void fsyncFile(FileDescriptor descriptor) throws Exception {
            maybeFail(Point.FILE_FSYNC);
            Os.fsync(descriptor);
        }

        static void closeFile(FileDescriptor descriptor) throws Exception {
            // Inject before close; the outer failure path must still close the live FD.
            maybeFail(Point.FILE_CLOSE);
            close(descriptor);
        }

        static void fsyncDirectory(FileDescriptor descriptor) throws Exception {
            maybeFail(Point.DIRECTORY_FSYNC);
            Os.fsync(descriptor);
        }

        static void beforeReadBack() throws Exception {
            maybeFail(Point.READ_BACK);
        }
    }

    static final class PublicationResult {
        final File target;
        final byte[] readBack;
        PublicationResult(File target, byte[] readBack) {
            this.target = target;
            this.readBack = readBack;
        }
    }

    // Test-only synchronization point used to simulate replacement of the directory path
    // after its descriptor has been opened. Production callers leave this null.
    private static volatile Runnable directoryOpenedHookForTest;
    static void setDirectoryOpenedHookForTest(Runnable hook) {
        directoryOpenedHookForTest = hook;
    }

    /**
     * Publishes and verifies through one pinned directory descriptor. The absolute path
     * is used only to open the trusted app-private anchor; all child operations are *at.
     */
    static PublicationResult writeExclusiveDurableAndReadBack(
            File dir, String operationId, byte[] bytes) throws Exception {
        if (!validOperationId(operationId) || bytes == null || bytes.length < 1
                || bytes.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("invalid exclusive backup write");
        }
        if (isSymbolicLink(dir) || !dir.isDirectory()) {
            throw new IllegalStateException("unsafe backup directory");
        }
        String targetName = fileName(operationId);
        String temporaryName = "." + targetName + "." + UUID.randomUUID() + ".tmp";
        File target = new File(dir, targetName);
        NativeDirectoryOps.DirectoryHandle directory =
                NativeDirectoryOps.openTrustedDirectory(dir.getAbsolutePath());
        boolean published = false;
        byte[] readBack = null;
        Exception primaryError = null;
        try {
            Runnable hook = directoryOpenedHookForTest;
            if (hook != null) hook.run();

            try (NativeDirectoryOps.FileHandle file = directory.createFile(temporaryName, 0600)) {
                file.writeFully(bytes);
                file.sync();
            }

            directory.renameNoReplace(temporaryName, targetName);
            published = true;
            directory.sync();
            TestFaults.beforeReadBack();
            readBack = directory.readFile(targetName, MAX_STORED_BYTES);
            if (readBack == null || !MessageDigest.isEqual(bytes, readBack)) {
                throw new IllegalStateException("descriptor-relative backup read-back mismatch");
            }

            PublicationResult result = new PublicationResult(target, readBack);
            readBack = null;
            return result;
        } catch (Exception error) {
            primaryError = error;
            if (!published) {
                try {
                    directory.unlinkFile(temporaryName);
                } catch (Exception cleanupError) {
                    // Preserve the primary publication failure while making cleanup failure observable.
                    error.addSuppressed(cleanupError);
                }
            }
            throw error;
        } finally {
            if (readBack != null) Arrays.fill(readBack, (byte) 0);
            try {
                directory.close();
            } catch (Exception closeError) {
                if (primaryError != null) {
                    // Do not let descriptor-close failure mask the publication/read-back failure.
                    primaryError.addSuppressed(closeError);
                } else {
                    throw closeError;
                }
            }
        }
    }

    static File writeExclusiveDurable(File dir, String operationId, byte[] bytes) throws Exception {
        if (!validOperationId(operationId) || bytes == null || bytes.length < 1 || bytes.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("invalid exclusive backup write");
        }
        if (isSymbolicLink(dir) || !dir.isDirectory()) throw new IllegalStateException("unsafe backup directory");
        File target = new File(dir, fileName(operationId));
        File temporary = new File(dir, "." + fileName(operationId) + "." + UUID.randomUUID() + ".tmp");
        FileDescriptor fd = null;
        boolean published = false;
        try {
            fd = TestFaults.open(temporary.getAbsolutePath(),
                OsConstants.O_WRONLY | OsConstants.O_CREAT | OsConstants.O_EXCL, 0600);
            int offset = 0;
            while (offset < bytes.length) {
                int count = TestFaults.write(fd, bytes, offset, bytes.length - offset);
                if (count <= 0) throw new IllegalStateException("short native backup write");
                offset += count;
            }
            TestFaults.fsyncFile(fd);
            TestFaults.closeFile(fd);
            fd = null;

            // RENAME_NOREPLACE performs the no-replace check atomically in the kernel.
            // Do not fall back to link() or rename(): Android SELinux may deny hard links,
            // while ordinary rename() is allowed to replace an existing target.
            int publishErrno = NativeRenameNoReplace.renameNoReplace(
                temporary.getAbsolutePath(), target.getAbsolutePath());
            if (publishErrno != 0) {
                throw new ErrnoException("renameat2(RENAME_NOREPLACE)", publishErrno);
            }
            published = true;
            syncDirectory(dir);

            TestFaults.beforeReadBack();
            byte[] readBack = readStoredFile(target);
            try {
                if (!MessageDigest.isEqual(bytes, readBack)) throw new IllegalStateException("native backup read-back mismatch");
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Exception error) {
            if (fd != null) {
                try { TestFaults.close(fd); } catch (Exception ignored) {}
            }
            if (!published) {
                try { Os.remove(temporary.getAbsolutePath()); } catch (Exception ignored) {}
            }
            throw error;
        }
    }

    static void syncDirectory(File dir) throws Exception {
        FileDescriptor directory = TestFaults.open(dir.getAbsolutePath(), OsConstants.O_RDONLY, 0);
        Exception primary = null;
        try {
            TestFaults.fsyncDirectory(directory);
        } catch (Exception error) {
            primary = error;
        }
        try {
            TestFaults.closeDirectory(directory);
        } catch (Exception closeError) {
            if (primary == null) primary = closeError;
            else primary.addSuppressed(closeError);
        }
        if (primary != null) throw primary;
    }

    private static byte[] readStoredFile(File file) throws Exception {
        if (isSymbolicLink(file) || !file.isFile() || file.length() < MAGIC.length + 1 + 16 + IV_BYTES + 16
            || file.length() > MAX_STORED_BYTES) throw new IllegalArgumentException("invalid migration backup file");
        FileInputStream input = new FileInputStream(file);
        ByteArrayOutputStream output = new ByteArrayOutputStream((int) file.length());
        byte[] buffer = new byte[8192];
        int total = 0;
        try {
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_STORED_BYTES) throw new IllegalArgumentException("migration backup too large");
                output.write(buffer, 0, count);
            }
        } finally {
            input.close();
            Arrays.fill(buffer, (byte) 0);
        }
        return output.toByteArray();
    }

    private static boolean containsBackupFiles(File dir) {
        File[] files = dir.listFiles();
        if (files == null) return false;
        for (File file : files) {
            if (file.isFile() && (file.getName().endsWith(".mgbak") || file.getName().endsWith(".tmp"))) return true;
        }
        return false;
    }

    private static boolean isSymbolicLink(File file) throws Exception {
        try {
            android.system.StructStat stat = Os.lstat(file.getAbsolutePath());
            return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK;
        } catch (ErrnoException error) {
            if (error.errno == OsConstants.ENOENT) return false;
            throw error;
        }
    }

    private static boolean hasUnpairedSurrogate(String value) {
        for (int i = 0; i < value.length(); i++) {
            char current = value.charAt(i);
            if (Character.isHighSurrogate(current)) {
                if (i + 1 >= value.length() || !Character.isLowSurrogate(value.charAt(i + 1))) return true;
                i++;
            } else if (Character.isLowSurrogate(current)) {
                return true;
            }
        }
        return false;
    }

    private static boolean isCanonicalTimestamp(String value) {
        if (value == null || !value.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z")) return false;
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        format.setLenient(false);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        ParsePosition position = new ParsePosition(0);
        Date parsed = format.parse(value, position);
        return parsed != null && position.getIndex() == value.length() && format.format(parsed).equals(value);
    }

    private static boolean validOperationId(String value) {
        return value != null && value.matches("[a-f0-9]{32}");
    }

    private static String fileName(String operationId) {
        return "daily-report-migration-" + operationId + ".mgbak";
    }

    static byte[] aad(String operationId) {
        return (APP_ID + "|migration-backup|v1|" + operationId).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] hexToBytes(String value) {
        byte[] out = new byte[value.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        return out;
    }

    private static byte[] sha256(byte[] value) throws Exception {
        return MessageDigest.getInstance("SHA-256").digest(value);
    }

    /** Hash canonical UTF-8 text while clearing its temporary encoded byte array. */
    static byte[] sha256Utf8(String value) throws Exception {
        byte[] encoded = value.getBytes(StandardCharsets.UTF_8);
        try {
            return sha256(encoded);
        } finally {
            Arrays.fill(encoded, (byte) 0);
        }
    }

    private static String hex(byte[] value) {
        StringBuilder out = new StringBuilder(value.length * 2);
        for (byte item : value) out.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return out.toString();
    }
}
