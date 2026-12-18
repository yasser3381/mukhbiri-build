'use strict';
// مزامنة ملفات الواجهة المشتركة إلى مجلد تطبيق Windows قبل التشغيل أو البناء.
const fs = require('fs');
const path = require('path');
module.exports = function syncUiAssets() {
  const root = path.resolve(__dirname, '..');
  const assets = ['index.html', 'ui-3d.css', 'ui-actions.js', 'extras-ui.js', 'lan-sync-ui.js', 'lan-sync-sha256.js', 'lan-sync-v2-core.js', 'lan-sync-v2-journal.js', 'daily-report-ledger.js', 'daily-report-migration.js', 'daily-report-ledger-adapter.js', 'lan-sync-v2-state-adapter.js', 'lan-sync-v2-transaction-coordinator.js', 'daily-report-migration-transaction.js', 'lan-sync-v2-android-snapshot-storage.js', 'lan-sync-v2-android-migration-backup-adapter.js', 'lan-sync-v2-android-migration-lock-provider.js', 'lan-sync-v2-persistence.js'];
  assets.forEach((name) => {
    const source = path.join(root, name);
    const target = path.join(__dirname, name);
    if (!fs.existsSync(source)) throw new Error('ملف الواجهة المشترك غير موجود: ' + source);
    fs.copyFileSync(source, target);
  });
  return assets;
};
if (require.main === module) {
  const copied = module.exports();
  console.log('تمت مزامنة ملفات واجهة Windows:', copied.join('، '));
}
