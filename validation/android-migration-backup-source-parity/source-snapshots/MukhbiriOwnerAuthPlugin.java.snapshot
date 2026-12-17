package dz.mukhbiri.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.SystemClock;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Locale;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

/**
 * Device-local authentication only. It never creates or asserts GLOBAL OWNER.
 * A fresh install may create exactly one local credential; global identity is a
 * separate signed enrollment and is never inferred from this local account.
 */
@CapacitorPlugin(name = "MukhbiriOwnerAuth")
public class MukhbiriOwnerAuthPlugin extends Plugin {
    private static final String PREFS = "mukhbiri_owner_auth_v1";
    private static final String USER = "user";
    private static final String SALT = "salt";
    private static final String HASH = "hash";
    private static final String RECOVERY_SALT = "rSalt";
    private static final String RECOVERY_HASH = "rHash";
    private static final String RECOVERY_ITER = "rIter";
    private static final String ITER = "iter";
    private static final String IDLE = "idleMinutes";
    private static final String FAILS = "failedAttempts";
    private static final String LOCKED_UNTIL = "lockedUntil";
    private static final int DEFAULT_ITER = 200000;
    private static final int MIN_ITER = 100000;
    private static final int MAX_ITER = 1000000;
    private static final int MAX_FAILS = 5;
    private static final long LOCK_MS = 2L * 60L * 1000L;
    // A failed lockout write must not turn authentication into an unlimited retry path.
    private static volatile boolean authStateUntrusted = false;

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private JSObject state(String value) {
        JSObject out = new JSObject();
        out.put("state", value);
        out.put("globalOwner", "NOT_ASSERTED");
        return out;
    }

    private boolean hasAnyCredentialRecord(SharedPreferences p) {
        return p.contains(USER) || p.contains(SALT) || p.contains(HASH)
            || p.contains(ITER) || p.contains(RECOVERY_SALT) || p.contains(RECOVERY_HASH)
            || p.contains(RECOVERY_ITER) || p.contains(IDLE) || p.contains(FAILS)
            || p.contains(LOCKED_UNTIL);
    }

    private boolean hasValidCredentialRecord(SharedPreferences p) {
        try {
            String user = p.getString(USER, null);
            String salt = p.getString(SALT, null);
            String hash = p.getString(HASH, null);
            String recoverySalt = p.getString(RECOVERY_SALT, null);
            String recoveryHash = p.getString(RECOVERY_HASH, null);
            int iterations = p.getInt(ITER, DEFAULT_ITER);
            int recoveryIterations = p.getInt(RECOVERY_ITER, DEFAULT_ITER);
            int idleMinutes = p.getInt(IDLE, 10);
            boolean hasFailures = p.contains(FAILS);
            boolean hasLock = p.contains(LOCKED_UNTIL);
            int failures = p.getInt(FAILS, 0);
            long lockedUntil = p.getLong(LOCKED_UNTIL, 0L);
            return user != null && !user.trim().isEmpty() && user.length() <= 120
                && isHex(salt, 32) && isHex(hash, 64)
                && isHex(recoverySalt, 32) && isHex(recoveryHash, 64)
                && iterations >= MIN_ITER && iterations <= MAX_ITER
                && recoveryIterations >= MIN_ITER && recoveryIterations <= MAX_ITER
                && idleMinutes >= 1 && idleMinutes <= 120
                && hasFailures == hasLock
                && failures >= 0 && failures < MAX_FAILS
                && lockedUntil >= 0 && (lockedUntil == 0 || failures == 0);
        } catch (RuntimeException malformed) {
            return false;
        }
    }

