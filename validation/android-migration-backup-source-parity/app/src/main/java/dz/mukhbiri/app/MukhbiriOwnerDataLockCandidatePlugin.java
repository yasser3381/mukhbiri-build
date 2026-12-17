package dz.mukhbiri.app;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import android.util.Base64;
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
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.security.Key;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.SecureRandom;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Isolated encrypted data prototype. It never reads, overwrites, migrates or
 * deletes the legacy Capacitor DATA files. Integration is deliberately gated.
 */
@CapacitorPlugin(name = "MukhbiriOwnerData")
public class MukhbiriOwnerDataLockCandidatePlugin extends Plugin {
    private static final String KEY_ALIAS = "mukhbiri.owner.data.wrap.v1";
    private static final String ROOT = "mukhbiri-owner-secure-stage";
    private static final int IV_BYTES = 12;
    private static final int TAG_BITS = 128;
    private static final int MAX_PLAIN_BYTES = 20 * 1024 * 1024;
    private static final int MAX_ENVELOPE_BYTES = 28 * 1024 * 1024;
    private static final String APP_ID = "dz.mukhbiri.app";

    @PluginMethod
    public void status(PluginCall call) {
        runWithSharedLock(call, new LockedOperation() {
            @Override public void run() { statusLocked(call); }
        });
    }

    private void statusLocked(PluginCall call) {
        File root = new File(getContext().getFilesDir(), ROOT);
        boolean hasFiles = containsEncryptedFile(root);
        try {
            KeyStore ks = keyStore();
            boolean hasKey = ks.containsAlias(KEY_ALIAS);
            JSObject out = new JSObject();
            out.put("state", hasFiles && !hasKey ? "RECOVERY_REQUIRED" : (hasFiles ? "STAGED_DATA_PRESENT" : "EMPTY"));
            out.put("integrationEnabled", false);
            assertActiveLock();

            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر قراءة حالة مخزن بيانات المختبر الآمن.");
        }
    }

    @PluginMethod
    public void writeEncrypted(PluginCall call) {
        runWithSharedLock(call, new LockedOperation() {
            @Override public void run() { writeEncryptedLocked(call); }
        });
    }

