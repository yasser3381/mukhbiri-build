package dz.mukhbiri.app;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.Key;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.text.ParsePosition;
import java.text.SimpleDateFormat;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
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
    private static final String FENCE_FILE = "daily-report-migration.fence";
    private static final Map<String, DirectoryFlockLockCandidate> heldLocks = new HashMap<>();
    /** The registered backup plugin is the sole owner of lock handles and session generations. */
    static String acquireSharedLock(Context context) throws Exception {
        long generation = MukhbiriOwnerSession.activeGeneration();
        if (generation < 0L) throw new IllegalStateException("owner session is not active");
        File directory = new File(context.getFilesDir(), ROOT);
        if (!directory.exists() && !directory.mkdirs()) {
            throw new java.io.IOException("unable to create private migration backup directory");
        }
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(directory, generation);
        String token = UUID.randomUUID().toString().replace("-", "");
        synchronized (heldLocks) {
            if (MukhbiriOwnerSession.activeGeneration() != generation) {
                try { lock.close(); } catch (Exception ignored) { }
                throw new IllegalStateException("owner session changed while acquiring migration lock");
            }
            heldLocks.put(token, lock);
        }
        return token;
    }

    static DirectoryFlockLockCandidate requireLock(String token) {
        if (token == null || !token.matches("[a-f0-9]{32}")) return null;
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) { lock = heldLocks.get(token); }
        if (lock == null) return null;
        try { lock.assertCurrent(); return lock; }
        catch (Exception error) { return null; }
    }

    static void assertSharedLock(String token) throws Exception {
        DirectoryFlockLockCandidate lock = requireLock(token);
        if (lock == null) throw new java.io.IOException("shared migration lock is absent, expired, or stale");
        synchronized (lock) { lock.assertCurrent(); }
    }

    static boolean releaseSharedLock(String token) throws Exception {
        if (token == null || !token.matches("[a-f0-9]{32}")) return false;
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) {
            lock = heldLocks.remove(token);
        }
        if (lock == null) return false;
        synchronized (lock) { lock.close(); }
        return true;
    }

    @PluginMethod
    public void acquireLock(PluginCall call) {
        if (!requireOwner(call)) return;
        try {
            String token = acquireSharedLock(getContext());
            JSObject out = new JSObject(); out.put("ok", true); out.put("token", token); call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر الحصول على قفل ترحيل مشترك؛ لم تتغير البيانات.");
        }
    }

    @PluginMethod
    public void assertLock(PluginCall call) {
        if (!requireOwner(call)) return;
        try {
            assertSharedLock(call.getString("token"));
            JSObject out = new JSObject(); out.put("ok", true); call.resolve(out);
        } catch (Exception error) {
            call.reject("فُقد قفل الترحيل أو انتهت صلاحيته؛ أُوقفت العملية.");
        }
    }

    @PluginMethod
    public void releaseLock(PluginCall call) {
        try {
            boolean released = releaseSharedLock(call.getString("token"));
            JSObject out = new JSObject(); out.put("released", released); call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر تأكيد تحرير قفل الترحيل.");
        }
    }

    @PluginMethod
    public void reserveFence(PluginCall call) {
        if (!requireOwner(call)) return;
        try { call.resolve(reserveFenceShared(getContext(), call.getString("token"))); }
        catch (Exception error) { call.reject("تعذّر حجز رقم fencing دائم؛ أُوقفت عملية الترحيل."); }
    }

    static JSObject reserveFenceShared(Context context, String token) throws Exception {
        DirectoryFlockLockCandidate lock = requireMigrationLock(token);
        synchronized (lock) {
            lock.assertCurrent();
            long current = 0L;
            boolean found = false;
            for (String name : PinnedMigrationBackupFiles.list(lock)) {
                if (FENCE_FILE.equals(name)) { found = true; break; }
            }
            if (found) {
                byte[] currentBytes = PinnedMigrationBackupFiles.read(lock, FENCE_FILE, 32);
                try {
                    String value = new String(currentBytes, StandardCharsets.US_ASCII);
                    if (!value.matches("0|[1-9][0-9]*")) throw new IllegalStateException("fence corrupt");
                    current = Long.parseLong(value);
                } finally {
                    Arrays.fill(currentBytes, (byte) 0);
                }
            }
            if (current >= 9007199254740991L) throw new IllegalStateException("fence exhausted");
            long next = current + 1L;
            byte[] nextBytes = Long.toString(next).getBytes(StandardCharsets.US_ASCII);
            try {
                PinnedMigrationBackupFiles.replaceAtomically(lock, FENCE_FILE, nextBytes, 32);
                lock.assertCurrent();
            } finally {
                Arrays.fill(nextBytes, (byte) 0);
            }
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("fence", next);
            return out;
        }
    }

    private static DirectoryFlockLockCandidate requireMigrationLock(String token) throws Exception {
        DirectoryFlockLockCandidate lock = requireLock(token);
        if (lock == null) throw new IllegalStateException("shared migration lock is absent or stale");
        lock.assertCurrent();
        return lock;
    }

    private boolean requireMigrationLockCall(PluginCall call) {
        try {
            requireMigrationLock(call.getString("lockToken"));
            return true;
        } catch (Exception error) {
            call.reject("قفل الترحيل غير صالح أو غير موجود؛ لم تُنفذ العملية.", "LOCK_REQUIRED");
            return false;
        }
    }

    @PluginMethod
    public synchronized void status(PluginCall call) {
        if (!requireOwner(call)) return;
        if (!requireMigrationLockCall(call)) return;
        try {
            DirectoryFlockLockCandidate lock = requireMigrationLock(call.getString("lockToken"));
            boolean files = PinnedMigrationBackupFiles.containsBackupFiles(lock);
            KeyStore store = keyStore();
            boolean hasKey = store.containsAlias(KEY_ALIAS);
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
        if (!requireMigrationLockCall(call)) return;
        String text = call.getString("data");
        if (text == null) {
            call.reject("محتوى النسخة الاحتياطية غير صالح.");
            return;
        }
        byte[] plain = text.getBytes(StandardCharsets.UTF_8);
        byte[] stored = null;
        byte[] readBack = null;
        byte[] verifiedPlain = null;
        try {
            JSONObject envelope = validateEnvelope(text, null);
            String operationId = envelope.getString("operationId");
            if (plain.length > MAX_PLAIN_BYTES) throw new IllegalArgumentException("backup too large");
            DirectoryFlockLockCandidate lock = requireMigrationLock(call.getString("lockToken"));
            SecretKey key = getOrCreateKey(lock);
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            byte[] iv = cipher.getIV();
            if (iv == null || iv.length != IV_BYTES) throw new IllegalStateException("invalid AES-GCM IV");
            cipher.updateAAD(aad(operationId));
            byte[] ciphertext = cipher.doFinal(plain);
            try {
                stored = encodeStored(operationId, iv, ciphertext);
            } finally {
                Arrays.fill(ciphertext, (byte) 0);
            }
            PinnedMigrationBackupFiles.publishNoReplace(lock, fileName(operationId), stored, MAX_STORED_BYTES);
            readBack = PinnedMigrationBackupFiles.read(lock, fileName(operationId), MAX_STORED_BYTES);
            if (!MessageDigest.isEqual(stored, readBack)) throw new IllegalStateException("stored bytes differ");
            verifiedPlain = decryptStored(readBack, operationId, key);
            if (!MessageDigest.isEqual(plain, verifiedPlain)) throw new IllegalStateException("read-back plaintext differs");
            validateEnvelope(new String(verifiedPlain, StandardCharsets.UTF_8), operationId);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("operationId", operationId);
            out.put("bytes", stored.length);
            out.put("verified", true);
            out.put("publication", "renameat2-noreplace+file-fsync+directory-fsync+read-back");
            call.resolve(out);
        } catch (Exception error) {
            android.util.Log.e("MigrationBackupCandidate", "Encrypted backup publication failed", error);
            String detail = error.getMessage() == null ? error.getClass().getSimpleName() : error.getClass().getSimpleName() + ": " + error.getMessage();
            call.reject("تعذّر حفظ نسخة الترحيل المشفرة والتحقق منها؛ لم تُمس ملفات البيانات القديمة. السبب: " + detail, "BACKUP_WRITE_FAILED");
        } finally {
            Arrays.fill(plain, (byte) 0);
            if (stored != null) Arrays.fill(stored, (byte) 0);
            if (readBack != null) Arrays.fill(readBack, (byte) 0);
            if (verifiedPlain != null) Arrays.fill(verifiedPlain, (byte) 0);
        }
    }

    @PluginMethod
    public synchronized void read(PluginCall call) {
        if (!requireOwner(call)) return;
        if (!requireMigrationLockCall(call)) return;
        String operationId = call.getString("operationId");
        if (!validOperationId(operationId)) {
            call.reject("معرّف عملية النسخ الاحتياطي غير صالح.");
            return;
        }
        byte[] stored = null;
        byte[] plain = null;
        try {
            DirectoryFlockLockCandidate lock = requireMigrationLock(call.getString("lockToken"));
            boolean found = false;
            for (String name : PinnedMigrationBackupFiles.list(lock)) {
                if (fileName(operationId).equals(name)) { found = true; break; }
            }
            if (!found) {
                JSObject missing = new JSObject();
                missing.put("state", "NOT_FOUND");
                missing.put("errorCode", "BACKUP_NOT_FOUND");
                call.reject("لا توجد نسخة ترحيل محفوظة لهذا المعرّف.", "BACKUP_NOT_FOUND", missing);
                return;
            }
            stored = PinnedMigrationBackupFiles.read(lock, fileName(operationId), MAX_STORED_BYTES);
            SecretKey key = getExistingKey();
            plain = decryptStored(stored, operationId, key);
            String text = new String(plain, StandardCharsets.UTF_8);
            validateEnvelope(text, operationId);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("operationId", operationId);
            out.put("data", text);
            call.resolve(out);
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

    @Override
    protected void handleOnDestroy() {
        Map<String, DirectoryFlockLockCandidate> toClose;
        synchronized (heldLocks) {
            toClose = new HashMap<>(heldLocks);
            heldLocks.clear();
        }
        for (Map.Entry<String, DirectoryFlockLockCandidate> entry : toClose.entrySet()) {
            try { entry.getValue().close(); }
            catch (Exception error) {
                Log.e("MigrationBackup", "Failed to release native migration lock during plugin destruction", error);
            }
        }
        super.handleOnDestroy();
    }

    private boolean requireOwner(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي قبل استخدام نسخة الترحيل الاحتياطية.");
            return false;
        }
        return true;
    }

    private KeyStore keyStore() throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        return store;
    }

    private synchronized SecretKey getOrCreateKey(DirectoryFlockLockCandidate lock) throws Exception {
        KeyStore store = keyStore();
        if (store.containsAlias(KEY_ALIAS)) {
            Key key = store.getKey(KEY_ALIAS, null);
            if (!(key instanceof SecretKey)) throw new IllegalStateException("invalid migration backup key");
            return (SecretKey) key;
        }
        if (PinnedMigrationBackupFiles.containsBackupFiles(lock)) {
            throw new IllegalStateException("RECOVERY_REQUIRED: backup files exist but the Keystore key is missing");
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setRandomizedEncryptionRequired(true)
            .setKeySize(256)
            .build();
        generator.init(spec);
        return generator.generateKey();
    }

    private SecretKey getExistingKey() throws Exception {
        KeyStore store = keyStore();
        if (!store.containsAlias(KEY_ALIAS)) throw new IllegalStateException("RECOVERY_REQUIRED: migration key missing");
        Key key = store.getKey(KEY_ALIAS, null);
        if (!(key instanceof SecretKey)) throw new IllegalStateException("RECOVERY_REQUIRED: invalid migration key");
        return (SecretKey) key;
    }

    private static JSONObject validateEnvelope(String text, String expectedOperationId) throws Exception {
        if (text == null || text.getBytes(StandardCharsets.UTF_8).length > MAX_PLAIN_BYTES) {
            throw new IllegalArgumentException("invalid migration backup size");
        }
        JSONObject value = new JSONObject(text);
        String operationId = value.optString("operationId", "");
        String sourceText = value.optString("sourceText", null);
        String sourceSha = value.optString("sourceSha256", "");
        String createdAt = value.optString("createdAt", "");
        if (!"mukhbiri".equals(value.optString("app")) || !FORMAT.equals(value.optString("format"))
            || value.optInt("version", -1) != VERSION
            || !validOperationId(operationId) || (expectedOperationId != null && !expectedOperationId.equals(operationId))
            || !"utf-8".equals(value.optString("sourceEncoding")) || sourceText == null
            || !isCanonicalTimestamp(createdAt)
            || !sourceSha.matches("[a-f0-9]{64}") || !value.optString("envelopeSha256", "").matches("[a-f0-9]{64}")) {
            throw new IllegalArgumentException("invalid migration backup envelope");
        }
        byte[] source = sourceText.getBytes(StandardCharsets.UTF_8);
        if (source.length > 25 * 1024 * 1024 || value.optLong("sourceBytes", -1) != source.length
            || !sourceSha.equals(hex(sha256(source)))) {
            Arrays.fill(source, (byte) 0);
            throw new IllegalArgumentException("invalid source snapshot digest");
        }
        try {
            JSONObject state = new JSONObject(sourceText);
            if (!(state.opt("settings") instanceof JSONObject) || !(state.opt("reference") instanceof JSONObject)) {
                throw new IllegalArgumentException("invalid application state schema");
            }
            String expectedEnvelopeSha = canonicalEnvelopeDigest(operationId, createdAt, source.length, sourceSha, sourceText);
            String actualEnvelopeSha = value.optString("envelopeSha256");
            if (!expectedEnvelopeSha.equals(actualEnvelopeSha)) {
                throw new IllegalArgumentException("invalid migration envelope digest expected=" + expectedEnvelopeSha + " actual=" + actualEnvelopeSha);
            }
        } finally {
            Arrays.fill(source, (byte) 0);
        }
        return value;
    }

    private static String canonicalEnvelopeDigest(String operationId, String createdAt, int sourceBytes, String sourceSha, String sourceText) throws Exception {
        MessageDigest digest = MessageDigest.getInstance("SHA-256");
        updateCanonicalAscii(digest, "{\"app\":\"mukhbiri\",\"format\":");
        updateCanonicalJsonString(digest, FORMAT);
        updateCanonicalAscii(digest, ",\"version\":" + VERSION + ",\"operationId\":");
        updateCanonicalJsonString(digest, operationId);
        updateCanonicalAscii(digest, ",\"createdAt\":");
        updateCanonicalJsonString(digest, createdAt);
        updateCanonicalAscii(digest, ",\"sourceEncoding\":\"utf-8\",\"sourceBytes\":" + sourceBytes + ",\"sourceSha256\":");
        updateCanonicalJsonString(digest, sourceSha);
        updateCanonicalAscii(digest, ",\"sourceText\":");
        updateCanonicalJsonString(digest, sourceText);
        updateCanonicalAscii(digest, "}");
        return hex(digest.digest());
    }

    private static void updateCanonicalAscii(MessageDigest digest, String value) {
        digest.update(value.getBytes(StandardCharsets.US_ASCII));
    }

    // Mirrors ECMAScript JSON.stringify string escaping without allocating a second
    // copy of the full source snapshot; this keeps the digest stable across runtimes.
    private static void updateCanonicalJsonString(MessageDigest digest, String value) throws Exception {
        digest.update((byte) '"');
        StringBuilder chunk = new StringBuilder(4096);
        for (int i = 0; i < value.length(); i++) {
            char c = value.charAt(i);
            switch (c) {
                case '"': chunk.append("\\\""); break;
                case '\\': chunk.append("\\\\"); break;
                case '\b': chunk.append("\\b"); break;
                case '\f': chunk.append("\\f"); break;
                case '\n': chunk.append("\\n"); break;
                case '\r': chunk.append("\\r"); break;
                case '\t': chunk.append("\\t"); break;
                default:
                    if (c < 0x20) {
                        appendCanonicalUnicodeEscape(chunk, c);
                    } else if (Character.isHighSurrogate(c)) {
                        if (i + 1 < value.length() && Character.isLowSurrogate(value.charAt(i + 1))) {
                            chunk.append(c).append(value.charAt(++i));
                        } else {
                            appendCanonicalUnicodeEscape(chunk, c);
                        }
                    } else if (Character.isLowSurrogate(c)) {
                        appendCanonicalUnicodeEscape(chunk, c);
                    } else {
                        chunk.append(c);
                    }
                    break;
            }
            if (chunk.length() >= 4096) {
                digest.update(chunk.toString().getBytes(StandardCharsets.UTF_8));
                chunk.setLength(0);
            }
        }
        if (chunk.length() > 0) digest.update(chunk.toString().getBytes(StandardCharsets.UTF_8));
        digest.update((byte) '"');
    }

    private static void appendCanonicalUnicodeEscape(StringBuilder out, char value) {
        final String hexDigits = "0123456789abcdef";
        out.append("\\u");
        out.append(hexDigits.charAt((value >> 12) & 0x0f));
        out.append(hexDigits.charAt((value >> 8) & 0x0f));
        out.append(hexDigits.charAt((value >> 4) & 0x0f));
        out.append(hexDigits.charAt(value & 0x0f));
    }

    private static byte[] encodeStored(String operationId, byte[] iv, byte[] ciphertext) throws Exception {
        ByteArrayOutputStream output = new ByteArrayOutputStream(MAGIC.length + 1 + 16 + IV_BYTES + ciphertext.length);
        output.write(MAGIC);
        output.write(VERSION);
        output.write(hexToBytes(operationId));
        output.write(iv);
        output.write(ciphertext);
        return output.toByteArray();
    }

    private static byte[] decryptStored(byte[] stored, String operationId, SecretKey key) throws Exception {
        int header = MAGIC.length + 1 + 16 + IV_BYTES;
        if (stored == null || stored.length < header + 16 || stored.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("invalid encrypted backup length");
        }
        for (int i = 0; i < MAGIC.length; i++) if (stored[i] != MAGIC[i]) throw new IllegalArgumentException("invalid backup magic");
        if ((stored[MAGIC.length] & 0xff) != VERSION) throw new IllegalArgumentException("unsupported backup version");
        byte[] storedId = Arrays.copyOfRange(stored, MAGIC.length + 1, MAGIC.length + 17);
        if (!MessageDigest.isEqual(storedId, hexToBytes(operationId))) throw new IllegalArgumentException("operation ID mismatch");
        byte[] iv = Arrays.copyOfRange(stored, MAGIC.length + 17, header);
        byte[] ciphertext = Arrays.copyOfRange(stored, header, stored.length);
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(TAG_BITS, iv));
            cipher.updateAAD(aad(operationId));
            return cipher.doFinal(ciphertext);
        } finally {
            Arrays.fill(storedId, (byte) 0);
            Arrays.fill(iv, (byte) 0);
            Arrays.fill(ciphertext, (byte) 0);
        }
    }

    static File writeExclusiveDurable(File dir, String operationId, byte[] bytes) throws Exception {
        if (!validOperationId(operationId) || bytes == null || bytes.length < 1 || bytes.length > MAX_STORED_BYTES) {
            throw new IllegalArgumentException("invalid exclusive backup write");
        }
        if (isSymbolicLink(dir) || !dir.isDirectory()) throw new IllegalStateException("unsafe backup directory");

        String targetName = fileName(operationId);
        String temporaryName = "." + targetName + "." + UUID.randomUUID() + ".tmp";
        File target = new File(dir, targetName);
        int directoryFd = NoReplacePublicationProbe.openDirectory(dir.getAbsolutePath());
        if (directoryFd < 0) throw new java.io.IOException("open backup directory errno=" + (-directoryFd));

        boolean temporaryMayExist = false;
        boolean published = false;
        boolean readBackVerified = false;
        boolean directoryLocked = false;
        Exception primaryError = null;
        try {
            int directoryLockError = NativeRenameNoReplace.acquireDirectoryFlock(directoryFd);
            if (directoryLockError != 0) throw new java.io.IOException("acquire backup publication directory lock errno=" + directoryLockError);
            directoryLocked = true;
            int createResult = NoReplacePublicationProbe.createAndSyncTracked(directoryFd, temporaryName, bytes);
            if (createResult != 0) {
                temporaryMayExist = createResult > 0;
                throw new java.io.IOException("create/write/fsync backup temp errno=" + Math.abs(createResult));
            }
            temporaryMayExist = true;

            int publishError = NoReplacePublicationProbe.renameNoReplace(directoryFd, temporaryName, targetName);
            if (publishError == OsConstants.ENOSYS) {
                // API 24 kernels may not implement renameat2 and SELinux may reject
                // hard-link publication. The app-private directory is protected by
                // a pinned-inode flock held across the existence check and rename;
                // every in-process publisher must take this same lock.
                publishError = NativeRenameNoReplace.renameNoReplaceUnderDirectoryLock(
                    directoryFd, temporaryName, targetName);
                if (publishError == 0) {
                    published = true;
                    temporaryMayExist = false;
                }
            } else if (publishError == 0) {
                published = true;
                temporaryMayExist = false;
            }
            if (publishError != 0) {
                throw new java.io.IOException("no-replace backup publication failed errno=" + publishError);
            }

            int directorySyncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
            if (directorySyncError != 0) {
                throw new java.io.IOException("directory fsync after backup publish errno=" + directorySyncError);
            }

            byte[] readBack = NoReplacePublicationProbe.readFileAt(directoryFd, targetName, MAX_STORED_BYTES);
            try {
                if (!MessageDigest.isEqual(bytes, readBack)) {
                    throw new java.io.IOException("native backup read-back mismatch");
                }
                readBackVerified = true;
            } finally {
                Arrays.fill(readBack, (byte) 0);
            }
            return target;
        } catch (Exception error) {
            primaryError = error;
            if (published) {
                throw new PublishedButUnconfirmedException(target, error);
            }
            if (temporaryMayExist) {
                int unlinkError = NoReplacePublicationProbe.unlinkAt(directoryFd, temporaryName);
                if (unlinkError != 0 && unlinkError != OsConstants.ENOENT) {
                    error.addSuppressed(new java.io.IOException("temporary backup cleanup errno=" + unlinkError));
                } else {
                    int cleanupSyncError = NoReplacePublicationProbe.syncDirectory(directoryFd);
                    if (cleanupSyncError != 0) {
                        error.addSuppressed(new java.io.IOException("directory fsync after temp cleanup errno=" + cleanupSyncError));
                    }
                }
            }
            throw error;
        } finally {
            if (directoryLocked) {
                int unlockError = NativeRenameNoReplace.releaseDirectoryFlock(directoryFd);
                if (unlockError != 0) {
                    java.io.IOException unlockFailure = new java.io.IOException("release backup publication directory lock errno=" + unlockError);
                    if (primaryError != null) primaryError.addSuppressed(unlockFailure);
                    else throw unlockFailure;
                }
            }
            int closeError = NoReplacePublicationProbe.closeDirectory(directoryFd);
            if (closeError != 0) {
                java.io.IOException closeFailure = new java.io.IOException("close backup directory descriptor errno=" + closeError);
                if (primaryError != null) primaryError.addSuppressed(closeFailure);
                else if (published && readBackVerified) {
                    throw new PublishedAndVerifiedCloseFailureException(target, closeFailure);
                } else {
                    throw closeFailure;
                }
            }
        }
    }

    private static final class PublishedButUnconfirmedException extends java.io.IOException {
        PublishedButUnconfirmedException(File target, Exception cause) {
            super("backup was published but durable verification was not confirmed: " + cause.getMessage());
            initCause(cause);
        }
    }

    private static final class PublishedAndVerifiedCloseFailureException extends java.io.IOException {
        PublishedAndVerifiedCloseFailureException(File target, Exception cause) {
            super("backup was published and read-back verified, but directory close failed: " + cause.getMessage());
            initCause(cause);
        }
    }

    static boolean isSymbolicLink(File file) throws Exception {
        try {
            android.system.StructStat stat = Os.lstat(file.getAbsolutePath());
            return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK;
        } catch (ErrnoException error) {
            if (error.errno == OsConstants.ENOENT) return false;
            throw error;
        }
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

    private static byte[] aad(String operationId) {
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

    private static String hex(byte[] value) {
        StringBuilder out = new StringBuilder(value.length * 2);
        for (byte item : value) out.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return out.toString();
    }
}
