(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncAndroidBootstrap = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function fail(code, message) {
    var error = new Error(message);
    error.code = code;
    throw error;
  }

  async function bootstrap(options) {
    var opts = options || {};
    if (!opts.persistence || typeof opts.persistence.load !== 'function'
        || typeof opts.persistence.save !== 'function'
        || !opts.recovery || typeof opts.recovery.classify !== 'function'
        || typeof opts.recovery.parseState !== 'function'
        || typeof opts.writeLocalState !== 'function') {
      throw new TypeError('Persistence, recovery, and local-state adapters are required.');
    }

    var localText = opts.localText == null ? null : String(opts.localText);
    var legacyText = opts.legacyText == null ? null : String(opts.legacyText);
    var committedText = await opts.persistence.load();

    if (committedText !== null && committedText !== undefined) {
      var existingDecision = opts.recovery.classify(localText, committedText);
      if (existingDecision.status === 'identical') return { source: 'coordinator', seeded: false, reload: false };
      if (existingDecision.status === 'durable-only') {
        opts.writeLocalState(committedText);
        return { source: 'coordinator', seeded: false, reload: true };
      }
      if (existingDecision.status === 'conflict') {
        if (typeof opts.preserveConflict === 'function') {
          await opts.preserveConflict({ local: localText, durable: committedText });
        }
        fail('PERSISTENCE_CONFLICT', 'Local WebView data differs from the committed journal snapshot. Both copies were preserved; choose a recovery copy before continuing.');
      }
      fail('PERSISTENCE_STATE_INVALID', 'The local or committed application state is invalid. No copy was replaced.');
    }

    var decision = opts.recovery.classify(localText, legacyText);
    var seedText = null;
    if (decision.status === 'identical' || decision.status === 'local-only') seedText = localText;
    else if (decision.status === 'durable-only') seedText = legacyText;
    else if (decision.status === 'empty') return { source: 'empty', seeded: false, reload: false };
    else if (decision.status === 'conflict') {
      if (typeof opts.preserveConflict === 'function') {
        await opts.preserveConflict({ local: localText, durable: legacyText });
      }
      fail('PERSISTENCE_CONFLICT', 'Legacy local and durable application states differ. Both copies were preserved; choose a recovery copy before continuing.');
    } else {
      fail('PERSISTENCE_STATE_INVALID', 'No valid application state is available for safe journal migration.');
    }

    if (typeof seedText !== 'string' || opts.recovery.parseState(seedText).status !== 'valid') {
      fail('PERSISTENCE_SEED_INVALID', 'The selected legacy state is invalid and was not migrated.');
    }
    await opts.persistence.save(seedText);
    var verified = await opts.persistence.load();
    if (typeof verified !== 'string' || opts.recovery.parseState(verified).status !== 'valid') {
      fail('PERSISTENCE_VERIFY_FAILED', 'The migrated state could not be read back from encrypted journal storage.');
    }
    var reload = localText !== verified;
    if (reload) opts.writeLocalState(verified);
    return { source: 'coordinator', seeded: true, reload: reload };
  }

  return Object.freeze({ bootstrap: bootstrap });
});
