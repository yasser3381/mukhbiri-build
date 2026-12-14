(function (root, factory) {
  var backup = typeof module === 'object' && module.exports
    ? require('./backup-core')
    : (root && root.MukhbiriBackup);
  var api = factory(root, backup);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriDailyReportMigrationBackup = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (root, backupCore) {
  'use strict';

  var FORMAT = 'mukhbiri-daily-report-migration-backup';
  var VERSION = 1;
  var MAX_SOURCE_BYTES = 25 * 1024 * 1024;
  var MAX_ENVELOPE_BYTES = 27 * 1024 * 1024;
  var ENVELOPE_KEYS = [
    'app', 'format', 'version', 'operationId', 'createdAt',
    'sourceEncoding', 'sourceBytes', 'sourceSha256', 'sourceText',
    'envelopeSha256'
  ];
  var HEX_256 = /^[a-f0-9]{64}$/;
  var OPERATION_ID = /^[a-f0-9]{32}$/;

  function fail(code, message) {
    var error = new Error(message);
    error.code = code;
    throw error;
  }

  function getCrypto() {
    if (root && root.crypto && root.crypto.subtle && root.crypto.getRandomValues) return root.crypto;
    if (typeof require === 'function') {
      try {
        var webcrypto = require('node:crypto').webcrypto;
        if (webcrypto && webcrypto.subtle && webcrypto.getRandomValues) return webcrypto;
      } catch (_) {}
    }
    fail('WEB_CRYPTO_UNAVAILABLE', 'A cryptographically secure Web Crypto implementation is required.');
  }

  function hasUnpairedSurrogate(text) {
    for (var i = 0; i < text.length; i += 1) {
      var code = text.charCodeAt(i);
      if (code >= 0xd800 && code <= 0xdbff) {
        var next = text.charCodeAt(i + 1);
        if (!(next >= 0xdc00 && next <= 0xdfff)) return true;
        i += 1;
      } else if (code >= 0xdc00 && code <= 0xdfff) {
        return true;
      }
    }
    return false;
  }

  function utf8(text) {
    if (typeof text !== 'string') fail('INVALID_TEXT', 'Backup content must be a UTF-8 string.');
    if (hasUnpairedSurrogate(text)) {
      fail('INVALID_TEXT', 'Backup content must not contain unpaired Unicode surrogates.');
    }
    if (typeof TextEncoder !== 'function') fail('TEXT_ENCODER_UNAVAILABLE', 'TextEncoder is required.');
    return new TextEncoder().encode(text);
  }

  function bytesToHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i += 1) out += bytes[i].toString(16).padStart(2, '0');
    return out;
  }

  async function sha256(bytes) {
    var digest = await getCrypto().subtle.digest('SHA-256', bytes);
    var digestBytes = new Uint8Array(digest);
    try {
      return bytesToHex(digestBytes);
    } finally {
      digestBytes.fill(0);
    }
  }

  async function sha256Utf8(text) {
    var bytes = utf8(text);
    try {
      return await sha256(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  function utf8ByteLength(text) {
    var bytes = utf8(text);
    try {
      return bytes.byteLength;
    } finally {
      bytes.fill(0);
    }
  }

  function canonicalUnsigned(envelope) {
    return {
      app: envelope.app,
      format: envelope.format,
      version: envelope.version,
      operationId: envelope.operationId,
      createdAt: envelope.createdAt,
      sourceEncoding: envelope.sourceEncoding,
      sourceBytes: envelope.sourceBytes,
      sourceSha256: envelope.sourceSha256,
      sourceText: envelope.sourceText
    };
  }

  function makeOperationId() {
    var bytes = new Uint8Array(16);
    try {
      getCrypto().getRandomValues(bytes);
      return bytesToHex(bytes);
    } finally {
      bytes.fill(0);
    }
  }

  function validStateText(sourceText) {
    var state;
    try { state = JSON.parse(sourceText); }
    catch (_) { fail('SOURCE_JSON_INVALID', 'The source snapshot is not valid JSON.'); }
    if (!backupCore || typeof backupCore.looksLikeState !== 'function' || !backupCore.looksLikeState(state)) {
      fail('SOURCE_STATE_INVALID', 'The source snapshot does not match the application state schema.');
    }
  }

  async function build(sourceText, options) {
    var source = utf8(sourceText);
    try {
      var opts = options || {};
      if (source.byteLength > MAX_SOURCE_BYTES) {
        fail('SOURCE_TOO_LARGE', 'The source snapshot exceeds the 25 MiB migration-backup limit.');
      }
      validStateText(sourceText);
      var operationId = opts.operationId || makeOperationId();
      if (typeof operationId !== 'string' || !OPERATION_ID.test(operationId)) {
        fail('INVALID_OPERATION_ID', 'operationId must be 128-bit lowercase hexadecimal.');
      }
      var createdAt = opts.createdAt || new Date().toISOString();
      if (typeof createdAt !== 'string' || !Number.isFinite(Date.parse(createdAt)) ||
          new Date(createdAt).toISOString() !== createdAt) {
        fail('INVALID_CREATED_AT', 'createdAt must be a canonical ISO-8601 UTC timestamp.');
      }
      var envelope = {
        app: 'mukhbiri',
        format: FORMAT,
        version: VERSION,
        operationId: operationId,
        createdAt: createdAt,
        sourceEncoding: 'utf-8',
        sourceBytes: source.byteLength,
        sourceSha256: await sha256(source),
        sourceText: sourceText
      };
      envelope.envelopeSha256 = await sha256Utf8(JSON.stringify(canonicalUnsigned(envelope)));
      var text = JSON.stringify(envelope);
      if (utf8ByteLength(text) > MAX_ENVELOPE_BYTES) {
        fail('ENVELOPE_TOO_LARGE', 'The migration-backup envelope exceeds the 27 MiB storage limit.');
      }
      return text;
    } finally {
      source.fill(0);
    }
  }

  async function parse(text) {
    if (typeof text !== 'string') fail('INVALID_ENVELOPE_TEXT', 'The migration-backup envelope must be text.');
    var encoded = utf8(text);
    try {
      if (encoded.byteLength > MAX_ENVELOPE_BYTES) {
        fail('ENVELOPE_TOO_LARGE', 'The migration-backup envelope exceeds the 27 MiB storage limit.');
      }
      var envelope;
      try { envelope = JSON.parse(text); }
      catch (_) { fail('ENVELOPE_JSON_INVALID', 'The migration-backup envelope is not valid JSON.'); }
      if (!envelope || typeof envelope !== 'object' || Array.isArray(envelope)) {
        fail('ENVELOPE_SCHEMA_INVALID', 'The migration-backup envelope root must be an object.');
      }
      if (Object.keys(envelope).sort().join('|') !== ENVELOPE_KEYS.slice().sort().join('|')) {
        fail('ENVELOPE_SCHEMA_INVALID', 'The migration-backup envelope has missing or unknown fields.');
      }
      if (envelope.app !== 'mukhbiri' || envelope.format !== FORMAT || envelope.version !== VERSION ||
          envelope.sourceEncoding !== 'utf-8' || typeof envelope.sourceText !== 'string' ||
          !Number.isSafeInteger(envelope.sourceBytes) || envelope.sourceBytes < 0 ||
          !OPERATION_ID.test(envelope.operationId || '') || !HEX_256.test(envelope.sourceSha256 || '') ||
          !HEX_256.test(envelope.envelopeSha256 || '') ||
          typeof envelope.createdAt !== 'string' || !Number.isFinite(Date.parse(envelope.createdAt)) ||
          new Date(envelope.createdAt).toISOString() !== envelope.createdAt) {
        fail('ENVELOPE_SCHEMA_INVALID', 'The migration-backup envelope fields are invalid or unsupported.');
      }
      if (JSON.stringify(envelope) !== text) {
        fail('ENVELOPE_NOT_CANONICAL', 'The migration-backup envelope is not in canonical JSON form.');
      }
      var source = utf8(envelope.sourceText);
      try {
        if (source.byteLength > MAX_SOURCE_BYTES || envelope.sourceBytes !== source.byteLength) {
          fail('SOURCE_LENGTH_MISMATCH', 'The source snapshot byte length does not match its metadata or exceeds the limit.');
        }
        if (await sha256(source) !== envelope.sourceSha256) {
          fail('SOURCE_DIGEST_MISMATCH', 'The source snapshot SHA-256 digest does not match.');
        }
        var expectedEnvelopeDigest = await sha256Utf8(JSON.stringify(canonicalUnsigned(envelope)));
        if (expectedEnvelopeDigest !== envelope.envelopeSha256) {
          fail('ENVELOPE_DIGEST_MISMATCH', 'The migration-backup envelope SHA-256 digest does not match.');
        }
        validStateText(envelope.sourceText);
        return Object.freeze({
          ok: true,
          operationId: envelope.operationId,
          createdAt: envelope.createdAt,
          sourceBytes: envelope.sourceBytes,
          sourceSha256: envelope.sourceSha256,
          envelopeSha256: envelope.envelopeSha256,
          sourceText: envelope.sourceText
        });
      } finally {
        source.fill(0);
      }
    } finally {
      encoded.fill(0);
    }
  }

  async function parseBytes(bytes) {
    if (!(bytes instanceof Uint8Array)) fail('INVALID_ENVELOPE_BYTES', 'The backup file must be supplied as Uint8Array bytes.');
    if (bytes.byteLength > MAX_ENVELOPE_BYTES) fail('ENVELOPE_TOO_LARGE', 'The migration-backup envelope exceeds the 27 MiB storage limit.');
    if (typeof TextDecoder !== 'function') fail('TEXT_DECODER_UNAVAILABLE', 'TextDecoder is required.');
    var text;
    try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
    catch (_) { fail('ENVELOPE_UTF8_INVALID', 'The migration-backup file is not valid UTF-8.'); }
    return parse(text);
  }

  return Object.freeze({
    FORMAT: FORMAT,
    VERSION: VERSION,
    MAX_SOURCE_BYTES: MAX_SOURCE_BYTES,
    MAX_ENVELOPE_BYTES: MAX_ENVELOPE_BYTES,
    build: build,
    parse: parse,
    parseBytes: parseBytes
  });
});
