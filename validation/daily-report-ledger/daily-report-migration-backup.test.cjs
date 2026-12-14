'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const backup = require('./daily-report-migration-backup');

const source = JSON.stringify({
  settings: { year: '2026/2027' },
  reference: { teachers: [] },
  dailyReports: [{ id: 'activity-1', date: '2026-12-11' }]
});
const options = {
  operationId: '0123456789abcdef0123456789abcdef',
  createdAt: '2026-12-11T12:00:00.000Z'
};

test('migration backup builds and verifies a versioned raw-source envelope', async () => {
  const text = await backup.build(source, options);
  const parsed = await backup.parse(text);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.operationId, options.operationId);
  assert.equal(parsed.createdAt, options.createdAt);
  assert.equal(parsed.sourceText, source);
  assert.equal(parsed.sourceBytes, Buffer.byteLength(source, 'utf8'));
  assert.match(parsed.sourceSha256, /^[a-f0-9]{64}$/);
  assert.match(parsed.envelopeSha256, /^[a-f0-9]{64}$/);
});

test('migration backup output is deterministic for a fixed operation ID and timestamp', async () => {
  assert.equal(await backup.build(source, options), await backup.build(source, options));
});

test('migration backup rejects malformed or unsupported source state', async () => {
  await assert.rejects(backup.build('{', options), error => error.code === 'SOURCE_JSON_INVALID');
  await assert.rejects(backup.build(JSON.stringify({ settings: {}, reference: [] }), options),
    error => error.code === 'SOURCE_STATE_INVALID');
});

test('migration backup rejects unpaired Unicode surrogates before UTF-8 hashing', async () => {
  const loneSurrogate = '\uD800';
  const invalidSource = '{"settings":{"label":"' + loneSurrogate + '"},"reference":{}}';
  await assert.rejects(backup.build(invalidSource, options),
    error => error.code === 'INVALID_TEXT');
});

test('migration backup rejects invalid operation IDs and timestamps', async () => {
  await assert.rejects(backup.build(source, { ...options, operationId: 'weak' }),
    error => error.code === 'INVALID_OPERATION_ID');
  await assert.rejects(backup.build(source, { ...options, createdAt: 'not-a-date' }),
    error => error.code === 'INVALID_CREATED_AT');
});

test('migration backup detects source byte tampering and truncation', async () => {
  const text = await backup.build(source, options);
  const envelope = JSON.parse(text);
  envelope.sourceText = envelope.sourceText.replace('activity-1', 'activity-2');
  await assert.rejects(backup.parse(JSON.stringify(envelope)),
    error => error.code === 'SOURCE_DIGEST_MISMATCH');
  await assert.rejects(backup.parse(text.slice(0, -12)),
    error => error.code === 'ENVELOPE_JSON_INVALID');
});

test('migration backup detects envelope metadata tampering and unknown fields', async () => {
  const text = await backup.build(source, options);
  const changed = JSON.parse(text);
  changed.operationId = '1123456789abcdef0123456789abcdef';
  await assert.rejects(backup.parse(JSON.stringify(changed)),
    error => error.code === 'ENVELOPE_DIGEST_MISMATCH');
  const unknown = JSON.parse(text);
  unknown.unexpected = true;
  await assert.rejects(backup.parse(JSON.stringify(unknown)),
    error => error.code === 'ENVELOPE_SCHEMA_INVALID');
});

test('migration backup rejects source length mismatch and non-canonical envelope JSON', async () => {
  const text = await backup.build(source, options);
  const changed = JSON.parse(text);
  changed.sourceBytes += 1;
  await assert.rejects(backup.parse(JSON.stringify(changed)),
    error => error.code === 'SOURCE_LENGTH_MISMATCH');
  await assert.rejects(backup.parse(' ' + text),
    error => error.code === 'ENVELOPE_NOT_CANONICAL');
});

test('migration backup parses strict UTF-8 bytes and rejects malformed UTF-8', async () => {
  const text = await backup.build(source, options);
  const parsed = await backup.parseBytes(new TextEncoder().encode(text));
  assert.equal(parsed.sourceText, source);
  await assert.rejects(backup.parseBytes(new Uint8Array([0xc3, 0x28])),
    error => error.code === 'ENVELOPE_UTF8_INVALID');
});

test('migration backup rejects UTF-8 BOM instead of silently stripping it', async () => {
  const text = await backup.build(source, options);
  const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
  await assert.rejects(backup.parseBytes(withBom),
    error => error.code === 'ENVELOPE_JSON_INVALID');
});

test('migration backup publishes explicit source and envelope size ceilings', () => {
  assert.equal(backup.MAX_SOURCE_BYTES, 25 * 1024 * 1024);
  assert.equal(backup.MAX_ENVELOPE_BYTES, 27 * 1024 * 1024);
});

test('migration backup rejects duplicate envelope keys like the Android parser', async () => {
  const text = await backup.build(source, options);
  const marker = '"app":"mukhbiri"';
  const duplicate = text.replace(marker, marker + ',"app":"mukhbiri"');
  await assert.rejects(backup.parse(duplicate),
    error => error.code === 'ENVELOPE_NOT_CANONICAL');

  const escapedDuplicate = text.replace(marker, marker + ',"\\u0061pp":"mukhbiri"');
  await assert.rejects(backup.parse(escapedDuplicate),
    error => error.code === 'ENVELOPE_NOT_CANONICAL');
});
