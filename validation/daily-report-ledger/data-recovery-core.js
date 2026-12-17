'use strict';
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriDataRecovery = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  function parseState(text) {
    if (typeof text !== 'string' || !text.trim()) return { status: 'missing', value: null };
    try {
      var value = JSON.parse(text);
      if (!value || typeof value !== 'object' || Array.isArray(value)
          || !value.settings || typeof value.settings !== 'object' || Array.isArray(value.settings)
          || !value.reference || typeof value.reference !== 'object' || Array.isArray(value.reference)) {
        return { status: 'invalid', value: null };
      }
      return { status: 'valid', value: value };
    } catch (_) {
      return { status: 'invalid', value: null };
    }
  }

  function classify(localText, durableText) {
    var local = parseState(localText);
    var durable = parseState(durableText);
    if (local.status === 'valid' && durable.status === 'valid') {
      if (localText === durableText) return { status: 'identical', local: local.status, durable: durable.status };
      return { status: 'conflict', local: local.status, durable: durable.status };
    }
    if (local.status === 'valid') return { status: 'local-only', local: local.status, durable: durable.status };
    if (durable.status === 'valid') return { status: 'durable-only', local: local.status, durable: durable.status };
    if (local.status === 'invalid' || durable.status === 'invalid') {
      return { status: 'no-valid-copy', local: local.status, durable: durable.status };
    }
    return { status: 'empty', local: local.status, durable: durable.status };
  }

  return { parseState: parseState, classify: classify };
});
