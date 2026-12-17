package dz.mukhbiri.app;

import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.KeyStore;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.Signature;
import java.security.cert.Certificate;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.util.Arrays;

/**
 * Non-exportable P-256 DEVICE key used only for device proof-of-possession.
 *
 * This is not the Global OWNER Root Key and cannot create, recover, rotate, or
 * authorize the global owner. The private key remains in Android Keystore;
 * only the public JWK and device signatures leave this plugin. A verified
 * Global OWNER receipt and a separate Root-signed Device Authorization are
 * still required before this device can be treated as globally enrolled.
 *
 * Keep the existing alias stable for compatibility with already-created keys.
 */
@CapacitorPlugin(name = "MukhbiriOwnerIdentity")
public class MukhbiriOwnerIdentityPlugin extends Plugin {
    private static final String KEY_ALIAS = "mukhbiri_global_owner_device_p256_v1";
    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String PLATFORM = "android";

    private KeyStore loadKeyStore() throws Exception {
        KeyStore store = KeyStore.getInstance(KEYSTORE);
        store.load(null);
        return store;
    }

    private synchronized KeyPair getOrCreateKeyPair() throws Exception {
        KeyStore store = loadKeyStore();
        if (store.containsAlias(KEY_ALIAS)) {
            PrivateKey privateKey = (PrivateKey) store.getKey(KEY_ALIAS, null);
            Certificate certificate = store.getCertificate(KEY_ALIAS);
            if (privateKey == null || certificate == null || !(certificate.getPublicKey() instanceof ECPublicKey)) {
                throw new IllegalStateException("سجل مفتاح هوية الجهاز غير صالح؛ لم ننشئ مفتاحاً بديلاً.");
            }
            ECPublicKey publicKey = (ECPublicKey) certificate.getPublicKey();
            if (!isP256(publicKey) || !"EC".equalsIgnoreCase(privateKey.getAlgorithm())) {
                throw new IllegalStateException("مفتاح هوية الجهاز ليس P-256؛ لم نستبدله.");
            }
            return new KeyPair(publicKey, privateKey);
        }

        KeyPairGenerator generator = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, KEYSTORE);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(new ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
            .setUserAuthenticationRequired(false)
            .build();
        generator.initialize(spec);
        return generator.generateKeyPair();
    }

    private static boolean isP256(ECPublicKey publicKey) {
        ECParameterSpec params = publicKey == null ? null : publicKey.getParams();
        return params != null
            && params.getCurve().getField().getFieldSize() == 256
            && params.getCofactor() == 1
            && params.getOrder().equals(new BigInteger("FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551", 16));
    }

    private static byte[] fixedCoordinate(BigInteger value) {
        byte[] source = value.toByteArray();
        int offset = source.length > 32 && source[0] == 0 ? 1 : 0;
        int length = source.length - offset;
        if (length < 1 || length > 32) throw new IllegalArgumentException("Invalid P-256 coordinate");
        byte[] out = new byte[32];
        System.arraycopy(source, offset, out, 32 - length, length);
        return out;
    }

    private static String base64Url(byte[] value) {
        return Base64.encodeToString(value, Base64.URL_SAFE | Base64.NO_PADDING | Base64.NO_WRAP);
    }

    private static String deviceId(ECPublicKey publicKey) throws Exception {
        byte[] digest = MessageDigest.getInstance("SHA-256").digest(publicKey.getEncoded());
        return base64Url(digest);
    }

    private JSObject identity(KeyPair pair) throws Exception {
        ECPublicKey publicKey = (ECPublicKey) pair.getPublic();
        String x = base64Url(fixedCoordinate(publicKey.getW().getAffineX()));
        String y = base64Url(fixedCoordinate(publicKey.getW().getAffineY()));
        JSONObject jwk = new JSONObject();
        jwk.put("kty", "EC");
        jwk.put("crv", "P-256");
        jwk.put("x", x);
        jwk.put("y", y);

        // RFC 7638 canonical EC JWK member order: crv, kty, x, y.
        // deviceId remains unchanged for compatibility; authorization uses this
        // algorithm-independent public-key thumbprint on both Android and Windows.
        String canonicalJwk = "{\"crv\":\"P-256\",\"kty\":\"EC\",\"x\":\""
            + x + "\",\"y\":\"" + y + "\"}";
        String keyThumbprint = base64Url(MessageDigest.getInstance("SHA-256")
            .digest(canonicalJwk.getBytes(StandardCharsets.UTF_8)));

        JSObject result = new JSObject();
        result.put("deviceId", deviceId(publicKey));
        result.put("platform", PLATFORM);
        result.put("algorithm", "ES256");
        result.put("publicKey", jwk);
        result.put("keyThumbprint", keyThumbprint);
        return result;
    }

