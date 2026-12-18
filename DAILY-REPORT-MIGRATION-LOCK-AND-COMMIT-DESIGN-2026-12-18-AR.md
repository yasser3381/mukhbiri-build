# عقد قفل وترحيل سجل التقارير اليومية — مواصفة تصميم

تاريخ المراجعة: 18 ديسمبر 2026  
النطاق: تصميم النقل الآمن إلى Android وWindows، وليس تفعيل الترحيل أو تعديل بيانات التطبيق.

## 1. الحالة والقرار

المصدر الحالي يحتوي على migration method ومحولات backup، لكنه لا يملك مسار commit آمناً مشتركاً بين عمليات التطبيق. Android OwnerData يستخدم حالياً AtomicFile وعمليات pathname، وMukhbiriOwnerSession بوابة جلسة process-local وليست OS lock. كما أن Android bridge وWindows main لا يستدعيان migrateDailyReportLedger في مسار التشغيل الذي تمت مراجعته.

مرشح Android في مستودع التحقق أثبت descriptor-relative OwnerData read/write/exists والاستعادة عبر Capacitor تحت native flock، لكنه ليس كود التطبيق الخاص ولا يثبت توافقه مع جميع سلوكيات التخزين الحالي. لذلك تبقى integrationEnabled=false ولا يجوز تشغيل migration تلقائياً.

## 2. ثوابت السلامة غير القابلة للتفاوض

1. لا كتابة أو حذف أو استبدال لبيانات المصدر أثناء preview.
2. لا auto-migration عند بدء التطبيق أو فتح صفحة الحساب أو استعادة الجلسة.
3. كل العمليات التي تتعامل مع OwnerData أو backup أو commit تمر عبر قفل نظام واحد متفق عليه، وليس Promise queue فقط.
4. القفل يغطي دورة كاملة: إعادة قراءة المصدر، التحقق من الجيل، إنشاء النسخة الاحتياطية والتحقق منها، commit، التحقق بعد الكتابة، وتثبيت نتيجة العملية.
5. لا يقبل أي native method token غير صالح أو منتهي أو لا يطابق عملية القفل الحالية. يجب ألا تعتمد الحماية على token عشوائي وحده من دون التحقق من حالة القفل الفعلية.
6. بعد backup وقبل commit، يعاد فتح/قراءة المصدر من التخزين الفعلي ويقارن fingerprint وgeneration بالمعاينة. أي اختلاف يوقف العملية دون كتابة.
7. لا تعتبر النسخة الاحتياطية ناجحة إلا بعد قراءة مستقلة والتحقق من operationId وsource bytes/hash وenvelope integrity.
8. لا يُعلن نجاح commit إلا بعد مزامنة بيانات الملف وبيانات المجلد وفق قدرات النظام، ثم read-back والتحقق من الجيل الجديد.
9. إذا حدث فشل بعد احتمال نشر الملف، تصنف النتيجة كـ published-but-unconfirmed وتُفحص الحالة تحت القفل؛ لا يعاد النشر عميانياً.
10. تبقى النسخة الاحتياطية محفوظة إلى أن يثبت اكتمال commit وإمكانية استعادة الجيل السابق. سياسة التنظيف منفصلة ومؤجلة.
11. لا يُغيّر عقد التشفير أو صيغة OwnerData أو هوية الملفات كأثر جانبي لهذا العمل.
12. لا يُفعّل integrationEnabled قبل اجتياز قبول Android وWindows وموافقة صريحة على التفعيل.

## 3. واجهة العملية المقترحة

### A. Preview — قراءة فقط

- فتح جلسة المالك والتحقق من الهوية.
- الحصول على snapshot متسق من المصدر الحالي دون تغييره.
- تشغيل migration adapter على snapshot في الذاكرة.
- إنتاج تقرير يتضمن blockers وcounts وsummary وsource fingerprint وsource generation ونسخة schema المقترحة.
- عدم إنشاء backup أو تغيير أي ملف أو مؤشر generation.

النتيجة يجب أن تكون قابلة للعرض للمستخدم، وتحتوي على معرف معاينة غير قابل لإعادة الاستخدام بعد تغير المصدر. لا تمنح preview أي إذن commit.

### B. Confirm — نية المستخدم

- يتطلب previewId أو fingerprint وتأكيداً صريحاً من واجهة المستخدم.
- التحقق من أن التأكيد يخص أحدث preview صالح ولم تنته صلاحيته.
- لا ينفذ التأكيد عملية كتابة وحده؛ يبدأ مسار commit الذي يعيد كل الفحوص تحت القفل.
- إذا تغير المصدر منذ preview، يرجع PREVIEW_STALE ويطلب معاينة جديدة.