    @PluginMethod
    public void status(PluginCall call) {
        if (authStateUntrusted) {
            MukhbiriOwnerSession.lock();
            call.reject("حالة المصادقة غير موثوقة؛ أُوقف الدخول والتهيئة حتى فحص السجل بأمان.");
            return;
        }
        SharedPreferences p = prefs();
        boolean hasAnyRecord = hasAnyCredentialRecord(p);
        boolean hasHash = p.contains(HASH);
        boolean hasSalt = p.contains(SALT);
        if (!hasAnyRecord) {
            MukhbiriOwnerSession.lock();
            JSObject out = state("LEGACY_MIGRATION_REQUIRED");
            out.put("ok", true);
            out.put("configured", false);
            out.put("locked", false);
            out.put("remainingMs", 0);
            call.resolve(out);
            return;
        }
        if (!hasHash || !hasSalt || !hasValidCredentialRecord(p)) {
            MukhbiriOwnerSession.lock();
            call.reject("سجل اعتماد المالك غير مكتمل أو تالف؛ لم نعرض إنشاء حساب بديل ولم نغيّر البيانات.");
            return;
        }
        long lockedUntil = p.getLong(LOCKED_UNTIL, 0L);
        long now = System.currentTimeMillis();
        JSObject out;
        if (lockedUntil > now) {
            out = state("LOCKED_OUT");
            out.put("retryAfterMs", lockedUntil - now);
        } else {
            out = state(MukhbiriOwnerSession.isActive() ? "UNLOCKED" : "LOCKED");
        }
        out.put("ok", true);
        out.put("configured", true);
        out.put("locked", lockedUntil > now);
        out.put("remainingMs", Math.max(0L, lockedUntil - now));
        out.put("user", p.getString(USER, ""));
        out.put("idleMinutes", p.getInt(IDLE, 10));
        call.resolve(out);
    }

    /**
     * Creates the first device-local owner credential on a genuinely empty install.
     * This never asserts GLOBAL OWNER; global identity requires the separate signed claim flow.
     */
    @PluginMethod
    public synchronized void createOwner(PluginCall call) {
        if (authStateUntrusted) {
            call.reject("تعذّر التحقق من سلامة حالة المصادقة؛ أُوقف إنشاء الحساب حتى إعادة تشغيل التطبيق.");
            return;
        }
        SharedPreferences p = prefs();
        if (hasAnyCredentialRecord(p)) {
            call.reject("يوجد سجل مصادقة أو بقايا اعتماد على هذا الجهاز؛ لن ننشئ حساباً بديلاً.");
            return;
        }
        String user = call.getString("user");
        String password = call.getString("password");
        String recoveryKey = call.getString("recoveryKey");
        if (user == null || password == null || recoveryKey == null) {
            call.reject("أدخل اسم المالك وكلمة المرور وكود الاسترجاع.");
            return;
        }
        user = user.trim();
        String normalizedRecovery = normalizeRecovery(recoveryKey);
        if (user.isEmpty() || user.length() > 120 || password.length() < 10 || password.length() > 1024
            || normalizedRecovery.length() < 8 || normalizedRecovery.length() > 256
            || normalizedRecovery.equals(normalizeRecovery(password))) {
            call.reject("تحقق من اسم المالك، وكلمة المرور (10 أحرف على الأقل)، وكود استرجاع مختلف (8 أحرف على الأقل).");
            return;
        }
        long now = System.currentTimeMillis();
        if (p.getLong(LOCKED_UNTIL, 0L) > now) {
            call.reject("تم قفل إنشاء حساب المالك مؤقتاً؛ حاول بعد انتهاء المهلة.");
            return;
        }
        try {
            byte[] saltBytes = new byte[16];
            byte[] recoverySaltBytes = new byte[16];
            SecureRandom random = new SecureRandom();
            random.nextBytes(saltBytes);
            random.nextBytes(recoverySaltBytes);
            String salt = bytesToHex(saltBytes);
            String recoverySalt = bytesToHex(recoverySaltBytes);
            String hash = bytesToHex(derive(password, salt, DEFAULT_ITER));
            String recoveryHash = bytesToHex(derive(normalizedRecovery, recoverySalt, DEFAULT_ITER));
            boolean saved = p.edit()
                .putString(USER, user)
                .putString(SALT, salt)
                .putString(HASH, hash)
                .putInt(ITER, DEFAULT_ITER)
                .putString(RECOVERY_SALT, recoverySalt)
                .putString(RECOVERY_HASH, recoveryHash)
                .putInt(RECOVERY_ITER, DEFAULT_ITER)
                .putInt(IDLE, 10)
                .putInt(FAILS, 0)
                .putLong(LOCKED_UNTIL, 0L)
                .commit();
            if (!saved || !verifyStoredPassword(password, p) || !verifyStoredRecovery(recoveryKey, p)) {
                p.edit().clear().commit();
                markAuthStorageUntrusted();
                call.reject("تعذّر التحقق من حفظ بيانات المالك؛ لم تُفتح الجلسة.");
                return;
            }
            MukhbiriOwnerSession.unlock(10);
            JSObject out = state("UNLOCKED");
            out.put("ok", true);
            out.put("configured", true);
            out.put("user", user);
            out.put("role", "OWNER");
            out.put("scope", "DEVICE_LOCAL");
            out.put("globalOwner", "NOT_ASSERTED");
            call.resolve(out);
        } catch (Exception error) {
            MukhbiriOwnerSession.lock();
            call.reject("تعذّر إنشاء حساب المالك المحلي بأمان؛ لم تُفتح الجلسة.");
        } finally {
            password = null;
            recoveryKey = null;
        }
    }