    private boolean requireOwnerSession(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي قبل استخدام مفتاح هوية الجهاز.");
            return false;
        }
        return true;
    }

    @PluginMethod
    public synchronized void getOrCreate(PluginCall call) {
        if (!requireOwnerSession(call)) return;
        try {
            call.resolve(identity(getOrCreateKeyPair()));
        } catch (Exception error) {
            call.reject("تعذّر تجهيز مفتاح هوية الجهاز المحمي؛ لم يتم تصدير المفتاح الخاص أو استبدال سجل موجود.");
        }
    }

    @PluginMethod
    public synchronized void signChallenge(PluginCall call) {
        if (!requireOwnerSession(call)) return;
        String challengeId = call.getString("challengeId");
        String nonce = call.getString("nonce");
        String requestedDeviceId = call.getString("deviceId");
        if (!validTokenPart(challengeId, 96) || !validTokenPart(nonce, 96)
            || !validTokenPart(requestedDeviceId, 96)) {
            call.reject("بيانات تحدي هوية المالك غير صالحة.");
            return;
        }
        try {
            KeyPair pair = getOrCreateKeyPair();
            String actualDeviceId = deviceId((ECPublicKey) pair.getPublic());
            if (!actualDeviceId.equals(requestedDeviceId)) {
                call.reject("معرّف الجهاز لا يطابق مفتاح الهوية المحمي.");
                return;
            }
            String payload = "MUKHBIRI-OWNER-BOOTSTRAP-V1\n"
                + challengeId + "\n" + nonce + "\n" + actualDeviceId + "\n" + PLATFORM;
            Signature signer = Signature.getInstance("SHA256withECDSA");
            signer.initSign(pair.getPrivate());
            signer.update(payload.getBytes(StandardCharsets.UTF_8));
            byte[] raw = derToP1363(signer.sign());
            JSObject result = new JSObject();
            result.put("deviceId", actualDeviceId);
            result.put("platform", PLATFORM);
            result.put("signature", base64Url(raw));
            call.resolve(result);
        } catch (Exception error) {
            call.reject("تعذّر توقيع تحدي هوية المالك داخل Android Keystore.");
        }
    }

    private static boolean validTokenPart(String value, int max) {
        return value != null && value.length() > 0 && value.length() <= max
            && value.matches("[A-Za-z0-9_-]+");
    }

    // Android Signature returns ASN.1 DER; WebCrypto ECDSA expects IEEE-P1363 r||s.
    private static byte[] derToP1363(byte[] der) {
        if (der == null || der.length < 8 || der.length > 80 || der[0] != 0x30) {
            throw new IllegalArgumentException("Invalid ECDSA DER sequence");
        }
        int position = 1;
        int sequenceLength = der[position++] & 0xff;
        if ((sequenceLength & 0x80) != 0 || sequenceLength != der.length - position) {
            throw new IllegalArgumentException("Non-canonical ECDSA DER sequence");
        }
        if (position >= der.length || der[position++] != 0x02) throw new IllegalArgumentException("Missing r integer");
        int rLength = der[position++] & 0xff;
        if (rLength < 1 || rLength > 33 || position + rLength > der.length) throw new IllegalArgumentException("Invalid r integer");
        byte[] r = Arrays.copyOfRange(der, position, position + rLength);
        position += rLength;
        if (position >= der.length || der[position++] != 0x02) throw new IllegalArgumentException("Missing s integer");
        int sLength = der[position++] & 0xff;
        if (sLength < 1 || sLength > 33 || position + sLength != der.length) throw new IllegalArgumentException("Invalid s integer");
        byte[] s = Arrays.copyOfRange(der, position, position + sLength);
        byte[] out = new byte[64];
        copyDerInteger(r, out, 0);
        copyDerInteger(s, out, 32);
        return out;
    }

    private static void copyDerInteger(byte[] integer, byte[] target, int offset) {
        if ((integer[0] & 0x80) != 0) throw new IllegalArgumentException("Negative ECDSA integer");
        int start = integer.length > 1 && integer[0] == 0 ? 1 : 0;
        int length = integer.length - start;
        if (length < 1 || length > 32) throw new IllegalArgumentException("ECDSA integer out of range");
        if (start == 1 && (integer[1] & 0x80) == 0) throw new IllegalArgumentException("Non-minimal ECDSA integer");
        System.arraycopy(integer, start, target, offset + 32 - length, length);
    }
}