### C. Commit — معاملة محمية

1. اقتناء OS lock حصري.
2. إصدار lock token/fencing generation مرتبط بالقفل الحالي.
3. إعادة قراءة المصدر من storage، والتحقق من fingerprint/generation مقابل preview.
4. إعادة تشغيل adapter أو التحقق من أن الناتج deterministic ومطابق للـpreview.
5. إنشاء backup للبايتات الأصلية الدقيقة، ثم fsync/close/read-back والتحقق من operationId وhash.
6. إعادة قراءة المصدر مرة أخرى قبل الكتابة؛ إذا اختلف، إيقاف العملية مع إبقاء backup وعدم تنفيذ commit.
7. كتابة الجيل الجديد عبر primitive استبدال ذري ومثبت الدليل، ثم مزامنة metadata والتحقق بالقراءة.
8. التأكد من أن generation النهائي يطابق المتوقع، وتسجيل نتيجة العملية.
9. إبقاء backup وفق سياسة retention معلنة؛ لا تحذفه ضمن commit الأول.
10. تحرير القفل في finally مع الحفاظ على الخطأ الأساسي إن فشل التنظيف أو الإغلاق.

لا يجوز استدعاء migrateDailyReportLedger القديمة مباشرةً من UI؛ يجب فصل preview وconfirm وcommit وجعل commit وحده يملك القفل وإعادة التحقق.

## 4. عقد Android

- إضافة Capacitor lock plugin أصلي مستقل، لأن المصدر الحالي لا يحتوي عليه.
- القفل يجب أن يكون OS-level ويعمل بين العمليات، مع سلوك موثق عند موت العملية. لا يكفي static synchronized أو Java monitor أو Promise queue.
- تثبيت parent directory وOwnerData directory عبر directory file descriptors، ورفض symlink أو inode replacement أو directory listing غير المؤكد.
- تمرير lock token لكل OwnerData methods ذات الصلة، بما فيها status وexists وread وwrite، والتحقق منه داخل native code قبل وبعد عمليات التخزين.
- ربط token بمالك القفل الحالي وبجلسة المالك. انتهاء جلسة المالك أو موت العملية أو تحرير القفل يبطل token.
- يجب أن يكون fencing generation متزايداً ودائماً، ولا يعاد استخدامه بعد restart. يحدد التنفيذ موضع تخزينه ومزامنته قبل اعتماد التصميم.
- يجب أن تبقى عمليات التشفير وKeystore منفصلة عن منطق القفل؛ لا يغير هذا التصميم مفتاح التشفير أو envelope format.
- لا يُنقل المرشح الحالي حرفياً قبل مقارنة سلوك AtomicFile الحالي، وسياسة .bak، ومسارات البيانات الفعلية، وإمكانية الاستعادة من الإصدارات السابقة.

## 5. عقد Windows

- لا يفترض أن قفل Java/Android أو flock متاح في Windows.
- يجب أن يقدم Electron main process native/OS lock primitive يدعم تعدد العمليات، تحرير القفل عند crash، ومنع stale writer عبر fencing generation.
- جميع عمليات OwnerData والنسخ الاحتياطي والcommit في Windows تمر عبر نفس lock service، وليس عبر عدة أقفال محلية غير مترابطة.
- يجب أن يثبت التنفيذ atomic replacement وdurability وread-back على نظام الملفات المدعوم، مع توثيق الفرق بين atomicity وdurability.
- لا يعتمد القبول على نجاح Node unit tests فقط؛ يلزم تشغيل على Windows فعلي/runner مدعوم مع إيقاف العملية قسرياً أثناء مراحل النشر والاستعادة.
- لا تُفترض دلالة fsync للمجلد أو rename من POSIX على Windows. يحدد التنفيذ primitives المدعومة ويختبر سلوكها الفعلي.

## 6. حالات الفشل المطلوبة

- مصدر تغير بعد preview وقبل اقتناء القفل.
- مصدر تغير بعد backup وقبل commit.
- process death قبل backup، أثناء كتابة backup، بعد نشر backup، أثناء كتابة الجيل الجديد، وبعد نشره وقبل read-back.
- فقدان lock token أو انتهاء جلسة المالك أو تحرير القفل أثناء العملية.
- فشل file sync، directory sync، close، rename/replace، read-back، cleanup.
- وجود .bak مع target سليم، target تالف، target مفقود، أو backup تالف.
- directory listing أو inode validation غير متاح.
- عمليتا كتابة متنافستان في عمليتين/نسختين منفصلتين.
- إعادة المحاولة بعد نتيجة published-but-unconfirmed.
- Windows force termination في المراحل المناظرة.

