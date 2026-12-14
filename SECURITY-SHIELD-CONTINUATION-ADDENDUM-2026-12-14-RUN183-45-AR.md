# ملحق مواصلة العمل — حسم Run 183 وRun 45
**التاريخ:** 14 ديسمبر 2026  
**المستودع:** `yasser3381/mukhbiri-build`  
**الفرع:** `validation/daily-report-ledger-2026-12-11`  
**Commit الكود المختبر:** `3f76c313e856481e71fed137c0194123c4e8f350`  
**الملحق السابق:** [SECURITY-SHIELD-CONTINUATION-ADDENDUM-2026-12-14-AR.md](https://github.com/yasser3381/mukhbiri-build/blob/validation/daily-report-ledger-2026-12-11/SECURITY-SHIELD-CONTINUATION-ADDENDUM-2026-12-14-AR.md)

## 108. النتائج النهائية لتجربة build variant

### 108.1 Run 183 — Debug compile وInstrumentation
- Workflow: [49279757407](https://github.com/yasser3381/mukhbiri-build/actions/runs/49279757407)، رقم التشغيل 183.
- Job: `151619207270`، `compile-android-plugin`، النتيجة النهائية **completed / success**.
- جميع الخطوات نجحت، بما فيها Java/native compilation، وassembleDebug، وفحص مكتبات ELF المضمّنة لكل ABI، وإعداد المحاكي، وتشغيل Android instrumentation.
- سجل الاختبارات يثبت: `Starting 73 tests` ثم `Finished 73 tests` ثم `BUILD SUCCESSFUL`.
- هذه نتيجة Debug مؤكدة على commit `3f76c313...`، وتثبت أن تغيير تمرير متغيرات Gradle/CMake لم يمنع بناء Debug أو تشغيل مجموعة الاختبارات البالغ عددها 73.
- لا تعني النتيجة أن test hooks فُصلت من `src/main` أو أن Release خالٍ من test symbols؛ ذلك لم يُنفذ ولم يُفحص بعد.

### 108.2 Run 45 — Release build وDirectory Probe
- Workflow: [49279757255](https://github.com/yasser3381/mukhbiri-build/actions/runs/49279757255)، رقم التشغيل 45.
- Job: `151619206882`، `directory-filesystem-probe`، النتيجة النهائية **completed / failure**.
- الفشل وقع في خطوة بناء Release قبل إعداد المحاكي وقبل Directory Probe؛ الخطوتان اللاحقتان تم تخطيهما.
- تمت إعادة فحص سجل الوظيفة كاملاً. Gradle فشل أثناء حل اعتمادات مشروع `capacitor-android` بسبب HTTP **429 Too Many Requests** من Maven Central، وشمل ذلك عدة dependencies مثل protobuf وdagger وKotlin وASM وJDOM.
- لم يظهر في السجل CMake configure failure أو رفض من حارس `MIGRATION_BACKUP_VARIANT`. لذلك لا يجوز اعتبار Run 45 اختباراً فاشلاً لإعداد CMake؛ نتيجة Release variant ما زالت **غير محسومة** بسبب throttling خارجي.
- لا توجد نتيجة Directory Probe في Run 45 لأنه لم يبدأ أصلاً.

### 108.3 خلاصة تجربة المتغيرات
- Debug: نجاح مؤكد، مع 73/73 Android instrumentation tests.
- Release: غير محسوم؛ لم يصل البناء إلى نقطة تثبت `MIGRATION_BACKUP_VARIANT=RELEASE` و`MIGRATION_BACKUP_TEST_HOOKS=OFF`.
- لا تغيير في كود التطبيق الخاص، ولا في `main`، ولا في Keystore أو alias أو manifest أو release workflow. لم يحدث دمج أو نشر أو تفعيل للترحيل.
- لا نعيد Run 183 أو اختبارات Debug على commit نفسه؛ نتيجته ناجحة ونهائية.

### 108.4 الخطوة التالية المحددة
1. معالجة/تجاوز تعطل تنزيل الاعتمادات بصورة لا تغير منطق CMake ولا تخفض سلامة التحقق؛ ثم إجراء بناء Release جديد على commit مناسب.
2. إثبات سجل CMake أن Release يمرر `MIGRATION_BACKUP_VARIANT=RELEASE` و`MIGRATION_BACKUP_TEST_HOOKS=OFF`، ثم إكمال Release build.
3. بعد توفر نتيجة Release موثوقة، تنفيذ فصل hooks فعلياً: Debug يحتفظ بحالة fault injection داخل المكتبة نفسها التي تنفذ الاختبارات، وRelease يستبعد hooks وعداداتها من native وDEX.
4. إعادة اختبارات Debug المتأثرة على commit الفصل الجديد، ثم فحص DEX/ELF في Release، مع عدم تحويل native fault tests إلى mocks دون تصريح واضح.
5. بعد إغلاق harness فقط، مطابقة المصدر الخاص على HEAD الموثق `26f05499fe51442a06b8baf4178504dadbd80792`، ثم اختبارات PluginCall الحقيقية وبناء التطبيق الخاص واختبار التحديث من `2.0.39`.

### 108.5 المتبقي حتى النشر
لا يوجد APK إنتاجي جديد أو إصدار جاهز للنشر. المتبقي بالترتيب: حسم Release build بعد 429، إثبات إعداد OFF في Release، فصل hooks والتحقق من غيابها من DEX/ELF، مطابقة وتنفيذ تكامل المصدر الخاص، اختبارات PluginCall، بناء وتوقيع الإصدار واختبار التحديث من 2.0.39، ثم مراجعة الإصدار والنشر بعد موافقة صريحة. لا يوجد أساس موثوق لتحديد مدة زمنية أو موعد نشر الآن.


## 109. إجراء محدود لتجاوز throttling في Release validation

- مراجعة workflow `.github/workflows/android-migration-backup-directory-probe.yml` أكدت أن خطوة Release كانت تنفذ `assembleRelease --info` مرة واحدة فقط، بينما workflow Debug لديه إعادة محاولة محدودة في compile step.
- أضيفت إعادة محاولة موجهة لخطوة Release: بحد أقصى أربع محاولات، ولا تُعاد المحاولة إلا إذا احتوى سجل Gradle على HTTP 429 / Too Many Requests. التأخير تصاعدي 45 ثم 90 ثم 135 ثانية، مع إعادة استخدام Gradle dependency cache الذي يجهزه `gradle/actions/setup-gradle@v4`.
- أخطاء compilation أو CMake أو أي فشل لا يطابق HTTP 429 تخرج فوراً دون إعادة محاولة؛ لا يجري تجاهل الفشل ولا تغيير إعدادات variant أو مصادر الاعتماد.
- هذا تعديل في workflow الخاص بمستودع التحقق العام فقط، ولا يمس التطبيق الخاص أو release workflow الإنتاجي. دفع هذا التعديل إلى فرع التحقق يطلق workflow Directory Probe تلقائياً لأن ملف workflow نفسه ضمن مسارات trigger.
- **حالة التحقق:** تعديل retry لم يُختبر بعد. ننتظر تشغيل Actions الناتج عن commit الجديد. النجاح المطلوب ليس مجرد زوال 429؛ يجب أن يظهر سجل CMake صراحةً `MIGRATION_BACKUP_VARIANT=RELEASE` و`MIGRATION_BACKUP_TEST_HOOKS=OFF`، ثم نجاح assembleRelease، ثم نتيجة Directory Probe.
