والبوابة الحالية إلى [مواصفة القفل والترحيل](https://github.com/yasser3381/mukhbiri-build/blob/validation/daily-report-ledger-2026-12-11/DAILY-REPORT-MIGRATION-LOCK-AND-COMMIT-DESIGN-2026-12-18-AR.md)، commit: `0928d21e6bb99fa87135e4cb404291372a2f7ca6`.
- القرار: لا يوجد Android أو Windows مؤهل لتفعيل الترحيل الآن. الأولوية ليست اختبارات أخرى؛ بل تنفيذ lock provider على كل نظام وربطه بجميع مسارات OwnerData/load/save/conflict/restore، ثم فصل preview عن commit وإعادة التحقق من generation. لم تُجرَ تغييرات مصدرية أو اختبارات جديدة في هذه الخطوة.


## Section 312 — تدقيق تغطية Windows على فرع الترحيل (18 ديسمبر 2026)

- فُحصت workflows الفعلية في private source عند HEAD `26f05499fe51442a06b8baf4178504dadbd80792`.
- `.github/workflows/test-pr.yml` يعمل على `windows-latest` ويشغّل `desktop-windows/npm test` ويبني development installer، لكنه مقيد بفرع `security/sync-token-storage-test-coverage-2026-11-26` وليس فرع migration الحالي.
- `.github/workflows/build-windows.yml` مقيد بـ`main` ويمتلك خطوات نشر release؛ لذلك لم أستخدمه ولم أشغله على فرع feature.
- اختبار Windows store يستخدم MoveFileExW الحقيقي فقط على Windows runner؛ في POSIX يستخدم test stand-in عبر hard-link. لا نعد نجاح POSIX دليلاً على Windows native behavior.
- أضيفت هذه الفجوة إلى مواصفة التنفيذ، commit `dc1b0cfbe074e52a301e5a0fe9e05649caddde00`.
- المطلوب قبل اعتماد Windows: workflow مستقل على Windows runner لفرع migration، لا ينشر ولا يرفع إصداراً، ويشغل الاختبارات والبناء التطويري بعد اكتمال عقد القفل والترحيل.
- لا تغييرات source أو اختبارات جديدة في هذه الخطوة؛ لا تشغيل workflow main ولا نشر. private HEAD بقي دون تغيير.


## Section 313 — استعادة مرشح Windows الموجود وإغلاق فجوة fencing

- فحص إضافي كشف أن harness العام يحتوي مسبقاً `windows-exclusive-file-lock-candidate.js` و`windows-atomic-text-storage-candidate.js`، وأن تشغيل [50168144480](https://github.com/yasser3381/mukhbiri-build/actions/runs/50168144480) على Windows وUbuntu نجح بـ193 اختباراً على Windows. تم التحقق من تطابق SHA لملفات المرشحين والـworkflow بين commit التشغيل وHEAD الحالي؛ لم يُعاد الاختبار.
- عند مطابقة lock contract مع `daily-report-migration-transaction.js` ظهر نقص حقيقي: عقد المعاملة يستدعي `reserveFence()`، لكن مرشح Windows لم يكن يوفّرها؛ لذلك اختبارات القفل/التخزين السابقة لم تكن اختبار تكامل مع commit protocol.
- أضيف إلى مرشح Windows عداد fencing دائم مع atomic write/read-back، واختبار لزيادة العداد عبر lock acquisitions ورفض stale handle.
- أضيف اختبار لموت عملية Node المالكة للتأكد من إغلاق helper handle عبر EOF، واختبار تكاملي Windows-only يجمع lock + fence + backup publication + atomic snapshot replacement عبر MoveFileExW.
- أُدرج الاختبار التكاملي الجديد في workflow `daily-report-ledger-validation.yml` (Ubuntu/Windows matrix). لم يُشغّل بعد؛ ينتظر نتيجة CI على commit التغيير.
- هذه التغييرات في harness العام فقط. مصدر التطبيق الخاص بقي عند HEAD `26f05499fe51442a06b8baf4178504dadbd80792`، ولم يتغير، ولا يوجد تفعيل أو نشر.


## Section 314 — نتيجة Windows الأولى وإصلاح اختبار موت العملية

- تشغيل Windows الجديد [50320100648](https://github.com/yasser3381/mukhbiri-build/actions/runs/50320100648) وصل إلى الاختبارات الجديدة:
  - fencing الدائم: نجح.
  - تكامل معاملة الترحيل Windows (قفل + backup + MoveFileExW snapshot): نجح.
  - اختبار موت عملية Node المالكة لم يبدأ فعلياً بسبب نقص import لـ`spawn` في ملف الاختبار (`spawn is not defined`).
- فشل الاختبار هنا في harness الاختبار فقط، وليس في قفل Windows أو معاملة الترحيل؛ تم إصلاح import في commit التالي. لا نعيد تشغيل commit الفاشل نفسه.
- تشغيل Android source-parity المتزامن [50320100732](https://github.com/yasser3381/mukhbiri-build/actions/runs/50320100732) تابع تلقائياً بسبب مسار workflow؛ لم أغيّر private source.


## Section 314 — إصلاح اختبار موت العملية ونجاح Windows transaction (18 ديسمبر 2026)

- التشغيلان السابقان [50319991928](https://github.com/yasser3381/mukhbiri-build/actions/runs/50319991928) و[50320100648](https://github.com/yasser3381/mukhbiri-build/actions/runs/50320100648) كشفا فشلاً اختبارياً محدداً في اختبار موت العملية المالكة: استدعاء `spawn` لم يكن مستورداً في ملف الاختبار. لم يكن فشل قفل Windows نفسه؛ اختبارات الحصرية وfencing ومعاملة الترحيل كانت ناجحة في ذلك التشغيل.
- أصلح استيراد `node:child_process` في الاختبار، ثم نجح التشغيل النهائي [50320315970](https://github.com/yasser3381/mukhbiri-build/actions/runs/50320315970):
  - Windows: `# pass 196`, `# fail 0`, `# skipped 0`.
  - Ubuntu: `# pass 186`, `# fail 0`, `# skipped 10` (اختبارات Windows-only المتوقعة).
  - اختبار موت العملية المالكة نجح، وكذلك اختبار التكامل الذي يجمع Windows OS lock + fencing + backup verified readback + atomic snapshot replacement.
- هذا نجاح مرشح Windows في harness، وليس دمجاً في تطبيق Windows الخاص.


## Section 315 — اكتمال Android source-parity candidate run (18 ديسمبر 2026)

- اكتمل تشغيل [50320316036](https://github.com/yasser3381/mukhbiri-build/actions/runs/50320316036) على commit `9439a25bcfaa973bceeb226122d3f859df39b5eb` بنتيجة GitHub Actions `success`.
- جميع خطوات الوظيفة `private-source-parity` اكتملت بنجاح، بما فيها حفظ/فحص لقطات المصدر الخاص، بناء المرشح المعزول في Debug وRelease، والتحقق من أن fault injection موجود في Debug APK فقط.
- نجحت اختبارات Capacitor bridge للمصادقة وهوية الجهاز، وAndroid encrypted persistence candidate، وregistered lock bridge، وbackup/shared-lock bridge على API 24، واختبارات directory lock والكتابة والاستعادة على API 24 وAPI 35، وعمليات atomic rename/replacement وread-back.
- سجل المحاكي: `Finished 121 tests` و`BUILD SUCCESSFUL`. توجد 4 حالات SKIPPED ظاهرة في السجل لاختبارات توافق مرتبطة بإصدارات/قدرات النظام؛ لذلك لا نصف النتيجة بأنها 121 اختباراً منفذاً كلها.
- سجل التشخيص يثبت أن hard-link عبر `Os.link` ما زال يفشل بـ`EACCES` في بيئة المحاكي. في المقابل، مسار `renameat2` نجح على API 35، وحالة API 24 غير المدعومة أغلقت بأمان دون fallback، كما نجحت مقارنة exclusive-create. لا نخلط نجاح المرشح البديل بإصلاح مسار hard-link القديم.
- هذا التشغيل يثبت المرشح المعزول والـbridge الخاص بالاختبارات فقط؛ لا يثبت أن التطبيق الخاص يملك lock plugin أو يمرر lock token إلى جميع OwnerData operations أو يطبق preview/confirm/commit. لم تتغير ملفات private source، وما زال `integrationEnabled=false`، ولا يوجد تفعيل migration أو merge أو release.
- بعد نتيجة Android وWindows، لم يعد هناك مبرر لإعادة تشغيل مجموعات الاختبارات نفسها على هذين الـcommits. الخطوة التالية ذات القيمة هي سد فجوة المصدر الفعلي: تنفيذ وتوصيل عقد القفل/المعاينة/التأكيد/الالتزام في فرع التطوير الخاص بعد مراجعة توافق التخزين والاستعادة، ثم إجراء قبول مستهدف واحد لكل نظام.