يجب أن تثبت الاختبارات أن البيانات القديمة أو الجديدة المعتمدة تبقى قابلة للاسترجاع، وألا يُعلن نجاح كاذب أو يضيع الخطأ الأساسي.

## 7. بوابات القبول قبل التفعيل

- [ ] API preview read-only موصول بالواجهة ويعرض blockers وfingerprint.
- [ ] confirm يتطلب فعل المستخدم ولا يمكن استدعاؤه تلقائياً.
- [ ] Android OS lock + fencing + pinned directory operations مطبقة في المصدر الفعلي.
- [ ] Windows OS lock + fencing + atomic replacement مطبقة في المصدر الفعلي.
- [ ] جميع OwnerData methods والنسخ الاحتياطي والcommit تشترك في lock contract.
- [ ] إعادة قراءة المصدر والتحقق من generation قبل وبعد backup مثبتة.
- [ ] استعادة .bak عبر bridge الحقيقي على Android، وعبر مسار Windows الحقيقي.
- [ ] اختبارات crash/restart والتنافس بين عمليات مستقلة على النظامين.
- [ ] اختبارات قبول تحفظ نسخة قديمة قابلة للاستعادة وتثبت صحة الجيل الجديد.
- [ ] مراجعة مستقلة لتغييرات المصدر وموافقة المستخدم على تفعيل التكامل.

## 8. خارج النطاق حالياً

- لا migration على بيانات المستخدم.
- لا تعديل للمستودع الخاص أو ملفات الإنتاج خلال مرحلة التصميم.
- لا تفعيل integrationEnabled.
- لا merge إلى main ولا نشر إصدار.
- لا إعادة تشغيل اختبارات ناجحة على commits نفسها، ولا إضافة اختبارات عامة تكرر إثباتاً قائماً دون إغلاق فجوة جديدة.

## 9. مصادر الحالة

- private source branch: feature/daily-report-backup-gate-contract-2026-12-13
- private source HEAD عند المراجعة: 26f05499fe51442a06b8baf4178504dadbd80792
- public validation branch: validation/daily-report-ledger-2026-12-11
- OwnerData Capacitor recovery validation: https://github.com/yasser3381/mukhbiri-build/actions/runs/50308804733
- نجاح هذا التشغيل يثبت المرشح المعزول فقط، ولا يثبت أن المصدر الخاص يطبق العقد أعلاه.


## 10. خريطة التنفيذ المستخرجة من المصدر الفعلي عند HEAD الخاص 26f05499

هذه الخريطة مبنية على قراءة الملفات الفعلية، وليست اقتراحاً عاماً. لا تعني أن التنفيذ قد بدأ في المستودع الخاص.

### Android — نقاط الربط الحالية والفجوات