    @PluginMethod
    public synchronized void migrateLegacyCredential(PluginCall call) {
        if (authStateUntrusted) {
            call.reject("تعذّر التحقق من سلامة حالة المصادقة؛ أُوقف الترحيل حتى إعادة تشغيل التطبيق.");
            return;
        }
        if (hasAnyCredentialRecord(prefs())) {
            call.reject("سجل المصادقة الأصلي أو بقاياه موجودة بالفعل؛ لن نستبدله.");
            return;
        }
        JSONObject record = call.getObject("record");
        String password = call.getString("password");
        if (record == null || password == null) {
            call.reject("بيانات ترحيل الحساب القديم غير مكتملة.");
            return;
        }
        long now = System.currentTimeMillis();
        long lockedUntil = prefs().getLong(LOCKED_UNTIL, 0L);
        if (lockedUntil > now) {
            call.reject("محاولات الترحيل مقفلة مؤقتاً؛ حاول لاحقاً.");
            return;
        }
        try {
            String user = record.getString("user").trim();
            String salt = record.getString("salt").toLowerCase(Locale.ROOT);
            String expected = record.getString("hash").toLowerCase(Locale.ROOT);
            int iterations = record.optInt("iter", DEFAULT_ITER);
            int idleMinutes = record.optInt("idleMinutes", 10);
            if (user.isEmpty() || user.length() > 120 || !isHex(salt, 32)
                || !isHex(expected, 64) || !isHex(record.optString("rSalt", ""), 32)
                || !isHex(record.optString("rHash", ""), 64) || iterations < MIN_ITER || iterations > MAX_ITER
                || idleMinutes < 1 || idleMinutes > 120 || password.length() > 1024) {
                call.reject("سجل الحساب القديم غير صالح للترحيل.");
                return;
            }
            byte[] actual = derive(password, salt, iterations);
            byte[] wanted = hexToBytes(expected);
            if (!MessageDigest.isEqual(actual, wanted)) {
                int failures = prefs().getInt(FAILS, 0) + 1;
                boolean saved;
                if (failures >= MAX_FAILS) {
                    saved = prefs().edit().putInt(FAILS, 0).putLong(LOCKED_UNTIL, now + LOCK_MS).commit();
                } else {
                    saved = prefs().edit().putInt(FAILS, failures).commit();
                }
                if (!saved) {
                    markAuthStorageUntrusted();
                    call.reject("تعذّر حفظ حالة محاولات الترحيل؛ أُوقف التحقق بأمان حتى إعادة تشغيل التطبيق.");
                    return;
                }
                call.reject("كلمة المرور لا تطابق سجل الحساب القديم.");
                return;
            }
            SharedPreferences p = prefs();
            if (p.contains(HASH) || p.contains(SALT)) {
                call.reject("سبق إنشاء سجل مصادقة أصلي؛ لم تتغير بياناته.");
                return;
            }
            boolean saved = p.edit()
                .putString(USER, user)
                .putString(SALT, salt)
                .putString(HASH, expected)
                .putString(RECOVERY_SALT, record.getString("rSalt").toLowerCase(Locale.ROOT))
                .putString(RECOVERY_HASH, record.getString("rHash").toLowerCase(Locale.ROOT))
                .putInt(RECOVERY_ITER, DEFAULT_ITER)
                .putInt(ITER, iterations)
                .putInt(IDLE, idleMinutes)
                .putInt(FAILS, 0)
                .putLong(LOCKED_UNTIL, 0L)
                .putString("migrationState", "LEGACY_VERIFIED")
                .commit();
            if (!saved) throw new IllegalStateException("credential write failed");
            JSObject out = state("MIGRATED_LOCKED");
            out.put("user", user);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر ترحيل سجل المصادقة القديم؛ بقي السجل الأصلي دون تغيير.");
        } finally {
            password = null;
        }
    }