    private void writeEncryptedLocked(PluginCall call) {
        String type = call.getString("fileType");
        String id = call.getString("fileId");
        String data = call.getString("data");
        if (!validIdentity(type, id) || data == null) {
            call.reject("نوع الملف أو معرفه أو محتواه غير صالح.");
            return;
        }
        byte[] plain = data.getBytes(java.nio.charset.StandardCharsets.UTF_8);
        if (plain.length > MAX_PLAIN_BYTES) {
            call.reject("حجم الملف يتجاوز الحد الآمن.");
            return;
        }
        byte[] dek = null;
        try {
            File root = new File(getContext().getFilesDir(), ROOT);
            File dir = new File(root, type);
            if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("stage directory unavailable");
            File target = new File(dir, id + ".mke");
            if (isSymbolicLink(target) || isSymbolicLink(new File(target.getPath() + ".bak"))) throw new IllegalStateException("encrypted file path must not be a symbolic link");
            dek = new byte[32];
            new SecureRandom().nextBytes(dek);
            SecretKey wrappingKey = getOrCreateWrappingKey(root);
            String aad = aad(type, id);
            Cipher dataCipher = Cipher.getInstance("AES/GCM/NoPadding");
            dataCipher.init(Cipher.ENCRYPT_MODE, new javax.crypto.spec.SecretKeySpec(dek, "AES"));
            byte[] dataIv = dataCipher.getIV();
            if (dataIv == null || dataIv.length != IV_BYTES) throw new IllegalStateException("invalid data IV");
            dataCipher.updateAAD((aad + "|data").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            byte[] encrypted = dataCipher.doFinal(plain);
            Cipher wrapCipher = Cipher.getInstance("AES/GCM/NoPadding");
            wrapCipher.init(Cipher.ENCRYPT_MODE, wrappingKey);
            byte[] wrapIv = wrapCipher.getIV();
            wrapCipher.updateAAD((aad + "|dek").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            byte[] wrappedDek = wrapCipher.doFinal(dek);
            JSONObject envelope = new JSONObject();
            envelope.put("magic", "MUKHBIRI-SECURE");
            envelope.put("formatVersion", 1);
            envelope.put("cipher", "AES-256-GCM");
            envelope.put("fileType", type);
            envelope.put("fileId", id);
            envelope.put("dataIv", b64(dataIv));
            envelope.put("ciphertext", b64(encrypted));
            envelope.put("wrapIv", b64(wrapIv));
            envelope.put("wrappedDek", b64(wrappedDek));
            byte[] serialized = envelope.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            writeAtomic(target, serialized);
            if (!"journal".equals(type)) {
                byte[] readBack = readAtomicBounded(target);
                boolean verified = MessageDigest.isEqual(serialized, readBack);
                java.util.Arrays.fill(readBack, (byte) 0);
                if (!verified) {
                    java.util.Arrays.fill(serialized, (byte) 0);
                    throw new IllegalStateException("encrypted stage read-back verification failed");
                }
            }
            java.util.Arrays.fill(serialized, (byte) 0);
            JSObject out = new JSObject();
            out.put("ok", true);
            out.put("formatVersion", 1);
            out.put("fileType", type);
            out.put("fileId", id);
            assertActiveLock();

            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر حفظ النسخة المشفرة؛ لم تُعدّل ملفات البيانات القديمة.");
        } finally {
            if (dek != null) java.util.Arrays.fill(dek, (byte) 0);
            java.util.Arrays.fill(plain, (byte) 0);
        }
    }

    @PluginMethod
    public void existsEncrypted(PluginCall call) {
        runWithSharedLock(call, new LockedOperation() {
            @Override public void run() { existsEncryptedLocked(call); }
        });
    }

    private void existsEncryptedLocked(PluginCall call) {
        String type = call.getString("fileType");
        String id = call.getString("fileId");
        if (!validIdentity(type, id)) {
            call.reject("نوع الملف أو معرفه غير صالح.");
            return;
        }
        try {
            File target = new File(new File(new File(getContext().getFilesDir(), ROOT), type), id + ".mke");
            File backup = new File(target.getPath() + ".bak");
            boolean symbolicLink = isSymbolicLink(target) || isSymbolicLink(backup);
            boolean baseExists = target.exists();
            boolean backupExists = backup.exists();
            boolean exists = baseExists || backupExists;
            long storedLength = backupExists ? backup.length() : target.length();
            if (symbolicLink || (exists && ((baseExists && !target.isFile())
                || (backupExists && !backup.isFile()) || storedLength <= 0 || storedLength > MAX_ENVELOPE_BYTES))) {
                throw new IllegalStateException("encrypted journal file identity or size is invalid");
            }
            JSObject out = new JSObject();
            out.put("exists", exists);
            assertActiveLock();

            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر التحقق من وجود الملف المشفر دون تعديله.");
        }
    }

    @PluginMethod
    public void readEncrypted(PluginCall call) {
        runWithSharedLock(call, new LockedOperation() {
            @Override public void run() { readEncryptedLocked(call); }
        });
    }

    private void readEncryptedLocked(PluginCall call) {
        String type = call.getString("fileType");
        String id = call.getString("fileId");
        if (!validIdentity(type, id)) {
            call.reject("نوع الملف أو معرفه غير صالح.");
            return;
        }
        try {
            File target = new File(new File(new File(getContext().getFilesDir(), ROOT), type), id + ".mke");
            File backup = new File(target.getPath() + ".bak");
            boolean baseExists = target.exists();
            boolean backupExists = backup.exists();
            long storedLength = backupExists ? backup.length() : target.length();
            if (isSymbolicLink(target) || isSymbolicLink(backup)
                || (baseExists && !target.isFile()) || (backupExists && !backup.isFile())
                || (!baseExists && !backupExists) || storedLength <= 0 || storedLength > MAX_ENVELOPE_BYTES) {
                call.reject("الملف المشفر غير موجود أو حجمه غير صالح.");
                return;
            }
            byte[] encoded = readAtomicBounded(target);
            JSONObject envelope = new JSONObject(new String(encoded, java.nio.charset.StandardCharsets.UTF_8));
            if (!"MUKHBIRI-SECURE".equals(envelope.optString("magic"))
                || envelope.optInt("formatVersion", -1) != 1
                || !"AES-256-GCM".equals(envelope.optString("cipher"))
                || !type.equals(envelope.optString("fileType"))
                || !id.equals(envelope.optString("fileId"))) {
                throw new IllegalStateException("unknown or mismatched envelope");
            }
            SecretKey wrappingKey = getExistingWrappingKey();
            String aad = aad(type, id);
            Cipher unwrap = Cipher.getInstance("AES/GCM/NoPadding");
            unwrap.init(Cipher.DECRYPT_MODE, wrappingKey, new GCMParameterSpec(TAG_BITS, unb64(envelope.getString("wrapIv"))));
            unwrap.updateAAD((aad + "|dek").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            byte[] dek = unwrap.doFinal(unb64(envelope.getString("wrappedDek")));
            if (dek.length != 32) throw new IllegalStateException("invalid DEK");
            byte[] plain = decrypt(dek, unb64(envelope.getString("dataIv")), unb64(envelope.getString("ciphertext")),
                (aad + "|data").getBytes(java.nio.charset.StandardCharsets.UTF_8));
            java.util.Arrays.fill(dek, (byte) 0);
            JSObject out = new JSObject();
            out.put("data", new String(plain, java.nio.charset.StandardCharsets.UTF_8));
            out.put("formatVersion", 1);
            java.util.Arrays.fill(plain, (byte) 0);
            assertActiveLock();

            call.resolve(out);
        } catch (Exception error) {
            JSObject out = new JSObject();
            out.put("state", "RECOVERY_REQUIRED");
            out.put("errorCode", "AUTHENTICATION_OR_KEY_FAILURE");
            call.reject("تعذّر التحقق من الملف المشفر أو مفتاحه؛ احتُفظ بالملف دون تعديل.", "RECOVERY_REQUIRED", out);
        }
    }


    private interface LockedOperation { void run(); }
    private static final ThreadLocal<DirectoryFlockLockCandidate> ACTIVE_LOCK = new ThreadLocal<>();

    private void runWithSharedLock(PluginCall call, LockedOperation operation) {
        if (!requireSession(call)) return;
        DirectoryFlockLockCandidate lock =
            MukhbiriMigrationBackupLockPlugin.requireLock(call.getString("lockToken"));
        if (lock == null) {
            call.reject("يلزم قفل التخزين المشترك قبل الوصول إلى بيانات المالك.", "LOCK_REQUIRED");
            return;
        }
        synchronized (lock) {
            ACTIVE_LOCK.set(lock);
            try {
                lock.assertCurrent();
                operation.run();
                lock.assertCurrent();
            } catch (Exception error) {
                call.reject("تعذّر إكمال عملية التخزين تحت القفل المشترك.", "LOCK_LOST");
            } finally {
                ACTIVE_LOCK.remove();
            }
        }
    }

    private static void assertActiveLock() throws Exception {
        DirectoryFlockLockCandidate lock = ACTIVE_LOCK.get();
        if (lock == null) throw new IllegalStateException("shared lock context missing");
        lock.assertCurrent();
    }

    private boolean requireSession(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي قبل الوصول إلى التخزين المشفر.");
            return false;
        }
        return true;
    }

    private static boolean validIdentity(String type, String id) {
        if (type == null || id == null || id.length() < 1 || id.length() > 100
            || !id.matches("[A-Za-z0-9._-]+") || id.contains("..")) return false;
        return "main".equals(type) || "backup".equals(type) || "archive".equals(type) || "export".equals(type) || "journal".equals(type) || "snapshot".equals(type);
    }

    private KeyStore keyStore() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        return ks;
    }

    private SecretKey getExistingWrappingKey() throws Exception {
        KeyStore ks = keyStore();
        if (!ks.containsAlias(KEY_ALIAS)) throw new IllegalStateException("RECOVERY_REQUIRED: wrapping key missing");
        Key key = ks.getKey(KEY_ALIAS, null);
        if (!(key instanceof SecretKey)) throw new IllegalStateException("RECOVERY_REQUIRED: invalid wrapping key");
        return (SecretKey) key;
    }

    private SecretKey getOrCreateWrappingKey(File root) throws Exception {
        KeyStore ks = keyStore();
        if (ks.containsAlias(KEY_ALIAS)) {
            Key key = ks.getKey(KEY_ALIAS, null);
            if (key instanceof SecretKey) return (SecretKey) key;
            throw new IllegalStateException("RECOVERY_REQUIRED: invalid wrapping key");
        }
        if (containsEncryptedFile(root)) {
            throw new IllegalStateException("RECOVERY_REQUIRED: encrypted files exist without wrapping key");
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

    private static byte[] decrypt(byte[] key, byte[] iv, byte[] ciphertext, byte[] aad) throws Exception {
        if (iv.length != IV_BYTES || ciphertext.length < 16) throw new IllegalArgumentException("invalid GCM envelope");
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, new javax.crypto.spec.SecretKeySpec(key, "AES"), new GCMParameterSpec(TAG_BITS, iv));
        cipher.updateAAD(aad);
        return cipher.doFinal(ciphertext);
    }

    private static String aad(String type, String id) {
        return APP_ID + "|owner-data|v1|" + type + "|" + id;
    }

    private static String b64(byte[] value) {
        return Base64.encodeToString(value, Base64.NO_WRAP);
    }

    private static byte[] unb64(String value) {
        return Base64.decode(value, Base64.NO_WRAP);
    }

    private static boolean isSymbolicLink(File target) throws Exception {
        try {
            android.system.StructStat stat = Os.lstat(target.getAbsolutePath());
            return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK;
        } catch (ErrnoException error) {
            if (error.errno == OsConstants.ENOENT) return false;
            throw error;
        }
    }

    private static void writeAtomic(File target, byte[] bytes) throws Exception {
        AtomicFile atomic = new AtomicFile(target);
        FileOutputStream stream = null;
        try {
            stream = atomic.startWrite();
            stream.write(bytes);
            stream.getFD().sync();
            atomic.finishWrite(stream);
        } catch (Exception error) {
            if (stream != null) atomic.failWrite(stream);
            throw error;
        }
    }

    private static byte[] readAtomicBounded(File file) throws Exception {
        // AtomicFile.openRead() restores a completed .bak after a process/power interruption.
        java.io.InputStream input = new AtomicFile(file).openRead();
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int total = 0;
        try {
            int count;
            while ((count = input.read(buffer)) != -1) {
                total += count;
                if (total > MAX_ENVELOPE_BYTES) throw new IllegalArgumentException("file too large");
                output.write(buffer, 0, count);
            }
        } finally {
            input.close();
        }
        return output.toByteArray();
    }

    private static boolean containsEncryptedFile(File directory) {
        if (directory == null || !directory.exists()) return false;
        File[] entries = directory.listFiles();
        if (entries == null) return false;
        for (File entry : entries) {
            if (entry.isDirectory() && containsEncryptedFile(entry)) return true;
            if (entry.isFile() && (entry.getName().endsWith(".mke") || entry.getName().endsWith(".mke.bak"))) return true;
        }
        return false;
    }
}
