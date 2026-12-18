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