    @PluginMethod
    public synchronized void login(PluginCall call) {
        if (authStateUntrusted) {
            call.reject("تعذّر التحقق من سلامة حالة المصادقة؛ أُوقف تسجيل الدخول حتى إعادة تشغيل التطبيق.");
            return;
        }
        String password = call.getString("password");
        if (password == null || password.length() > 1024) {
            call.reject("كلمة المرور غير صالحة.");
            return;
        }
        SharedPreferences p = prefs();
        if (!p.contains(HASH) || !p.contains(SALT)) {
            call.reject("يلزم ترحيل سجل الحساب القديم قبل تسجيل الدخول؛ لا يمكن إنشاء مالك بديل.");
            return;
        }
        long now = System.currentTimeMillis();
        long lockedUntil = p.getLong(LOCKED_UNTIL, 0L);
        if (lockedUntil > now) {
            JSObject out = state("LOCKED_OUT");
            out.put("retryAfterMs", lockedUntil - now);
            call.resolve(out);
            return;
        }
        try {
            byte[] actual = derive(password, p.getString(SALT, ""), p.getInt(ITER, DEFAULT_ITER));
            byte[] expected = hexToBytes(p.getString(HASH, ""));
            if (!MessageDigest.isEqual(actual, expected)) {
                int failures = p.getInt(FAILS, 0) + 1;
                if (failures >= MAX_FAILS) {
                    boolean saved = p.edit().putInt(FAILS, 0).putLong(LOCKED_UNTIL, now + LOCK_MS).commit();
                    MukhbiriOwnerSession.lock();
                    if (!saved) {
                        markAuthStorageUntrusted();
                        call.reject("تعذّر حفظ قفل الدخول؛ أُوقف تسجيل الدخول بأمان حتى إعادة تشغيل التطبيق.");
                        return;
                    }
                    JSObject out = state("LOCKED_OUT");
                    out.put("retryAfterMs", LOCK_MS);
                    call.resolve(out);
                } else {
                    if (!p.edit().putInt(FAILS, failures).commit()) {
                        markAuthStorageUntrusted();
                        call.reject("تعذّر حفظ حالة محاولات الدخول؛ أُوقف تسجيل الدخول بأمان حتى إعادة تشغيل التطبيق.");
                        return;
                    }
                    JSObject out = state("INVALID_CREDENTIALS");
                    out.put("remainingAttempts", MAX_FAILS - failures);
                    call.resolve(out);
                }
                return;
            }
            if (!p.edit().putInt(FAILS, 0).putLong(LOCKED_UNTIL, 0L).commit()) {
                markAuthStorageUntrusted();
                call.reject("تعذّر تحديث حالة قفل الدخول؛ لم تُفتح الجلسة.");
                return;
            }
            MukhbiriOwnerSession.unlock(p.getInt(IDLE, 10));
            JSObject out = state("UNLOCKED");
            out.put("user", p.getString(USER, ""));
            call.resolve(out);
        } catch (Exception error) {
            MukhbiriOwnerSession.lock();
            call.reject("تعذّر التحقق من سجل المصادقة الأصلي.");
        } finally {
            password = null;
        }
    }