| الملف | الموجود حالياً | المطلوب قبل أي ربط |
|---|---|---|
| \`MukhbiriOwnerDataPlugin.java\` | \`status/writeEncrypted/readEncrypted/existsEncrypted\`؛ الجلسة عبر \`MukhbiriOwnerSession.touch()\`؛ تخزين \`File\` و\`AtomicFile\` | إدخال lock token موثّق إلى جميع العمليات، وتوحيد الوصول عبر pinned directory FD، مع توافق/استعادة من ملفات AtomicFile القديمة |
| \`MukhbiriMigrationBackupPlugin.java\` | مخزن backup منفصل، AES-GCM وKeystore، نشر عبر \`Os.link\` ثم directory fsync وread-back؛ status يرجع integrationEnabled=false | استبدال النشر pathname-based بعملية native descriptor-relative مناسبة للأجهزة المدعومة؛ معالجة EACCES المثبتة على بيئة الاختبار؛ تمرير lock/fencing والتحقق من المجلد المثبت |
| \`MukhbiriOwnerSession.java\` | صلاحية جلسة process-local | ربط الجلسة بقفل OS وبـfencing token؛ لا تعتبر touch() قفلاً |
| \`android-bridge.js\` | wrappers لـOwnerData وMigrationBackup؛ \`createPersistence()\` ثم \`ensureReady()\` | لا تعرض commit حالياً؛ أضف preview/confirm عبر واجهة واضحة بعد اكتمال native lock؛ اجعل كل عمليات البيانات ذات الصلة تستخدم token نفسه |
| \`lan-sync-v2-persistence.js\` | \`migrateDailyReportLedger()\` عملية واحدة: load → adapt → ensureVerified backup → coordinator.save؛ Promise queue محلية لكل instance | فصل preview وcommit؛ قبول preview fingerprint/generation؛ قفل خارجي يغطي القراءة والنسخ والكتابة؛ إعادة القراءة بعد backup وقبل commit؛ التحقق النهائي من generation |

**ملاحظة دقيقة:** \`android-bridge.js\` يعرّف حالياً \`ownerDataWrite/Read/Exists\` من دون lockToken، ويستخدمها محول journal. لذلك لا يمكن إضافة القفل لمسار الترحيل وحده؛ يجب تحديث عقد محول OwnerData وكل المستهلكين كي لا تبقى كتابة موازية تتجاوز القفل.

### Windows — نقاط الربط الحالية والفجوات

| الملف | الموجود حالياً | المطلوب قبل أي ربط |
|---|---|---|
| \`desktop-windows/daily-report-migration-backup-store.js\` | ملف مؤقت حصري، fsync، وMoveFileExW مع MOVEFILE_WRITE_THROUGH على Windows، ثم read-back | لا يوفر قفلاً لمخزن البيانات الأساسي ولا fencing؛ يجب تحديد ضمان الاستبدال والاستعادة للـOwnerData/الجورنال نفسه |
| \`desktop-windows/daily-report-migration-backup-adapter.js\` | \`ensureVerified()\` للنسخة الاحتياطية فقط | الاحتفاظ به كطبقة backup؛ لا يعتبر transaction coordinator ولا lock |
| \`desktop-windows/main.js\` | يمرر backup adapter إلى createPersistence؛ IPC الحالي لـdata:save/load فقط | إضافة خدمة قفل داخل Main Process/OS، وIPC محمي للمعاينة والتأكيد والالتزام، مع التحقق من جلسة OWNER |
| \`desktop-windows/preload.js\` | يعرض save/load وبقية IPC؛ لا يعرض migration preview/confirm/commit | إضافة واجهة محدودة لا تسمح للrenderer بتمرير token أو مسارات ملفات أو بيانات تنفيذ غير موثوقة |
| \`lan-sync-v2-persistence.js\` | نفس one-phase migration والـPromise queue المحلية | فصل preview/commit وتوصيل lock provider مشترك بجميع عمليات load/save/migration |

### ترتيب التنفيذ الذي يمنع تجاوز القفل

1. **تثبيت عقد التخزين أولاً:** تحديد جميع عمليات read/write/conflict/restore/import التي تصل إلى الجورنال والـsnapshot وOwnerData. يجب ألا توجد قناة كتابة تتجاوز lock provider.
2. **تنفيذ lock provider لكل نظام:** Android native OS lock + pinned directory + fencing؛ Windows OS lock/transaction primitive داخل main process + fencing. لا نعيد استخدام flock على Windows ولا نفترض تكافؤ MoveFileExW مع قفل.
3. **تعديل persistence facade:** تمرير lock provider إلزامياً في وضع migration؛ جعل preview pure/read-only؛ حفظ fingerprint/generation؛ commit يعيد القراءة ويطابق المعاينة تحت القفل قبل وبعد backup.
4. **توصيل الواجهة:** Android bridge وWindows IPC/preload يعرضان preview ثم confirm؛ لا expose لعملية commit مباشرة أو تلقائية عند ensureReady/startup.
5. **ترحيل توافق البيانات:** اختبار قراءة الملفات الحالية التي أنشأها AtomicFile ومخازن الجورنال الحالية دون إعادة كتابة أو حذف؛ يجب أن تكون مرحلة التوافق read-only أولاً.
6. **اختبارات قبول مستهدفة مرة واحدة:** عملية ثانية تحاول الكتابة أثناء القفل، موت العملية في كل حد نشر، stale fencing، restore، ثم قبول شامل لكل نظام. لا يعاد الاختبار على نفس commit بعد النجاح.

### بوابة القرار الحالية

- Android: لا يوجد lock plugin في المصدر الخاص؛ OwnerData والنسخ الاحتياطية لا تستخدم token مشتركاً؛ migration غير موصول.
- Windows: backup adapter موصول كاعتماد فقط؛ لا lock provider، ولا IPC/preload للترحيل، ولا preview/confirm/commit.
- Persistence: migration الحالية one-phase ومحمية بصف Promise محلي فقط، ولا تعيد قراءة live source بعد backup.
- النتيجة: **لا يوجد نظام تشغيل مؤهل حالياً لتفعيل الترحيل**. يجب إكمال العقد في source الفعلي ثم التحقق على Android وWindows. لا تغييرات source أو migration أو release في هذه المراجعة.


## 11. فجوة إثبات Windows CI

- في private source، \`.github/workflows/test-pr.yml\` يشغّل \`windows-latest\` ويفحص \`desktop-windows/npm test\` ويبني development installer، لكنه مقيد بفرع واحد فقط: \`security/sync-token-storage-test-coverage-2026-11-26\`. لذلك لا يثبت تشغيله على فرع migration الحالي \`feature/daily-report-backup-gate-contract-2026-12-13\`.
- \`.github/workflows/build-windows.yml\` يعمل على \`main\` فقط، وبشرط أن يكون actor هو مالك المستودع؛ كما أن خطواته تشمل بناء/نشر إصدار Windows، ولذلك لا ينبغي استعماله كاختبار تجريبي على فرع feature.
- اختبارات \`desktop-windows/daily-report-migration-backup-store.test.js\` فيها مسار حقيقي لـMoveFileExW فقط عندما تكون \`process.platform === 'win32'\`; المسار الذي يعمل على POSIX يستعمل hard-link test stand-in، وليس دليلاً على سلوك Windows.
- النتيجة: توجد اختبارات وحدات لمحاكي عقد Windows، لكن لا يوجد ضمن مسار feature الحالي إثبات موثق أن native MoveFileExW ومسار Electron IPC/installer اجتازا قبولاً على Windows. لا نعلن Windows migration readiness.
- الإغلاق الصحيح لاحقاً: workflow تحقق مستقل على Windows runner لفرع migration، بلا نشر أو release، يشغل desktop tests والبناء التطويري فقط بعد اكتمال lock/preview/commit؛ لا نشغّل workflow main release على فرع feature.


## 12. استكمال مرشح Windows الموجود مسبقاً وربطه بعقد الترحيل

أظهر فحص ملفات harness أن مرشح Windows لم يكن مفقوداً كما أوحت قراءة المصدر الخاص وحده:
- \`windows-exclusive-file-lock-candidate.js\` موجود، ويستخدم CreateFileW بمشاركة صفرية وملف handle حصري، ويثبت الاختبار تشغيله على Windows runner.
- \`windows-atomic-text-storage-candidate.js\` موجود ويستخدم MoveFileExW بخياري REPLACE_EXISTING وWRITE_THROUGH، مع fsync للملف المؤقت وقراءة راجعة.
- تشغيل [50168144480](https://github.com/yasser3381/mukhbiri-build/actions/runs/50168144480) نفذ على Windows وUbuntu، وسجل 193 اختباراً ناجحاً على Windows. ملفات المرشحين والـworkflow كانت مطابقة حرفياً للـblob SHA عند HEAD الحالي؛ لم نكرر التشغيل.

الفجوة التي ظهرت بعد مقارنة المرشح مع \`daily-report-migration-transaction.js\`: عقد الترحيل يشترط \`reserveFence()\`، بينما مرشح Windows كان يوفر \`assertCurrent/close\` فقط. لذلك لا يمكن توصيله مباشرة بمعاملة الترحيل.

أُضيف إلى مرشح Windows:
- عداد fencing دائم مستقل \`<lockPath>.fence\`، يزيد تحت القفل الحصري، يرفض القيمة المشوهة أو المتجاوزة لـMAX_SAFE_INTEGER، ويستخدم التخزين الذري وread-back.
- اختبار Windows لزيادة fencing عبر عمليات قفل متعاقبة، ورفض استعمال handle بعد الإغلاق.
- اختبار موت عملية Node المالكة للتأكد أن helper process يلاحظ EOF ويغلق handle، ثم يستطيع مالك آخر أخذ القفل.
- اختبار تكاملي Windows-only يجمع فعلياً OS lock + fencing + backup store + MoveFileExW atomic snapshot replacement ضمن \`createMigrationTransaction\`.

هذه تغييرات harness فقط، ولا تجعل Windows production integration جاهزاً؛ ما زال المصدر الخاص لا يملك هذا الربط. الاختبارات الجديدة تنتظر تشغيل workflow على Windows runner بعد هذا commit.