    @PluginMethod
    public synchronized void changePassword(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي.");
            return;
        }
        String currentPassword = call.getString("currentPassword");
        String newPassword = call.getString("newPassword");
        if (currentPassword == null || newPassword == null || newPassword.length() < 10 || newPassword.length() > 1024) {
            call.reject("كلمة المرور الجديدة يجب ألا تقل عن 10 أحرف.");
            return;
        }
        SharedPreferences p = prefs();
        try {
            if (!verifyStoredPassword(currentPassword, p)) {
                call.reject("كلمة المرور الحالية غير صحيحة.");
                return;
            }
            byte[] saltBytes = new byte[16];
            new SecureRandom().nextBytes(saltBytes);
            String salt = bytesToHex(saltBytes);
            String hash = bytesToHex(derive(newPassword, salt, DEFAULT_ITER));
            boolean saved = p.edit().putString(SALT, salt).putString(HASH, hash)
                .putInt(ITER, DEFAULT_ITER).putInt(FAILS, 0).putLong(LOCKED_UNTIL, 0L).commit();
            if (!saved) throw new IllegalStateException("credential write failed");
            MukhbiriOwnerSession.unlock(p.getInt(IDLE, 10));
            JSObject out = state("UNLOCKED");
            out.put("ok", true);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر تغيير كلمة المرور؛ بقي سجل الاعتماد السابق محفوظاً.");
        } finally {
            currentPassword = null;
            newPassword = null;
        }
    }

    @PluginMethod
    public synchronized void changeRecovery(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي.");
            return;
        }
        String currentPassword = call.getString("currentPassword");
        String newRecoveryKey = call.getString("newRecoveryKey");
        if (currentPassword == null || newRecoveryKey == null) {
            call.reject("بيانات تغيير كود الاسترجاع غير مكتملة.");
            return;
        }
        String normalized = normalizeRecovery(newRecoveryKey);
        if (normalized.length() < 8 || normalized.equals(normalizeRecovery(currentPassword))) {
            call.reject("كود الاسترجاع يجب ألا يقل عن 8 أحرف وأن يختلف عن كلمة المرور.");
            return;
        }
        SharedPreferences p = prefs();
        try {
            if (!verifyStoredPassword(currentPassword, p)) {
                call.reject("كلمة المرور الحالية غير صحيحة.");
                return;
            }
            byte[] saltBytes = new byte[16];
            new SecureRandom().nextBytes(saltBytes);
            String salt = bytesToHex(saltBytes);
            String hash = bytesToHex(derive(normalized, salt, DEFAULT_ITER));
            boolean saved = p.edit().putString(RECOVERY_SALT, salt).putString(RECOVERY_HASH, hash)
                .putInt(RECOVERY_ITER, DEFAULT_ITER).commit();
            if (!saved) throw new IllegalStateException("recovery write failed");
            MukhbiriOwnerSession.unlock(p.getInt(IDLE, 10));
            JSObject out = state("UNLOCKED");
            out.put("ok", true);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر تغيير كود الاسترجاع؛ بقي السجل السابق محفوظاً.");
        } finally {
            currentPassword = null;
            newRecoveryKey = null;
        }
    }

    @PluginMethod
    public synchronized void resetRecovery(PluginCall call) {
        if (authStateUntrusted) {
            call.reject("تعذّر التحقق من سلامة حالة المصادقة؛ أُوقف الاسترداد حتى إعادة تشغيل التطبيق.");
            return;
        }
        String recoveryKey = call.getString("recoveryKey");
        String newPassword = call.getString("newPassword");
        if (recoveryKey == null || newPassword == null || newPassword.length() < 10 || newPassword.length() > 1024) {
            call.reject("كود الاسترجاع أو كلمة المرور الجديدة غير صالح.");
            return;
        }
        SharedPreferences p = prefs();
        long now = System.currentTimeMillis();
        long lockedUntil = p.getLong(LOCKED_UNTIL, 0L);
        if (lockedUntil > now) {
            call.reject("تم قفل الاسترجاع مؤقتاً بعد محاولات غير ناجحة.");
            return;
        }
        try {
            if (!verifyStoredRecovery(recoveryKey, p)) {
                int failures = p.getInt(FAILS, 0) + 1;
                if (failures >= MAX_FAILS) {
                    boolean saved = p.edit().putInt(FAILS, 0).putLong(LOCKED_UNTIL, now + LOCK_MS).commit();
                    MukhbiriOwnerSession.lock();
                    if (!saved) {
                        markAuthStorageUntrusted();
                        call.reject("تعذّر حفظ قفل الاسترداد؛ أُوقف الاسترداد بأمان حتى إعادة تشغيل التطبيق.");
                    } else {
                        call.reject("تم قفل الاسترجاع لمدة دقيقتين بعد خمس محاولات خاطئة.");
                    }
                } else {
                    if (!p.edit().putInt(FAILS, failures).commit()) {
                        markAuthStorageUntrusted();
                        call.reject("تعذّر حفظ حالة محاولات الاسترداد؛ أُوقف الاسترداد بأمان حتى إعادة تشغيل التطبيق.");
                    } else {
                        call.reject("كود الاسترجاع غير صحيح.");
                    }
                }
                return;
            }
            byte[] saltBytes = new byte[16];
            new SecureRandom().nextBytes(saltBytes);
            String salt = bytesToHex(saltBytes);
            String hash = bytesToHex(derive(newPassword, salt, DEFAULT_ITER));
            boolean saved = p.edit().putString(SALT, salt).putString(HASH, hash)
                .putInt(ITER, DEFAULT_ITER).putInt(FAILS, 0).putLong(LOCKED_UNTIL, 0L).commit();
            if (!saved) throw new IllegalStateException("recovery reset write failed");
            MukhbiriOwnerSession.unlock(p.getInt(IDLE, 10));
            JSObject out = state("UNLOCKED");
            out.put("ok", true);
            call.resolve(out);
        } catch (Exception error) {
            call.reject("تعذّر استرجاع الحساب؛ لم يتغير سجل الاعتماد.");
        } finally {
            recoveryKey = null;
            newPassword = null;
        }
    }

    @PluginMethod
    public synchronized void setIdleMinutes(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي.");
            return;
        }
        Integer minutes = call.getInt("minutes");
        if (minutes == null || minutes < 1 || minutes > 120) {
            call.reject("مهلة الخمول يجب أن تكون بين دقيقة و120 دقيقة.");
            return;
        }
        boolean saved = prefs().edit().putInt(IDLE, minutes).commit();
        if (!saved) {
            call.reject("تعذّر حفظ مهلة الخمول.");
            return;
        }
        MukhbiriOwnerSession.unlock(minutes);
        JSObject out = state("UNLOCKED");
        out.put("ok", true);
        out.put("idleMinutes", minutes);
        call.resolve(out);
    }

    private void markAuthStorageUntrusted() {
        authStateUntrusted = true;
        MukhbiriOwnerSession.lock();
    }

    private boolean verifyStoredPassword(String password, SharedPreferences p) throws Exception {
        byte[] actual = derive(password, p.getString(SALT, ""), p.getInt(ITER, DEFAULT_ITER));
        return MessageDigest.isEqual(actual, hexToBytes(p.getString(HASH, "")));
    }

    private boolean verifyStoredRecovery(String recoveryKey, SharedPreferences p) throws Exception {
        String salt = p.getString(RECOVERY_SALT, "");
        String hash = p.getString(RECOVERY_HASH, "");
        if (!isHex(salt, 32) || !isHex(hash, 64)) return false;
        byte[] actual = derive(normalizeRecovery(recoveryKey), salt, p.getInt(RECOVERY_ITER, DEFAULT_ITER));
        return MessageDigest.isEqual(actual, hexToBytes(hash));
    }

    private static String normalizeRecovery(String value) {
        return value == null ? "" : value.toUpperCase(Locale.ROOT).replaceAll("[\\s-]", "");
    }

    private static String bytesToHex(byte[] value) {
        StringBuilder out = new StringBuilder(value.length * 2);
        for (byte b : value) out.append(String.format(Locale.ROOT, "%02x", b & 0xff));
        return out.toString();
    }

    @PluginMethod
    public synchronized void touchSession(PluginCall call) {
        boolean active = MukhbiriOwnerSession.touch();
        JSObject out = state(active ? "UNLOCKED" : "LOCKED");
        call.resolve(out);
    }

    @PluginMethod
    public synchronized void logout(PluginCall call) {
        MukhbiriOwnerSession.lock();
        call.resolve(state("LOCKED"));
    }

    private static byte[] derive(String password, String saltHex, int iterations) throws Exception {
        if (!isHex(saltHex, 32) || iterations < MIN_ITER || iterations > MAX_ITER) {
            throw new IllegalArgumentException("invalid KDF record");
        }
        PBEKeySpec spec = new PBEKeySpec(password.toCharArray(), hexToBytes(saltHex), iterations, 256);
        try {
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256")
                .generateSecret(spec).getEncoded();
        } finally {
            spec.clearPassword();
        }
    }

    private static boolean isHex(String value, int length) {
        return value != null && value.length() == length && value.matches("[0-9a-fA-F]+");
    }

    private static byte[] hexToBytes(String value) {
        if (value == null || (value.length() & 1) != 0) throw new IllegalArgumentException("invalid hex");
        byte[] out = new byte[value.length() / 2];
        for (int i = 0; i < out.length; i++) {
            int high = Character.digit(value.charAt(i * 2), 16);
            int low = Character.digit(value.charAt(i * 2 + 1), 16);
            if (high < 0 || low < 0) throw new IllegalArgumentException("invalid hex");
            out[i] = (byte) ((high << 4) | low);
        }
        return out;
    }
}
