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
- هذا تعديل في workflow الخاص بمستودع التحقق العام فقط، ولا يمس التطبيق الخاص أو release workflow الإنتاجي. ملف workflow نفسه موجود ضمن مسارات trigger، لكن تحديث رأس الفرع عبر GitHub API لم يُظهر تشغيل Actions جديداً مرتبطاً بالcommit `46ddb7d6489e977f7c83da880ec06afde3176753` عند التحقق؛ لذلك لا ندعي أن التعديل شُغّل تلقائياً.
- أُعيد تشغيل الوظيفة الفاشلة السابقة يدوياً كـ attempt 2 على Run `49279757255`، job `151624407554`، على commit الكود القديم `3f76c313e856481e71fed137c0194123c4e8f350`. هذا يعيد اختبار Release لمعرفة ما إذا كان 429 قد زال، لكنه يستخدم تعريف workflow القديم ولا يختبر منطق إعادة المحاولة الجديد.
- عند آخر فحص: checkout وJava وGradle وnpm install لـ Capacitor نجحت؛ تثبيت Android API 35 ما زال جارياً، وخطوة Release لم تبدأ بعد.
- **حالة التحقق:** تعديل retry الجديد غير مختبر بعد. النجاح المطلوب هو ظهور سجل CMake صراحةً `MIGRATION_BACKUP_VARIANT=RELEASE` و`MIGRATION_BACKUP_TEST_HOOKS=OFF`، ثم نجاح assembleRelease، ثم نتيجة Directory Probe. يلزم تشغيل النسخة الجديدة من workflow يدوياً أو عبر حدث push فعلي حتى نتحقق من retry logic.


## 110. حسم إعادة تشغيل Run 45 — Release وDirectory Probe نجحا

### 110.1 النتيجة النهائية
- Workflow: [Run 45](https://github.com/yasser3381/mukhbiri-build/actions/runs/49279757255)، المحاولة الثانية `run_attempt=2`.
- Job: `151624407554`، `directory-filesystem-probe`.
- Commit المختبر: `3f76c313e856481e71fed137c0194123c4e8f350`.
- الحالة النهائية من Actions API: **completed / success**. جميع خطوات الوظيفة التسع الأساسية اكتملت بنجاح، بما فيها Release build وتشغيل Directory Probe على المحاكي.
- سجل Gradle أظهر تمرير `-DMIGRATION_BACKUP_VARIANT=RELEASE` و`-DMIGRATION_BACKUP_TEST_HOOKS=OFF` في أوامر CMake لكل ABI التي ظهرت في السجل: `arm64-v8a` و`armeabi-v7a` و`x86` و`x86_64`.
- بناء Release انتهى بـ `BUILD SUCCESSFUL`. ثم انتهى بناء/تشغيل probe بنجاح أيضاً؛ لا توجد أخطاء HTTP 429 في هذه المحاولة.
- نتائج Directory Probe الموثقة:
  - `PROBE_PASS`: mkdir الحصري والتنافس، file fsync، rename، fsync لمجلد السجل والجذر، ورفض dangling symlink.
  - `PROBE_EXTENDED_PASS`: رفض الحالات غير المكتملة والمدخلات غير المتوقعة، حارس symlink، no-replace، وحالات crash المنطقية.
  - `DIR_FSYNC_EINTR_PASS`: إعادة المحاولة وتحرير descriptor.
  - `directory_handle_lifecycle`: استعادة baseline، إغلاق idempotent، رفض الاستخدام بعد الإغلاق، ورفض symlink/regular file والمكونات غير الصالحة.
  - اختبارات `renameat2`: رفض target موجود مع حفظ المصدر والهدف، نجاح النشر عند غياب الهدف، وسباق ينتج فائزاً واحداً و`EEXIST` للطرف الآخر مع مطابقة البايتات.
- لا يوجد في السجل ما يدل على اختبار انقطاع طاقة/إعادة تشغيل جهاز حقيقي؛ نقاط crash هنا محاكاة منطقية داخل probe، ويجب عدم توسيع دلالتها.

### 110.2 ما الذي حُسم وما الذي لم يُحسم
- حُسم أن Gradle/AGP مرّرا قيم Release المطلوبة إلى CMake، وأن Release build اكتمل، وأن Directory Probe نجح في هذه المحاولة.
- هذا التشغيل كان إعادة محاولة للـ workflow القديم على commit `3f76c313...`؛ لذلك **لم يختبر آلية retry الجديدة** المضافة في commit `46ddb7d...`. نجاحه يثبت أن هذا التشغيل تجاوز 429، لا أن منطق إعادة المحاولة الجديد قد جُرّب.
- تمرير `MIGRATION_BACKUP_TEST_HOOKS=OFF` لا يثبت وحده أن native hooks أو Java test methods غير موجودة في مخرجات Release. ما زال CMake source لا يثبت conditional exclusion فعلياً، ولم يُجرَ فحص DEX/ELF لإثبات الغياب.
- لم يتغير كود التطبيق الخاص أو مسار الإنتاج، ولم يحدث merge أو release أو تفعيل للترحيل.

### 110.3 الخطوة التالية — لا إعادة للاختبارات المحسومة
1. لا نعيد Run 183 ولا Run 45 على commit نفسه؛ نتيجتا Debug 73/73 وRelease/Directory Probe أصبحتا ناجحتين.
2. نراجع CMake وJNI وJava seams في نسخة التحقق لتصميم فصل hooks حقيقي: تبقى fault injection في Debug داخل نفس native library/state، وتُستبعد من Release فعلياً.
3. نطبق الفصل في فرع التحقق فقط، ثم نثبت Debug instrumentation على commit الفصل، ونفحص DEX وELF في Release بحثاً عن كل test-only methods/JNI symbols/state.
4. نختبر retry workflow الجديد على حدث فعلي قبل الاعتماد عليه، إن توفر مسار تشغيل موثوق؛ لا نعدّه مختبراً حالياً.

### 110.4 المتبقي حتى النشر
تم إغلاق عائق Release build/429 لهذه النسخة، وأُثبت تمرير قيم Release وتشغيل probe بنجاح. المتبقي: فصل hooks فعلياً وإثبات غيابها من DEX/ELF، اختبار Debug بعد الفصل، اختبار retry workflow الجديد أو الاستغناء عنه إذا لم يعد مطلوباً، ثم مطابقة نسخة التحقق مع المصدر الخاص واختبارات PluginCall وتكامل النسخ الاحتياطي، وبناء/توقيع الإصدار واختبار التحديث من 2.0.39. لا يوجد APK إنتاجي جديد ولا موعد نشر موثوق حتى الآن، ولن يتم الدمج أو النشر دون موافقة صريحة.


## 111. تدقيق سلامة شجرة الفرع واستعادتها قبل متابعة فصل hooks

- أثناء الاستعداد لفصل hooks، أظهر فحص Git tree أن رأس الفرع السابق `45bc86fed9ff7bb2d1a4c2558561c102e5a5beee` لم يكن يحتوي إلا على أربعة entries في الشجرة، بينما commit الكود الذي شغّل Run 183 وRun 45، وهو `3f76c313e856481e71fed137c0194123c4e8f350`، يحتوي على 97 entry. كانت ملفات harness الأساسية غير موجودة في شجرة رأس الفرع، لذلك أوقفت تنفيذ أي تعديل Java/C حتى لا نبني فوق شجرة ناقصة.
- استعدت شجرة التحقق كاملة من tree الخاص بالـ commit المختبر `3f76c313...`، مع الإبقاء على نسختي workflow ذي retry المحدود لـ HTTP 429 ومذكرة المواصلة الحالية التي تتضمن القسم 110. لم أعد كتابة ملفات التطبيق الخاصة أو أي بيانات إنتاج.
- تم حفظ الاستعادة في commit **`3b1d8639d5eb33032134da1dd00f1ce672a16b42`** على فرع `validation/daily-report-ledger-2026-12-11`.
- المقارنة البنيوية بعد الاستعادة: tree الأساس المختبر = 97 entry؛ tree الجديد = 98 entry. لا توجد مسارات من شجرة commit `3f76c313...` مفقودة. الاختلافات المقصودة في الملفات هي workflow الخاص بـ Directory Probe، الذي احتفظ بنسخة retry HTTP 429، وإضافة مذكرة RUN183-45 التي تحتوي القسم 110. ملفات CMake وJava وC والاختبارات أعيدت من commit المختبر دون تعديل.
- فحص المحتوى بعد الاستعادة أكد أن CMake ما زال يمرر variant guards فقط، وأن `NativeDirectoryOps.java` و`renameat2_probe.c` ما زالا يحتويان hooks الاختبارية؛ لم يبدأ فصلها بعد.
- دفع commit الاستعادة أطلق Actions تلقائياً:
  - Run **49283370876** (workflow 184، Android native compile/instrumentation)، job `151631629445`.
  - Run **49283371039** (workflow 108، Daily report ledger validation)، jobs `151631629270` و`151631629998`.
  - Run **49283370897** (workflow 47، Directory filesystem probe)، job `151631629427`.
- عند آخر فحص: Ubuntu ledger job اكتمل بنجاح، وWindows في خطوة الإكمال، بينما Android API 35 ما زال قيد التثبيت في وظيفتي Android؛ لم تظهر بعد نتائج البناء أو الاختبارات. هذه تشغيلات تحقق تلقائية على commit الاستعادة، وليست اختبارات فصل hooks.
- الخطوة التالية: انتظار نتائج التشغيلات الثلاثة؛ إذا اكتملت بنجاح، نبدأ فصل hooks على رأس الفرع المستعاد. يجب أن تبقى fault injection في Debug داخل نفس مكتبة native/state، مع استبعاد JNI setters وatomic fault state وJava bridge وPlugin hook من Release فعلياً، ثم إثبات ذلك بفحص DEX/ELF.
- لم يحدث تعديل في المستودع الخاص أو `main` أو release workflow الإنتاجي، ولم يحدث merge أو نشر أو تفعيل للترحيل.

### 111.1 المتبقي حتى النشر
لا يزال فصل hooks والتحقق من Debug/Release، ثم مطابقة المصدر الخاص واختبارات تكامل النسخ الاحتياطي وPluginCall، وبناء/توقيع الإصدار واختبار التحديث من `2.0.39`، ثم موافقة النشر. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق.


## 112. فصل hooks الاختبارية حسب Android build variant — التنفيذ الأولي

### 112.1 خط أساس الشجرة المستعادة
- على commit الاستعادة `3b1d8639d5eb33032134da1dd00f1ce672a16b42` اكتملت التشغيلات التالية بنجاح:
  - Run **184** / `49283370876`: Java/native compile وDebug APK وELF ABI verification، ثم Android instrumentation **73/73**.
  - Run **47** / `49283370897`: Release build، ثم Directory Probe **6/6**؛ ظهرت `PROBE_PASS` و`PROBE_EXTENDED_PASS` و`DIR_FSYNC_EINTR_PASS`.
  - Run **108** / `49283371039`: Ubuntu وWindows ledger/migration validation، كلاهما success.
- هذه النتائج تؤكد أن شجرة التحقق المستعادة تعمل قبل فصل hooks. لم تُعد هذه الاختبارات على commit نفسه.

### 112.2 التغيير المنفذ في فرع التحقق
- Commit التنفيذ: **`70b3e6eaba1d80c3a3bb94c307bf0481814866fc`**.
- أضيف تعريف CMake مشروط: لا يُعرّف `MIGRATION_BACKUP_TEST_HOOKS=1` إلا عندما تكون قيمة variant هي Debug/ON. Release/OFF لا يحصل على macro.
- في `renameat2_probe.c` أصبحت حالات atomic fault injection وعدادات descriptors ودوال JNI الخاصة بالحقن/القياس خلف `#ifdef MIGRATION_BACKUP_TEST_HOOKS`. مسارات Release تستخدم syscalls الفعلية وإعادة محاولة EINTR الحقيقية دون state أو setters الاختبارية.
- حُذفت كل واجهات `ForTest` وnative setter declarations من `NativeDirectoryOps.java` في `src/main`. أضيف `NativeDirectoryOpsTestHooks.java` تحت `src/debug/java`، ويستدعي نفس المكتبة الأصلية التي تنفذ العمليات؛ كما نُقلت إليه JNI exports الاختبارية.
- أزيل `directoryOpenedHookForTest` من Plugin الرئيسي. استُبدل بمراقب variant-specific: Debug يحتفظ callback الاختبارية، وRelease يحتوي implementation فارغاً بلا mutable test state أو setter.
- حُدّثت اختبارات Android instrumentation لتستخدم Debug bridge الجديد، ولم تُحوّل fault injection إلى mocks.
- أضيف `verify-release-no-test-hooks.sh` إلى Release workflow لفحص جميع ABI في APK، ورفض JNI test exports/atomic test state في ELF، ورفض Debug bridge أو test method markers في DEX.
- أضيفت مسارات Debug/Release الجديدة والـ verifier إلى path filters الخاصة بـ Directory Probe workflow.

### 112.3 مراجعة static قبل CI
- شجرة commit التنفيذ تحتوي على **112 entry**.
- فحص مصدر C آلياً أكد أن كل مراجع atomic fault state وعدادات الاختبار تقع داخل `MIGRATION_BACKUP_TEST_HOOKS`.
- أسماء JNI الـ 11 المصدّرة من C تطابق تماماً أسماء native declarations في Debug bridge؛ لا توجد دوال test JNI قديمة مرتبطة باسم `NativeDirectoryOps`.
- فحص `NativeDirectoryOps.java` وPlugin الرئيسي لم يجد أي `ForTest` أو `directoryOpenedHookForTest`.
- هذه مراجعة مصدرية فقط؛ لا تُعد دليلاً على نجاح compile أو غياب الرموز من APK حتى يكتمل CI وفحص artifact.

### 112.4 حالة CI على commit التنفيذ
- Run **185**، workflow ID `49285448856`, job `151638791564`: compile Java/native **success**، و`assembleDebug` **success**، وفحص ELF/ABI في Debug **success**. KVM setup نجح. Android filesystem instrumentation ما زال **in_progress**؛ لا توجد نتيجة tests نهائية بعد.
- Run **48**، workflow ID `49285448884`, job `151638791985`: إعداد Java/Gradle/SDK نجح، وخطوة Release build ما زالت **in_progress**. فاحص DEX/ELF وDirectory Probe لم يبدآ بعد.
- Run **108** السابق على commit الاستعادة `3b1d8639...` مكتمل success على Windows وUbuntu.
- لا نعلن فصل hooks ناجحاً حتى ينجح Debug instrumentation، ويكتمل Release build ثم verifier على APK فعلي، ثم ينجح Directory Probe.

### 112.5 المتبقي حتى النشر
إغلاق Run 185 وRun 48، ومعالجة أي compile/test/verifier failures دون خفض التغطية، ثم مراجعة DEX/ELF الناتجة والتأكد من عدم وجود hooks في Release. بعد ذلك تبقى مطابقة harness مع المصدر الخاص واختبارات PluginCall وتكامل النسخ الاحتياطي، ثم بناء/توقيع الإصدار واختبار التحديث من `2.0.39`، وموافقة النشر. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق.


## 113. حسم فصل hooks الاختبارية في Debug/Release — CI مكتمل

### 113.1 نتائج Debug على commit الفصل
- Run **185** / `49285448856`، job `151638791564`، على commit `70b3e6eaba1d80c3a3bb94c307bf0481814866fc` اكتمل بنجاح.
- سجل الوظيفة يؤكد Java/native compile وDebug APK وELF/ABI verification بنجاح، ثم Android instrumentation: `Starting 73 tests` و`Finished 73 tests` و`BUILD SUCCESSFUL`.
- لا حاجة لإعادة Run 185 على commit نفسه.

### 113.2 نتائج Release وفحص artifact الفعلي
- Run **48** / `49285448884`، إعادة المحاولة الثانية، job `151649116048`، اكتملت على commit الفصل نفسه بنجاح.
- المحاولة الأولى انتهت بعد أربع محاولات بسبب HTTP 429 من مستودع الاعتماديات. أُعيد تشغيل الوظيفة وحدها؛ في المحاولة الثانية اكتمل Release build دون تعديل الكود.
- سجل البناء يؤكد `BUILD SUCCESSFUL`.
- خطوة `Verify Release APK excludes test-only Java and native hooks` نجحت، وسجلت حرفياً: `Release APK contains no test-only Java bridge, JNI setters, or native fault state.` هذا إثبات من APK Release الناتج، لا استنتاج من إعداد CMake فقط.

### 113.3 Directory Probe
- في الوظيفة نفسها اكتملت خطوة Directory Probe بنجاح.
- السجل يؤكد `Starting 6 tests` و`Finished 6 tests` و`BUILD SUCCESSFUL`.
- ظهرت العلامات `PROBE_PASS` و`PROBE_EXTENDED_PASS` و`DIR_FSYNC_EINTR_PASS`، بما يشمل حالات إنشاء الدليل والتسابق والنشر ومزامنة المجلد وإعادة محاولة EINTR وتحرير descriptor.
- الخلاصة: فصل hooks حسب build variant اجتاز Debug instrumentation وRelease APK exclusion verifier وDirectory Probe على commit `70b3e6e`.

### 113.4 ما لم يُحسم بعد
- نجاح harness العام لا يثبت بعد أن المصدر الخاص `yasser3381/mukhbiri` يحتوي النسخة المطابقة من التغيير أو أن PluginCall/bridge مربوط فعلياً بمسار الترحيل.
- لا يوجد تفعيل للترحيل ولا تغيير بيانات ولا تعديل في المستودع الخاص نتيجة هذه الخطوة.
- لا يوجد APK إنتاجي موقع جديد، ولا نشر أو دمج.

### 113.5 المتبقي حتى النشر
1. مطابقة تنفيذ فصل hooks مع المصدر الخاص والفرع `feature/daily-report-backup-gate-contract-2026-12-13`، مع مراجعة الفروقات قبل أي نقل أو تغيير.
2. التحقق من PluginCall/bridge ومن أن إنشاء النسخة الاحتياطية يحدث قبل أول تغيير لبيانات الترحيل؛ لا تفعيل للترحيل أثناء الاختبار.
3. مراجعة release workflow والتوقيع دون المساس بمفتاح Keystore أو بياناته.
4. بعد الموافقة الصريحة فقط: بناء إصدار إنتاجي وتوقيعه، ثم اختبار التحديث من `2.0.39`، وبعدها قرار النشر.
- لا يوجد حتى الآن APK إنتاجي جديد أو موعد نشر موثوق. لا يُعد نجاح CI العام إذناً بالدمج أو النشر.


## 114. مراجعة التكامل الفعلي ومطابقة مصدر Android الخاص مع harness

### 114.1 نطاق المراجعة وحدودها
- تمت مراجعة المصدر الخاص yasser3381/mukhbiri على الفرع feature/daily-report-backup-gate-contract-2026-12-13، ورأسه وقت الفحص 26f05499fe51442a06b8baf4178504dadbd80792.
- تمت المقارنة مع harness العام على commit الفصل 70b3e6eaba1d80c3a3bb94c307bf0481814866fc.
- هذه مراجعة قراءة ومقارنة فقط؛ لم يتغير المستودع الخاص أو ملفات التطبيق أو إعدادات النشر.

### 114.2 ما هو موصول فعلاً في مسار بناء Android
- التصحيح المهم: طبقة android-bridge.js ليست مفقودة من مخرجات Android. prepare-www.js ينسخ ملفات JavaScript إلى www/ ويحقن android-bridge.js وطبقة Android storage/bootstrap داخل www/index.html.
- .circleci/config.yml يشغّل npm run prepare-www ثم npx cap sync android ثم node post-sync.js.
- post-sync.js ينسخ MukhbiriMigrationBackupPlugin.java إلى Android package ويسجّله في MainActivity عبر registerPlugin(MukhbiriMigrationBackupPlugin.class).
- لذلك ثبت وجود مسار تجهيز وتسجيل الإضافة الأصلية في بناء Android؛ لا يصح وصف المشكلة بأنها غياب تسجيل الإضافة أو عدم تحميل bridge.

### 114.3 بوابة النسخ الاحتياطي موجودة في طبقة persistence، لكن لا يوجد استدعاء تطبيقي لها
- lan-sync-v2-persistence.js ينشئ Android backup adapter تلقائياً من Capacitor.Plugins.MukhbiriMigrationBackup إذا كان plugin متاحاً.
- الدالة migrateDailyReportLedger() تنفذ بالترتيب: قراءة الحالة الحالية، التحقق/تحويل legacy state، استدعاء ensureVerified({operationId, sourceText})، التحقق من تطابق النص ومعرّف العملية وبصمتي SHA-256، ثم فقط استدعاء coordinator.save().
- اختبارات lan-sync-v2-persistence.test.cjs تثبت على مستوى الوحدة أن فشل النسخة يمنع الالتزام، وأن الترتيب المتوقع هو backup-verified -> journal-write -> snapshot-write. كما تختبر auto-binding باستخدام Capacitor plugin بديل/اختباري.
- لكن android-bridge.js لا يستدعي lanSyncPersistence.migrateDailyReportLedger()، ولا يصدّر هذه الدالة ضمن window.mukhbiriAPI. تهيئة persistence تستدعي ensureReady() فقط. واجهات bridge الحالية للنسخ الاحتياطي هي status/write/read منفصلة، ولا توجد منها وصلة تنفّذ ترحيل ledger.
- اختبار الوحدة الذي يستدعي f.persistence.migrateDailyReportLedger() صراحةً لا يثبت وجود مسار UI/Android production يستدعي الدالة. النتيجة الدقيقة: منطق البوابة موجود ومختبر كوحدة، لكن تشغيل ترحيل ledger عبر التطبيق غير مثبت وغير موصول في bridge الحالي.
- إضافة إلى ذلك، MukhbiriMigrationBackupPlugin.status() في المصدر الخاص ما زالت ترجع integrationEnabled: false. لا يجوز تحويلها إلى true لمجرد نجاح harness؛ يجب أن تعكس حالة ربط فعلية بعد إغلاق فجوة الاستدعاء والاختبارات.

### 114.4 فجوة مطابقة المصدر الخاص مع harness — لا تنسب نجاح CI إلى ملف غير مختبر
- ملف المصدر الخاص MukhbiriMigrationBackupPlugin.java حجمه 20,412 حرفاً، وSHA للملف bec2ff14de2f1e9b45d3ba1e60b174f94743c683.
- الملف الذي بُني واختُبر في harness Android هو validation/android-migration-backup-compile/app/src/main/java/dz/mukhbiri/app/MukhbiriMigrationBackupPlugin.java، حجمه 31,989 حرفاً، وSHA 51fc93c3ebda85501fb7d354b414e248dee4a63d. هذان ليسا الملف نفسه ولا نسخة متطابقة.
- نسخة harness تتضمن decodeUtf8Strict لرفض UTF-8 غير الصحيح، وفحص مفاتيح envelope الدقيقة ورفض المفاتيح المكررة قبل JSONObject، والتحقق الصارم من نوع sourceBytes، وعمليات directory-relative عبر NativeDirectoryOps.
- نسخة المصدر الخاص ما زالت تستخدم new JSONObject(text) مباشرةً مع optInt/optLong، ولا يظهر فيها duplicate-key scanner أو exact-key-set/type validation المطابق للـ harness. كما تستخدم new String(bytes, UTF_8) في مسارات التحقق/القراءة بدلاً من decoder صارم.
- نسخة المصدر الخاص تنفذ عمليات filesystem مباشرةً عبر android.system.Os، وفتح الدليل في syncDirectory يستخدم O_RDONLY فقط. أما harness فيستخدم NativeDirectoryOps وعمليات descriptor-relative، مع renameat2_probe.c وCMake variant guards.
- شجرة المصدر الخاص لا تحتوي المسارات NativeDirectoryOps.java أو renameat2_probe.c أو CMakeLists.txt التي اجتازت فحوص Debug/Release في harness. لذلك نتائج Run 185 وRun 48 تثبت سلامة harness الذي اختبرناه، ولا تثبت بعد سلامة/مطابقة ملف Java الذي ينسخه post-sync.js من المستودع الخاص.
- لا يُسمح بإغلاق هذه الفجوة عبر نسخ أعمى أو تبديل plugin في المصدر الخاص. المطلوب أولاً إعداد مقارنة method-by-method وخطة نقل مضبوطة إلى نسخة تحقق تبني الملف الخاص نفسه، مع الحفاظ على فصل Debug/Release والاختبارات دون تغيير format أو Keystore أو تفعيل الترحيل.

### 114.5 قرار العمل والخطوات التالية
1. إبقاء integrationEnabled=false والترحيل غير مفعّل؛ لا توجد وصلة تطبيقية مثبتة بعد.
2. إعداد اختبار تكامل يثبت أن المسار المستدعى من Android bridge/واجهة التطبيق يصل إلى migrateDailyReportLedger()، وأن backup verified يسبق journal/snapshot commit، وأن الفشل يبقي الحالة القديمة دون تغيير.
3. بناء harness ثانٍ/مسار تحقق يترجم نسخة plugin المطابقة للمصدر الخاص كما يجهزها post-sync.js، ثم اختبارها فعلياً. لا نخلط نتيجة NativeDirectoryOps harness الحالي مع كود Java الخاص غير المطابق.
4. إجراء مراجعة method-by-method للفروقات الصارمة (UTF-8، envelope keys/types/duplicates، directory handles، publication/read-back) وتحديد النقل المطلوب في فرع التحقق أولاً، لا في المستودع الخاص.
5. بعد اكتمال ذلك فقط، إعادة تقييم قيمة integrationEnabled وربط المسار، ثم مراجعة الاستعادة والقفل والتأكيد الصريح قبل أي تفعيل.

### 114.6 المتبقي حتى النشر
- حُسم فصل hooks في harness العام، لكن مطابقة plugin الخاص مع harness وربط استدعاء الترحيل بالتطبيق لم يُحسما.
- المتبقي: إغلاق فرق المصدر، إثبات مسار bridge/UI، اختبار plugin المطابق للمصدر الخاص، استكمال قفل العمليات والاستعادة والتأكيد الصريح، ثم مراجعة release signing دون المساس بالمفتاح، وبناء/توقيع إصدار جديد واختبار التحديث من 2.0.39 بعد موافقة صريحة.
- لا يوجد APK إنتاجي جديد أو موعد نشر موثوق. لا merge ولا تفعيل migration ولا نشر دون موافقة صريحة.


## 115. تدقيق شروط السماح بالترحيل قبل إضافة أي call site

- قارنت الدالة الحالية migrateDailyReportLedger() في lan-sync-v2-persistence.js مع ترتيب العملية الإلزامي في عقد DAILY-REPORT-MIGRATION-BACKUP-RESTORE.
- الدالة الحالية تقرأ الحالة من coordinator، تبني adapted state، تنشئ/تتحقق من النسخة الاحتياطية، ثم تستدعي coordinator.save(). هذا يثبت ترتيب backup-before-commit على مستوى instance واحدة.
- لكنها لا تستحوذ على قفل نظام تشغيل عابر للعمليات طوال backup + verify + migration + final verify. Promise queue داخل persistence لا توفر حصرية بين عمليتين أو مثيلين مستقلين.
- لا يوجد في توقيع الدالة أو جسمها مدخل/حالة تأكيد صريح من المستخدم؛ استدعاؤها ينفذ الالتزام مباشرة بعد نجاح backup.
- لا تعيد قراءة live state/generation بعد إكمال النسخة وقبل commit، ولا ترفض بناءً على fencing token أو تغير الحالة خلال نافذة backup.
- عقد التصميم نفسه يمنع auto-migration عند startup أو فتح صفحة الحساب، ويشترط قفل OS وإعادة قراءة الجيل ثم تأكيد المستخدم قبل commit. لذلك لا يكفي إضافة استدعاء للدالة إلى android-bridge أو زر UI الآن؛ ذلك سيكشف مساراً لم يستوفِ بعد شروط الأمان والتزامن.
- القرار: إبقاء الدالة غير مكشوفة وغير مستدعاة، مع إبقاء integrationEnabled=false. قبل أي ربط، يلزم تصميم API مرحلي يفصل preview عن confirm/commit، ويضيف قفل Android أصلياً عبر FileChannel.lock() مع fencing/revalidation، ثم يختبر التنافس والانقطاع وإعادة المحاولة والاستعادة. لا نضع زر تأكيد ولا ننفذ migration في هذه المرحلة.


## 116. إنشاء harness مستقل لبناء واختبار نسخة Android الخاصة نفسها

- لتجنب نسبة نجاح harness NativeDirectoryOps إلى Java source مختلف، أضيف مشروع تحقق مستقل في validation/android-migration-backup-source-parity.
- نُسخت إليه حرفياً ملفات المصدر الخاص من commit 26f05499fe51442a06b8baf4178504dadbd80792:
  - MukhbiriMigrationBackupPlugin.java — Git blob SHA bec2ff14de2f1e9b45d3ba1e60b174f94743c683.
  - MukhbiriOwnerSession.java — Git blob SHA ee2fc26f20be36db3e8ae9cc9d2514ed741c2fb2.
- أضيف verify-source-parity.sh للتحقق من Git blob IDs قبل البناء، كي لا تنحرف نسخة الاختبار بصمت عن المصدر الذي نريد قياسه.
- المشروع منفصل عن harness ذي NativeDirectoryOps ولا يستبدل ملفاته. يحتوي اختبار Android instrumentation أولياً للنشر الحصري دون استبدال، واكتشاف dangling symlink.
- أضيف workflow مستقل: .github/workflows/android-migration-backup-source-parity.yml. يثبت Capacitor Android 6.1.2 وAndroid API 35، ويتحقق من المصدر ثم يبني Debug وRelease ويشغّل اختبارات instrumentation.
- Commit إنشاء harness: 14b69ec50e424d94ddc1b36eacde97e2b51eb249.
- Run **1** / ID **49291421214**، job **151659564296**، بدأ على commit الإنشاء. عند آخر poll اكتمل checkout وJava وGradle setup؛ تثبيت Capacitor Android ما زال in_progress. لم تبدأ بعد خطوة source hash verification أو build أو emulator tests.
- هذه خطوة تحقق جديدة وليست نجاحاً بعد. لا APK إنتاجي، ولا تغيير في المصدر الخاص، ولا تعديل Keystore أو تفعيل migration.


## 118. نجاح بناء المصدر الخاص وإصلاح تشغيل اختبار المحاكي

- Run 3 / ID 49291933799 على commit e730e204936d9fd7ff9d560438b638b13b7c11c3:
  - تحقق source snapshot نجح.
  - تجميع Debug وRelease للـ plugin الخاص نجح: BUILD SUCCESSFUL.
  - تشغيل المحاكي اكتمل وأصبح boot completed.
  - خطوة instrumentation فشلت قبل تشغيل Gradle tests لأن script شغّل سطر cd وسطر gradle كأمرين منفصلين؛ لم ينتقل مجلد العمل إلى مشروع Gradle، وظهر: Directory '/home/runner/work/mukhbiri-build/mukhbiri-build' does not contain a Gradle build.
  - هذا خطأ workflow working-directory وليس فشل اختبار أو ترجمة.
- أصلحت script إلى أمر shell واحد: cd "$GITHUB_WORKSPACE/validation/android-migration-backup-source-parity" && gradle --no-daemon :app:connectedDebugAndroidTest.
- Commit إصلاح workflow: b7d5d3ce48bc78d377d731ba1ef9f26f57a0cee6.
- Run 4 / ID 49293795787، job 151667778296، بدأ على commit الإصلاح. عند آخر فحص كان checkout in_progress؛ لم تصل بعد إلى compile أو instrumentation.
- لا نعيد خطوات ناجحة من Run 3 بشكل يدوي؛ Run 4 هو التحقق بعد إصلاح workflow. يجب انتظار نتائج instrumentation الفعلية.
- لم يتغير أي ملف في المستودع الخاص، ولا إعداد Keystore، ولا مسار الإنتاج. integrationEnabled ما زال false والترحيل غير مفعّل.


## 119. تشخيص فشل Run 4 وتصحيح تنظيف اختبار الرابط الرمزي

- Run 4 / ID 49293795787، job 151667778296، على commit b7d5d3ce48bc78d377d731ba1ef9f26f57a0cee6:
  - source snapshot verification نجح.
  - بناء Debug وRelease للمصدر الخاص نجح.
  - المحاكي أقلع بنجاح.
  - لم تبدأ اختبارات instrumentation؛ فشل تجميع ملف MigrationBackupSourceParityTest.java بسبب استدعاء Os.unlink(String)، وهي دالة غير موجودة في android.system.Os ضمن SDK المستخدم.
  - هذا خطأ في cleanup داخل الاختبار المعزول، لا في plugin الخاص ولا في نتيجة البناء.
- فحصت fixture: الاستدعاء الوحيد غير المتوافق كان إزالة dangling symlink في finally. استبدلته بـ File.delete()، الذي يحذف رابط filesystem نفسه دون الحاجة إلى وجود الهدف.
- Commit الإصلاح: b28dad4795033f07f82860840b24f56f8b92eedf.
- Run 5 / ID 49295390266 على commit b28dad4795033f07f82860840b24f56f8b92eedf بدأ تلقائياً. عند آخر poll: checkout وJava setup نجحا، Gradle setup ما زال in_progress؛ لم تصل بعد إلى تثبيت Capacitor أو source verification أو build أو emulator instrumentation.
- لا نعيد Run 3 أو Run 4. ننتظر Run 5 لإثبات أن اختبار Android يُترجم ثم ينفذ فعلياً.
- نطاق العمل ما زال validation harness العام فقط. لم يتغير المستودع الخاص، ولم يتغير Keystore أو release workflow، وما زال integrationEnabled=false والترحيل غير مفعّل.
- المتبقي حتى النشر: نجاح اختبار المصدر الخاص على Android، ثم مراجعة الفروقات method-by-method، تصميم وإثبات OS lock مع generation/fencing وإعادة التحقق والتأكيد الصريح، ثم restore/recovery واختبارات التنافس والانقطاع، وبعدها مراجعة التوقيع وبناء إصدار جديد واختبار التحديث من 2.0.39 بموافقة صريحة. لا يوجد موعد نشر موثوق حالياً.


## 120. Run 5: تشخيص HTTP 429 وإعادة المحاولة المحدودة

- Run 5 / ID 49295390266، job 151673289248، على commit b28dad4795033f07f82860840b24f56f8b92eedf:
  - تثبيت Gradle وCapacitor Android وAndroid API 35 نجح.
  - تحقق exact private source snapshots نجح.
  - توقف بناء Debug/Release أثناء حل الاعتماديات؛ سجل Gradle HTTP 429 Too Many Requests من repo.maven.apache.org لعشرات الحزم، منها Kotlin وGson وASM وJDOM وcommons-codec.
  - لا توجد رسالة Java compiler أو خطأ source؛ لم يصل التنفيذ إلى build completion ولا إلى emulator/instrumentation. لا نصنف ذلك فشل كود.
- settings.gradle يحتوي Google-hosted Maven Central mirror قبل mavenCentral()، ومع ذلك رجع Gradle إلى Maven Central لبعض الاعتماديات. لم أضف mirror عشوائياً أو أغير نسخ الاعتماديات قبل فهم سجل repositories؛ تجنباً لتغيير provenance أو إدخال مصدر غير موثوق.
- أعدت تشغيل الوظيفة الفاشلة فقط عبر GitHub Actions job rerun، دون إعادة أي job ناجح أو تعديل ملفات المشروع. ننتظر هل 429 مؤقتة مع الاستفادة من cache.
- Run 5 لا يزال غير ناجح حتى يكتمل build ثم instrumentation؛ لا توجد نتيجة اختبار Android بعد.
- لم يتغير مصدر التطبيق الخاص أو Keystore أو مسار الإنتاج؛ integrationEnabled=false والترحيل غير مفعّل.
- المتبقي حتى النشر: إثبات بناء واختبار exact private plugin، مراجعة الفروقات الأمنية، تصميم OS lock وgeneration/fencing وإعادة التحقق والتأكيد الصريح، restore/recovery والتنافس والانقطاع، ثم توقيع وبناء إصدار جديد واختبار التحديث من 2.0.39 بعد موافقة صريحة. لا يوجد موعد نشر موثوق.



## 121. Run 5 exact-source instrumentation — فشل hard-link مع تصحيح fixture

- اكتملت إعادة محاولة Run 5 / ID 49295390266، job 151675742659، على commit `b28dad4795033f07f82860840b24f56f8b92eedf`.
- تحقق بصمات المصدر الخاص نجح: plugin SHA `bec2ff14de2f1e9b45d3ba1e60b174f94743c683` وowner-session SHA `ee2fc26f20be36db3e8ae9cc9d2514ed741c2fb2`.
- بناء Debug وRelease نجح. المحاكي Android API 35 أقلع، وبدأ الاختباران فعلياً.
- انتهى الاختبار `exactSourcePluginPublishesExclusivelyAndNeverReplaces` بفشل عند `Os.link`: `android.system.ErrnoException: link failed: EACCES (Permission denied)`. اختبار dangling symlink اكتمل ضمن العدد الإجمالي 2، لكن Gradle task انتهى failure. لا نصنف هذا نجاحاً ولا ننسبه مباشرة إلى خطأ plugin قبل عزل سبب رفض hard-link.
- راجعت موضع الكتابة: الإنتاج ينشئ مجلد النسخ تحت `getFilesDir()/mukhbiri-migration-backups`، بينما fixture السابقة كانت تنشئ مجلد الاختبار تحت `getCacheDir()`. هذا عدم تطابق في بيئة الاختبار مع مسار التخزين الفعلي.
- صححت fixture فقط لتنشئ مجلدها المؤقت تحت `getFilesDir()`، مع بقاء plugin الخاص المنسوخ حرفياً دون أي تعديل. التغيير محفوظ في commit `ec0ddd0b742d67dc38bac77f9d94f10e24099329`.
- أطلق التغيير Run 6 / ID `49298315455`، job `151683567903`. عند كتابة هذا القسم: checkout وJava setup اكتملتا، وGradle setup قيد التنفيذ؛ لم يبدأ بعد source verification أو build أو instrumentation.
- تفسير EACCES على أنه مجرد فرق cache/files غير مثبت حتى الآن؛ Run 6 هو الاختبار الفاصل. إذا استمر الفشل، نضيف تشخيصاً منفصلاً لملكية الدليل وصلاحياته ونتيجة hard-link البسيطة، ولا نغيّر طريقة النشر في المصدر الخاص ولا نتجاوز الاختبار.
- لم يتغير المستودع الخاص أو Keystore أو release workflow. بقي `integrationEnabled=false` والترحيل غير مفعّل.

### 121.1 المتبقي حتى النشر
- إكمال Run 6 بنجاح لاختبارات المصدر الخاص؛ ثم مقارنة method-by-method للفجوات الأمنية بين هذا المصدر ونسخة hardening.
- تصميم وإثبات OS lock وgeneration/fencing وإعادة التحقق والتأكيد الصريح قبل أي call site؛ ثم restore/recovery واختبارات التنافس والانقطاع.
- مراجعة توقيع Release دون المساس بالمفتاح، ثم بناء/توقيع إصدار جديد واختبار التحديث من `2.0.39` بعد موافقة صريحة.
- لا يوجد APK إنتاجي جديد أو موعد نشر موثوق. لا merge أو تفعيل migration أو نشر.


## 122. Run 6: عزل سبب EACCES في hard-link

- Run 6 / ID `49298315455`، job `151683567903`، على commit `ec0ddd0b742d67dc38bac77f9d94f10e24099329` اكتمل بالفشل.
- تحقق بصمات المصدر الخاص نجح، وبناء Debug وRelease نجح، والمحاكي Android API 35 أقلع، وبدأ اختبارا instrumentation.
- اختبار `exactSourcePluginPublishesExclusivelyAndNeverReplaces` فشل مرة أخرى عند `Os.link(temporary, target)` مع `EACCES (Permission denied)`. اختبار dangling symlink اكتمل. لذلك تغيير fixture من cacheDir إلى filesDir لم يعالج الرفض، ولا نعتبر اختبار النشر الحصري ناجحاً.
- مراجعة المصدر المطابق أظهرت أن `writeExclusiveDurable` ينشئ temporary file وtarget داخل المجلد نفسه تحت app files dir، ثم يستخدم hard-link كعملية no-replace. لا توجد في الاختبار الحالي أدلة كافية لتحديد هل EACCES من سياسة/نظام ملفات المحاكي أو من خصائص الدليل أو من عملية plugin.
- أضفت اختبار تشخيص منفصل `diagnoseAppPrivateHardLinkCapability` في harness فقط: ينشئ ملفاً عادياً داخل مجلد app-private نفسه، يسجل uid/mode/device للدليل والملف، ثم يجرب hard-link مستقلاً ويسجل errno أو تطابق inode. هذا يميز قدرة النظام الأساسية عن فشل مسار plugin.
- Commit التشخيص: `4d0eb02244b15f50add7e97a1a02c76078b417c2`.
- Run 7 / ID `49299586758`، job `151688036127` بدأ لهذا commit. عند تحديث هذه المذكرة كان job قيد التنفيذ في مرحلة الإعداد؛ لم تصل بعد نتائج build أو instrumentation.
- لا نبدل hard-link إلى rename أو API آخر بناءً على التخمين؛ يجب أولاً معرفة نتيجة اختبار القدرة المستقل. إن نجح hard-link المستقل وفشل مسار plugin، نفحص file/directory ownership/mode والمسارات الدقيقة. وإن فشل المستقل أيضاً، نوثق قيد بيئة المحاكي ونبحث عن بيئة Android أخرى/اختبار جهاز قبل استنتاج خلل في المصدر.
- لم يتغير المستودع الخاص أو Keystore أو release workflow، وما زال `integrationEnabled=false` والترحيل غير مفعّل.

### 122.1 المتبقي حتى النشر
- حسم تشخيص hard-link في Run 7 وإكمال اختبار المصدر الخاص دون تجاوز الفشل.
- مقارنة method-by-method لفجوات envelope/UTF-8/filesystem، ثم تصميم OS lock وgeneration/fencing وإعادة التحقق والتأكيد الصريح قبل أي ربط.
- اختبار restore/recovery والتنافس والانقطاع، ومراجعة release signing دون المساس بالمفتاح.
- بناء/توقيع إصدار جديد واختبار التحديث من `2.0.39` ثم موافقة صريحة للنشر. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق.


## 123. Run 7: عائق Maven Central وإصلاح ترتيب مستودع الاعتماديات

- Run 7 / ID `49299586758`، job `151688036127`، على commit `4d0eb02244b15f50add7e97a1a02c76078b417c2` لم يصل إلى build أو instrumentation. بعد نجاح setup وAndroid API 35 والتحقق من بصمات المصدر، فشل Gradle أثناء حل `:capacitor-android:classpath` بسبب HTTP 429 متكرر من `repo.maven.apache.org`.
- أعدت الوظيفة الفاشلة وحدها مرة واحدة. تكررت 429 على مجموعة من الاعتماديات (Kotlin, ASM, Gson, Protobuf, JDOM وغيرها)، ولذلك لم يُنفذ اختبار hard-link التشخيصي. لا توجد نتيجة جديدة عن قدرة hard-link في app-private storage.
- راجعت `settings.gradle` وسجل Gradle. مرآة Google-hosted Maven Central كانت موجودة في settings repositories، لكن classpath الخاص بمشروع Capacitor يعرّف مستودعات buildscript على مستوى المشروع؛ لم تكن المرآة مضمونة أن تسبق `mavenCentral()` في هذا النطاق.
- أضفت init script للـ Gradle يحقن مرآة Google-hosted Maven Central أولاً في buildscript.repositories وproject.repositories قبل تقييم ملفات المشاريع، ثم مررت `--init-script` إلى build Debug/Release وإلى instrumentation. لا تغيير لإصدارات الاعتماديات ولا نسخ بديلة مجهولة المصدر.
- commit إصلاح workflow: `ef30d9fe744c5bc884d4ecc22936fbf33522a028`.
- بدأ Run 8 / ID `49303376956`، job `151701324547`، على هذا commit. آخر فحص: checkout بدأ، وبقية الخطوات لم تبدأ بعد؛ لم يصل بعد إلى تحقق المصدر أو البناء.
- لا نعتبر هذا إصلاحاً ناجحاً حتى يثبت السجل أن Gradle استخدم المرآة وأن build ثم instrumentation اكتملتا. إذا استمر 429، نفحص عنوان المستودع وسبب fallback بدلاً من إضافة مرايا عشوائية أو تغيير الإصدارات.
- لم يتغير مصدر التطبيق الخاص أو Keystore أو أي مسار إنتاجي. `integrationEnabled=false` وما زال migration غير مفعّل.

### 123.1 المتبقي حتى النشر
- إكمال Run 8: إثبات حل الاعتماديات، بناء Debug/Release، ثم تشغيل تشخيص hard-link المستقل واختبار exact-source plugin.
- حسم فجوات المصدر الخاص مقارنةً بـ hardening harness، ثم تصميم وإثبات OS lock وgeneration/fencing وإعادة القراءة والتأكيد الصريح قبل ربط migration.
- اختبار restore/recovery والتنافس والانقطاع، ومراجعة release signing دون تغيير Keystore.
- بناء/توقيع إصدار جديد واختبار التحديث من `2.0.39` ثم الحصول على موافقة صريحة للنشر. لا APK إنتاجي جديد ولا موعد نشر موثوق حتى الآن.


## 124. Run 8: البناء تجاوز 429، لكن hard-link بقي فاشلاً

- Run 8 / ID `49303376956`، job `151701324547`، على commit `ef30d9fe744c5bc884d4ecc22936fbf33522a028`:
  - setup وAndroid API 35 والتحقق من source parity نجحت.
  - إعداد Gradle init script نجح.
  - بناء exact private plugin في Debug وRelease اكتمل بنجاح؛ لم تعد 429 عائقاً في هذا التشغيل.
  - أقلع emulator Android 15 وبدأت 3 اختبارات instrumentation.
  - `exactSourcePluginPublishesExclusivelyAndNeverReplaces` فشل مجدداً عند `Os.link` مع `EACCES (Permission denied)`.
  - انتهى العدد: 3 اختبارات، مع فشل اختبار النشر الحصري. لذلك Run 8 ليس نجاحاً كاملاً.
- اختبار `diagnoseAppPrivateHardLinkCapability` موجود ضمن الاختبارات الثلاثة، لكنه يسجل نتيجة `Os.link` في Android logcat، والـ workflow لم يكن يطبع هذا logcat ضمن مخرجات الوظيفة. لذلك لا أستنتج من نجاح الاختبار التشخيصي وحده أن hard-link نجح؛ الاختبار الحالي يعتبر أي errno حقيقي نتيجة تشخيصية ناجحة.
- أضفت في commit `86f0f6857b94feee9b198aa0c1f7b02baa3b08b9` خطوة تطبع `adb logcat -d -s MigrationBackupParity:I` بعد instrumentation حتى عند فشل Gradle، مع الحفاظ على exit code الأصلي. الهدف قراءة uid/mode/device ونتيجة hard-link المستقل دون تغيير plugin الخاص.
- آخر تحقق من Actions لهذا commit لم يعرض run بعد؛ ننتظر تسجيله وتشغيله. لم يبدأ أي تعديل في مصدر التطبيق الخاص.
- نتيجة البناء الإيجابية تخص ترجمة exact source في harness فقط، ولا تعني أن Android instrumentation أو التكامل الإنتاجي ناجحان.
- ما زال `integrationEnabled=false` والترحيل غير مفعّل.

### 124.1 المتبقي حتى النشر
- قراءة تشخيص hard-link المستقل من logcat بعد workflow الذي يطبع السجل؛ ثم تقرير هل البيئة تمنع hard-link أم أن الفشل خاص بمسار plugin.
- حسم اختبار المصدر الخاص ومقارنة method-by-method للفجوات الأمنية مع hardening harness.
- تصميم وإثبات OS lock وgeneration/fencing وإعادة القراءة والتأكيد الصريح قبل أي ربط migration، ثم اختبارات restore/recovery والتنافس والانقطاع.
- مراجعة release signing دون تغيير Keystore، وبناء/توقيع إصدار جديد واختبار التحديث من `2.0.39` بعد موافقة صريحة. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق.


## 125. Run 9: تأكيد أن إصلاح مجلد العمل لم يدخل إلى script فعلياً

- Run 9 / ID **49304771053**، job **151706175765**، على commit **86f0f6857b94feee9b198aa0c1f7b02baa3b08b9** اكتمل بالفشل في خطوة instrumentation.
- تحقق exact private source snapshots نجح، وبناء Debug وRelease نجح، والمحاكي Android API 35 أقلع. لكن سجل الـ runner أظهر أن `cd` و`gradle` نُفذا كسطرين منفصلين بواسطة `android-emulator-runner`؛ لذلك لم ينتقل مجلد العمل إلى مشروع Gradle، وظهر مجدداً أن مجلد المستودع الجذر لا يحتوي `settings.gradle`.
- لم تبدأ اختبارات Android إطلاقاً، ولم يظهر logcat التشخيصي. لذلك لا توجد نتيجة جديدة عن `HARDLINK_DIAG` أو `EACCES`؛ ولا يجوز وصف Run 9 بأنه فشل في كود plugin أو في hard-link.
- فحصت ملف workflow الفعلي على رأس الفرع، واتضح أن التعديل السابق أبقى `cd` و`gradle` في أسطر منفصلة داخل `script`. أصلحت ذلك الآن بجعل تغيير المجلد وتشغيل Gradle والتقاط logcat وحفظ exit status ضمن **سطر shell واحد** باستخدام `&& { ...; }`، بحيث تنفذ في shell واحد.
- التعديل محصور في ملف workflow داخل مستودع التحقق العام. لا تغيير في plugin الخاص أو بيانات التطبيق أو Keystore أو `integrationEnabled`؛ ما زال ترحيل البيانات غير مفعّل.
- commit هذا التصحيح والمذكرة سيُسجلان على فرع التحقق فقط. يلزم انتظار التشغيل التالي؛ لا نعيد بناء المصدر الخاص أو نستنتج قدرة hard-link قبل أن يظهر logcat فعلياً.

### 125.1 المتبقي حتى النشر
- أولاً: تشغيل instrumentation بعد إصلاح shell، وقراءة `HARDLINK_DIAG` من logcat. ثم حسم هل hard-link المستقل داخل app-private storage يعمل في هذا المحاكي، ولماذا يفشل مسار plugin إن اختلفت النتيجتان.
- ثانياً: إكمال اختبار exact-source plugin دون تجاوز فشل النشر الحصري، ثم استكمال المقارنة الأمنية method-by-method بين المصدر الخاص ونسخة hardening.
- ثالثاً: لا ربط لمسار migration قبل تصميم وإثبات OS lock وgeneration/fencing وإعادة قراءة الحالة والتأكيد الصريح قبل commit، ثم اختبارات الاستعادة والتنافس والانقطاع.
- رابعاً: بناء/توقيع الإصدار الإنتاجي واختبار التحديث من `2.0.39` ومراجعة التوقيع ثم النشر بعد موافقة صريحة. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق حالياً.


## 126. Run 10: hard-link مستقل مرفوض داخل app-private storage على Android 15 emulator

- Run 10 / ID **49305982514**، job **151710428229**، commit **6186c8769f373b244fb52412bfe2569cd97250b1**.
- exact-source parity verification نجح: plugin SHA `bec2ff14de2f1e9b45d3ba1e60b174f94743c683` وowner-session SHA `ee2fc26f20be36db3e8ae9cc9d2514ed741c2fb2`. كما نجح بناء Debug وRelease، وأقلع محاكي Android 15 / API 35.
- بدأت الاختبارات الثلاثة. `exactSourcePluginDetectsDanglingSymbolicLink` نجح. اختبار `diagnoseAppPrivateHardLinkCapability` اكتمل تشخيصياً بنجاح لأنه التقط errno وسجله؛ لا يعني ذلك أن hard-link نجح.
- سجل التشخيص المستقل حرفياً: `dirUid=10209 dirMode=40700 sourceUid=10209 sourceMode=100600 sourceDev=65070` ثم `result=FAIL errno=13 message=link failed: EACCES (Permission denied)`. أي أن المصدر والدليل مملوكان لنفس UID وبصلاحيات app-private المعتادة، ومع ذلك رُفض `Os.link` مباشرة.
- اختبار `exactSourcePluginPublishesExclusivelyAndNeverReplaces` فشل عند `Os.link` نفسه بالخطأ `EACCES`. تطابق خطأ مسار plugin مع الاختبار المستقل يرجح أن العائق في بيئة Android emulator / سياسة النظام للعملية، لا في اختلاف مجلد cache عن filesDir ولا في منطق بيانات الاختبار. لا نعمم هذا الحكم على جميع أجهزة Android أو إصداراتها.
- هذا التشغيل حسم سبب الفشل البيئي الذي لم يكن ظاهراً في Run 8: ليس لدينا دليل على أن عملية hard-link مسموحة في المحاكي ثم تفشل فقط داخل plugin. لكننا لم نثبت بعد السبب الأمني الدقيق (kernel/SELinux أو policy أخرى)، ولا صلاحية بديل على أجهزة فعلية.
- راجعت exact-source implementation: `writeExclusiveDurable()` يكتب الملف المؤقت بـ `O_CREAT|O_EXCL`، يكتب البيانات، يعمل `fsync(file)`، يغلق descriptor، ثم يستخدم `Os.link(temp,target)` كعملية نشر ذرية لا تستبدل هدفاً موجوداً، ثم `fsync(directory)` ويقرأ النسخة المنشورة ويتحقق من تطابق bytes قبل إزالة المؤقت ومزامنة الدليل مجدداً. لذلك **لا** يجوز استبدال `Os.link` بـ `File.renameTo()` أو `Os.rename()` أو pre-check عادي؛ ذلك قد يفقد no-replace semantics تحت التنافس ويغير ضمانات البروتوكول.
- لا تغيير في كود plugin أو private repo أو Keystore أو ملفات بيانات المستخدم. `integrationEnabled` ما زال false والترحيل غير مفعّل. نتائج Run 10 لا تثبت جاهزية النشر.

### 126.1 قرار وخطوة التحقق التالية

- أبقِ اختبار exact-source فاشلاً بوضوح عند منع hard-link؛ لا تحول `EACCES` إلى skip أو نجاح اصطناعي.
- قبل أي تعديل: قارن آلية النشر `Os.link` في المصدر الخاص مع primitive `renameat2(RENAME_NOREPLACE)` الموجودة في native validation harness، وراجع توفر syscall/kernel support على الحد الأدنى المستهدف، تعامل `ENOSYS`/`EINVAL`/`EOPNOTSUPP`، semantics عبر filesystem، file+directory fsync، تنظيف المؤقت، وإثبات عدم الاستبدال تحت سباق عمليتين.
- إن لم يتوفر بديل no-replace موثوق ومثبت على Android المستهدف، يبقى المسار غير صالح للتفعيل؛ لا fallback إلى rename قابل للاستبدال.
- بعد إقرار primitive، يلزم اختبار exact-source على بيئة/جهاز Android يدعم العملية، مع اختبار رفض hard-link في المحاكي كحالة بيئية منفصلة، ثم تكرار اختبار التنافس والقراءة والتحقق بعد النشر.

### 126.2 المتبقي حتى النشر

- حسم بديل النشر الذري no-replace مع توافق Android الفعلي، وإثبات المتانة والـ cleanup والسباقات.
- إكمال مراجعة source parity الأمنية method-by-method؛ ثم سد فجوات integration: OS lock وgeneration/fencing وإعادة قراءة الحالة والتأكيد الصريح قبل commit، واختبارات الاستعادة والتنافس والانقطاع.
- بناء وتوقيع الإصدار الإنتاجي ومراجعة التوقيع واختبار التحديث من `2.0.39`، ثم النشر بعد موافقة صريحة. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق حالياً.


## 127. مقارنة بديل النشر no-replace الموجود في harness المعزول

- راجعت primitive الموجودة مسبقاً في `validation/android-migration-backup-compile` بدلاً من إعادة اختراع آلية نشر جديدة.
- `NativeDirectoryOps.DirectoryHandle.renameNoReplace(source,target)` ينفذ JNI إلى `syscall(__NR_renameat2, dir_fd, source, dir_fd, target, RENAME_NOREPLACE)`، ويعيد errno عند الفشل. العملية relative إلى directory descriptor مثبت، وتستخدم نفس المجلد للمصدر والهدف. C code يكرر `fsync()` عند `EINTR` في مزامنة الملف والدليل.
- اختبارات `MigrationBackupDirectoryProbeTest` الموجودة تغطي: رفض هدف موجود بـ `EEXIST` مع بقاء المصدر والهدف؛ نشر هدف غير موجود مع استهلاك اسم المصدر؛ وسباق متزامن بين مصدرين لنفس الهدف بحيث يفوز واحد فقط ويحصل الآخر على `EEXIST`. كما تغطي fsync للدليل بعد النشر. هذا موجود في harness منفصل سبق أن اجتاز Android instrumentation في CI؛ لكنه ليس بعد جزءاً من exact-source plugin harness.
- نتيجة هذا الفحص تجعل `renameat2(RENAME_NOREPLACE)` مرشحاً تقنياً أقوى من `rename()` العادي، لأنه يحافظ على no-replace semantics الذرية، بينما يوضح probe في نفس harness أن `rename()` العادي يمكن أن يستبدل الهدف الموجود. لكن لا أعتبر ذلك تفويضاً لتعديل plugin: يلزم دمج primitive مع كتابة temp وfsync والتحقق من read-back والتنظيف، وفحص أخطاء unsupported syscall على ABI/kernel/filesystem المستهدف.
- التصميم المقترح للاختبار التالي، دون تعديل private source: إضافة تجربة منفصلة داخل exact-source parity harness تستخدم نفس التطبيق وapp-private directory: إنشاء temp وكتابة bytes و`fsync(file)`، ثم `renameat2(RENAME_NOREPLACE)` إلى target، ثم `fsync(directory)` وread-back byte-match؛ إعادة المحاولة على target موجود لإثبات `EEXIST` وعدم الاستبدال؛ وسباق عمليتين مستقلتين. يجب أن تبقى نتائج هذه التجربة مستقلة عن اختبار `Os.link` ولا تخفي فشله.
- لم أغير كود التطبيق أو native harness في هذا القسم؛ هذه مراجعة للبديل الموجود وخطة اختبار نقل آمن. لا تغيير في `integrationEnabled` أو migration call path.

### 127.1 المتبقي حتى النشر

- إثبات أن `renameat2(RENAME_NOREPLACE)` يعمل داخل exact-source parity app sandbox، ثم اختبار بروتوكول النشر الكامل مع fsync والقراءة والتنظيف والتنافس، ومعالجة `ENOSYS`/`EINVAL`/`EOPNOTSUPP` دون fallback قابل للاستبدال.
- إغلاق source parity security review، ثم بوابة التكامل (OS lock، fencing/generation، إعادة قراءة live state، تأكيد صريح قبل commit، واختبارات interruption/recovery/concurrency).
- بعد ذلك فقط: build/sign/upgrade verification للإصدار الإنتاجي ومراجعة التوقيع والنشر بموافقة صريحة. لا يوجد APK إنتاجي جديد أو تاريخ نشر موثوق حتى الآن.


## 128. تنفيذ اختبار renameat2 داخل exact-source parity harness

- أضفت إلى مشروع `validation/android-migration-backup-source-parity` مكتبة JNI صغيرة مستقلة `migration_noreplace_parity`، لا تغيّر plugin المصدر الخاص ولا تحل محل اختباره.
- الاختبار يستخدم app-private `filesDir` نفسه: يفتح الدليل مع `O_DIRECTORY|O_NOFOLLOW`، ينشئ temp حصرياً بـ `openat(O_CREAT|O_EXCL|O_NOFOLLOW)`، يكتب كل bytes مع معالجة `EINTR` و`EIO` عند zero-progress، يعمل `fsync(file)` ثم `renameat2(RENAME_NOREPLACE)` بالنسبة إلى descriptor الدليل، ثم `fsync(directory)` ويقرأ النتيجة للتحقق من byte-match.
- أضفت اختباراً مستقلاً لهدف موجود يفرض `EEXIST` ويتحقق من بقاء bytes الهدف الأصلية وبقاء temp الخاسر قبل تنظيفه ومزامنة الدليل. وأضفت سباقاً بين descriptorين/خيطين لاسم هدف واحد، ويشترط فائزاً واحداً و`EEXIST` واحداً وملفاً نهائياً يطابق إحدى حمولتي المتنافسين بالكامل.
- أبقيت اختبار `Os.link` exact-source كما هو؛ لن يتحول فشله إلى skip أو نجاح. بذلك ستظهر نتيجتا العمليتين جنباً إلى جنب دون إخفاء عدم دعم hard-link.
- أضفت NDK 27.2.12479018 وCMake 3.22.1 إلى متطلبات workflow الخاص بهذا harness. هذه التغييرات في مشروع التحقق العام فقط، ولم تُمس ملفات التطبيق الخاص أو Keystore أو `integrationEnabled`.
- لم أعتبر `renameat2` مدعوماً حتى الآن؛ يلزم انتظار CI. إذا ظهر `ENOSYS`/`EINVAL`/`EOPNOTSUPP` أو منع بيئي، نسجل ذلك كما هو ولا نستخدم fallback إلى `rename()` العادي.

### 128.1 المتبقي حتى النشر

- نتيجة Run 11: بناء native library واختبارات النشر الأساسي و`EEXIST` والتنافس داخل نفس app sandbox. نحتاج قراءة errno الدقيق إذا كان syscall غير مدعوم.
- بعد نجاح primitive، يلزم نقل/دمج بروتوكول النشر الكامل في exact-source validation copy فقط، مع التحقق من تنظيف temp في كل مسارات الفشل وread-back وfsync قبل وبعد النشر، ثم مراجعة التوافق قبل أي نقل إلى private.
- ما زالت بوابة migration مغلقة: OS lock، fencing/generation، live-state revalidation، تأكيد المستخدم، واختبارات الانقطاع/الاستعادة/التنافس مطلوبة. بعدها فقط build/sign/upgrade verification والنشر بموافقة صريحة. لا APK إنتاجي جديد ولا موعد نشر موثوق حالياً.

### 128.2 حالة CI بعد حفظ الاختبار

- بدأ GitHub Actions Run 11، ID **49308351096**، على commit الكود **53ddec51ddd9cac7e8e0f4ec9eb4109019148173**، job **151718829732**.
- آخر فحص للخطوات: checkout وJava وGradle اكتملت بنجاح؛ تثبيت Capacitor Android 6.1.2 جارٍ. لم يصل التشغيل بعد إلى تثبيت NDK/CMake أو بناء المكتبة أو emulator instrumentation، لذلك لا توجد نتيجة عن `renameat2` حتى الآن.
- لا تُعاد Run 10 أو الاختبارات السابقة. هذه أول محاولة لتجربة `renameat2` داخل app sandbox الخاص بمشروع exact-source parity.


## 129. تشخيص فشل Run 11 وإصلاح compile-only ثم Run 12

- اكتمل Run 11، ID **49308351096**، على commit **53ddec51ddd9cac7e8e0f4ec9eb4109019148173**. تحقق تطابق private source snapshots ونجح بناء Debug وRelease، بما في ذلك إعداد مشروع CMake. لكن instrumentation توقفت قبل تشغيل أي اختبار بسبب 12 أخطاء Java من النوع `cannot find symbol: method assertEquals` داخل `MigrationBackupSourceParityTest.java`.
- السبب المحدد: الاختبارات الجديدة استعملت JUnit `assertEquals` دون static import. هذا خطأ compile في test source، وليس فشلاً في `renameat2` ولا دليلاً على عدم دعم syscall. لذلك لا نسجل أي نتيجة وظيفية لعملية النشر أو سباق التنافس من Run 11.
- أصلحت الاستيراد وحده بإضافة `import static org.junit.Assert.assertEquals;`، دون تغيير منطق الاختبارات أو كود plugin الخاص. Commit الإصلاح: **35fb63a1ef12f52a2eb2e5db957fcc4c85949ac5**.
- بدأ Run 12 تلقائياً على commit الإصلاح، GitHub Actions ID **49309939609**، job **151724441139**. رابط المتابعة: https://github.com/yasser3381/mukhbiri-build/actions/runs/49309939609 . حالته عند كتابة هذا القسم: **in_progress**؛ لا توجد نتيجة نهائية بعد.
- لا نعيد Run 10 أو أي اختبار ناجح سابق على نفس commit. المطلوب من Run 12 تحديداً: نجاح compile لاختبارات Android أولاً، ثم تشغيل اختبارات exact-source الحالية واختباري `renameat2` (النشر المتين مع EEXIST، وسباق فائز واحد). يجب أيضاً تسجيل نتيجة اختبار `Os.link` بشكل مستقل وعدم إخفاء EACCES السابق.
- لا تغيير في private repository أو التطبيق أو Keystore أو مسار migration، وما زال `integrationEnabled=false` وبوابة الترحيل مغلقة.

### 129.1 المتبقي حتى النشر

- انتظار Run 12 وتحليل سجل instrumentation ونتائج `RENAME_NOREPLACE_DIAG`؛ لا نستنتج دعم syscall قبل نتيجة فعلية.
- إذا نجحت primitive: اختبار بروتوكول النشر الكامل في exact-source validation copy، بما يشمل كتابة temp وfsync وrenameat2 وfsync للدليل وread-back والتنظيف ومعالجة unsupported errno دون fallback قابل للاستبدال.
- بعد ذلك: مراجعة توافق Android/ABI/filesystem، وإغلاق source parity security review، ثم تصميم وإثبات OS lock وfencing/generation وlive-state revalidation والتأكيد الصريح واختبارات الانقطاع والاستعادة والتنافس.
- فقط بعد إغلاق هذه البوابات: build/sign/upgrade verification للإصدار الإنتاجي وموافقة صريحة قبل النشر. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق حالياً.


## 130. نتيجة Run 12 وإصلاح JNI closeDirectory

- اكتمل GitHub Actions Run 12، ID **49309939609**، على commit **35fb63a1ef12f52a2eb2e5db957fcc4c85949ac5**. تحقق exact private source snapshots نجح، ونجح بناء Debug وRelease، ونجح CMake/native compilation للمعماريات الأربع: arm64-v8a وarmeabi-v7a وx86 وx86_64.
- بدأ Android instrumentation خمس اختبارات. اختبارا `renameat2` نفذا العمليات المطلوبة فعلياً وأظهرا في السجل: `publish=PASS file_fsync=PASS dir_fsync=PASS readback=PASS no_replace=PASS` و`race=PASS one_success_one_EEXIST final_bytes=PASS`. كما أعاد التصادم مع هدف موجود `EEXIST=17`.
- فشل التشغيل الكلي بسبب ثلاثة اختبارات: اختبار exact-source الأصلي ما زال يفشل في `Os.link` مع `EACCES`؛ وهذا متسق مع التشخيص السابق وليس regression جديداً. واختبارا renameat2 وصلا إلى finally ثم فشلا لأن JNI لم يجد تنفيذ `closeDirectory(int)`.
- السبب الدقيق لفشل JNI: typo في اسم الرمز native؛ الاسم كان `Java_dz_mukhiri_app_NoReplacePublicationProbe_closeDirectory`، بينما package الفعلي `dz.mukhbiri.app` ويتطلب `Java_dz_mukhbiri_app_...`. بقية JNI exports كانت صحيحة. هذا خلل في helper الاختبار وليس في syscall أو exact-source plugin.
- أصلحت الآن اسم الرمز فقط في C source داخل harness العام. لم أغير الاختبارات أو exact-source plugin أو التطبيق الخاص. يجب أن يكون التشغيل التالي على commit الإصلاح، وألا نعيد Run 12 على commitه القديم.
- دليل Run 12: https://github.com/yasser3381/mukhbiri-build/actions/runs/49309939609 .
- الدلالة المحدودة: لدينا نجاح وظيفي ظاهر للنشر atomic no-replace والتزامن على Android 15 emulator؛ لكن الاختبار الكامل لا يصبح ناجحاً حتى يثبت إغلاق descriptors، ويبقى `Os.link` EACCES عائق توافق مستقلاً يجب ألا نخفيه أو نحوله إلى نجاح.

### 130.1 المتبقي حتى النشر

- تشغيل CI جديد على إصلاح JNI لإثبات closeDirectory وإعادة اختباري renameat2، مع إبقاء نتيجة `Os.link` واضحة ومستقلة.
- تحديد بديل نشر no-replace متوافق مع بيئات Android المستهدفة، اعتماداً على renameat2 حيث يدعم، ومعالجة unsupported errno صراحةً دون fallback إلى rename قابل للاستبدال. يلزم اختبار ABI/filesystem/device matrix أوسع من محاكي API 35 واحد.
- بعد تثبيت primitive: اختبار البروتوكول الكامل على exact-source validation copy، بما فيه جميع مسارات الفشل والتنظيف وإعادة القراءة والمزامنة.
- ما زالت بوابة الترحيل مغلقة إلى أن يُثبت OS lock وfencing/generation وlive-state revalidation والتأكيد الصريح واختبارات الانقطاع والاستعادة والتنافس. ثم تأتي مطابقة المصدر الخاص، PluginCall، build/sign/upgrade verification من 2.0.39، وموافقة صريحة قبل النشر. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق.


## 131. Run 13 — إصلاح JNI نجح واختبارات renameat2 اجتازت، وبقي قيد Os.link

- GitHub Actions Run 13: **49312878899**، على commit **49641a506d09b02fa93cad689fab549de8018673**. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49312878899 . الحالة النهائية: **completed / failure**.
- خطوات إعداد Java وGradle وCapacitor وAndroid API 35 وNDK/CMake وsource parity وDebug/Release build كلها نجحت. تم تشغيل Android instrumentation فعلياً: 5 اختبارات بدأت واكتملت.
- اختبارا renameat2 اجتازا الآن بعد تصحيح JNI symbol: 
  - `existing_target_errno=17`، أي EEXIST عند وجود الهدف.
  - `publish=PASS file_fsync=PASS dir_fsync=PASS readback=PASS no_replace=PASS`.
  - `race=PASS one_success_one_EEXIST final_bytes=PASS`.
  - لا يظهر أي خطأ `closeDirectory`؛ إصلاح اسم JNI أثبت فعاليته.
- الاختبار الوحيد الذي بقي فاشلاً هو exact-source `Os.link`، مع `link failed: EACCES (Permission denied)`. سجل التشخيص يؤكد أن الدليل والملف مملوكان لمعرف التطبيق نفسه، ومع ذلك رفض النظام hard-link. هذا ليس فشل renameat2، ولا يجوز إسقاط الاختبار أو تحويله إلى نجاح صوري؛ إنه عائق توافق حقيقي لمسار النشر الحالي في بيئة المحاكي.
- الاستنتاج: primitive البديل `renameat2(RENAME_NOREPLACE)` ثبت عملياً على Android 15 emulator في النشر المتين ومنع الاستبدال والتنافس، لكن لم يثبت بعد أنه بديل متكامل ومقبول داخل Plugin المصدرية. لا تعديل على private plugin ولا تغيير في integrationEnabled أو مسار الترحيل.
- لا نعيد Run 13 على commit نفسه؛ اختبارات renameat2 وإصلاح JNI أصبحت محسومة. الخطوة التالية هي بناء اختبار تكامل مستقل في harness العام فقط، يركب بروتوكول نشر كامل مرشحاً باستخدام renameat2 مكان Os.link مع الحفاظ على temp exclusivity وfile fsync وdirectory fsync وread-back وcleanup وEEXIST، ثم مقارنته مع exact-source دون تغيير snapshot أو إخفاء EACCES.

### 131.1 المتبقي حتى النشر

- اختبار تكامل كامل لمرشح renameat2 في نسخة validation مع حالات النجاح والتصادم والتنافس وفشل كل مرحلة والتنظيف، وتحديد سلوك ENOSYS/EINVAL/EOPNOTSUPP دون fallback إلى rename قابل للاستبدال.
- مصفوفة توافق أوسع من محاكي API 35 وABI واحدة قيد التشغيل؛ build لجميع ABI لا يساوي runtime test لكل ABI أو filesystem/device.
- مراجعة طريقة إدخال primitive في Plugin الخاص فقط بعد إثبات توافق المصدر والسياسة، ثم PluginCall end-to-end.
- تبقى بوابة الترحيل مغلقة حتى إثبات OS lock وfencing/generation وlive-state revalidation والتأكيد الصريح واختبارات الانقطاع والاستعادة والتنافس. بعد ذلك فقط build/sign/upgrade verification من 2.0.39 وموافقة صريحة للنشر. لا APK إنتاجي جديد ولا موعد نشر موثوق.


## 132. إنشاء مرشح بروتوكول نشر كامل بـ renameat2 — validation only

- بعد Run 13، لم أعد اختبارات primitive الناجحة. أنشأت طبقة مرشح مستقلة `Renameat2DurablePublisherCandidate` في harness العام فقط، ولم أعدل `MukhbiriMigrationBackupPlugin.java` أو snapshot المصدر الخاص.
- المرشح يستعمل JNI الحالي لفتح directory descriptor، وإنشاء temp حصرياً وكتابة كل البايتات ومزامنة الملف وإغلاقه، ثم `renameat2(RENAME_NOREPLACE)`، ثم fsync للدليل، ثم read-back ومقارنة ثابتة الزمن، ويعالج collision عبر EEXIST مع إزالة temp ومزامنة الدليل. كما يتحقق من نتيجة close للـ directory descriptor.
- أضفت اختبار تكامل candidate جديد: نشر payload، قراءة ومطابقة البيانات، إعادة النشر لنفس operation ID، اشتراط EEXIST=17، حفظ الهدف الأصلي، وعدم ترك temp artifacts. الاختبار لم يُشغّل بعد؛ لا ندعي نجاح المرشح قبل CI.
- هذا prototype ليس كود إنتاج ولا تغييراً في تنسيق النسخة الاحتياطية. ما زال يلزم فحص كل مسارات الفشل، خصوصاً directory-fsync failure بعد النشر، unsupported syscall errno، cleanup failures، وسباق متزامن على نفس operation ID داخل نفس طبقة candidate.
- Run 13: https://github.com/yasser3381/mukhbiri-build/actions/runs/49312878899 — فشل إجمالاً بسبب Os.link EACCES، بينما اختبارات renameat2 وJNI close نجحت.

### 132.1 المتبقي حتى النشر

- تشغيل اختبار candidate الجديد والتحقق من full protocol؛ لا نعيد Run 13 أو اختبارات primitive السابقة على commitها القديم.
- إضافة واختبار fault cases للـ candidate، والتحقق من unsupported errno دون fallback قابل للاستبدال، واختبار التنافس في طبقة النشر الكاملة.
- توسيع توافق Android/ABI/filesystem/device؛ المحاكي API 35 وحده لا يكفي.
- ثم مراجعة private source parity وتكامل PluginCall وOS lock وfencing/generation وlive-state revalidation وتأكيد المستخدم واختبارات الاستعادة والانقطاع. لا APK إنتاجي جديد أو موعد نشر موثوق.


## 133. Run 15 — فشل تجميع Java بسبب فواصل أسطر حرفية وإصلاحها

- GitHub Actions Run 15: **49342323554**، على commit **162df997c8ed84df3361efcb57e0d94004fc5a35**. النتيجة: **failure** في `:app:compileDebugJavaWithJavac`؛ لم يبدأ Android emulator ولا instrumentation. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49342323554 .
- السبب المحدد من javac: دالة `readFile()` في `Renameat2DurablePublisherCandidate.java` احتوت على تسلسلات حرفية `\\n` بدلاً من newline characters، ما أنتج 32 أخطاء صياغة Java. هذه مشكلة توليد/تحرير ملف الاختبار المرشح، وليست فشلاً في renameat2 أو filesystem protocol.
- تم تصحيح الدالة إلى أسطر Java فعلية، مع إبقاء القراءة مستقلة عن private plugin helper، ودون تغيير snapshot أو Plugin المصدر الخاص أو الاختبارات السابقة الناجحة.
- لا نعيد Run 15 على commitه القديم. التشغيل التالي يجب أن يكون على commit الإصلاح فقط؛ لا توجد حتى الآن نتيجة runtime للـ candidate الكامل.
- Run 13 ما زال يثبت نجاح primitive renameat2 وJNI close، مع بقاء exact-source Os.link EACCES عائقاً منفصلاً: https://github.com/yasser3381/mukhbiri-build/actions/runs/49312878899 .

### 133.1 المتبقي حتى النشر

- نجاح compile وتشغيل candidate الكامل، ثم التحقق من EEXIST وحفظ الهدف وتنظيف temp ومزامنة الدليل. بعدها fault-injection وrace test على مستوى candidate الكامل.
- اختبار unsupported errno دون fallback إلى rename قابل للاستبدال، ومصفوفة توافق أجهزة/ABI/filesystems أوسع.
- لا تغيير في التطبيق الخاص أو تفعيل الترحيل. لا يزال OS lock وfencing/generation وlive-state revalidation والتأكيد الصريح والاستعادة والانقطاع والتنافس وبناء/توقيع/اختبار تحديث 2.0.39 مطلوبة قبل النشر. لا موعد نشر موثوق.


## 134. Run 16 — renameat2 candidate protocol نجح، وفشل exact-source Os.link فقط

- GitHub Actions Run 16: 49342907928، على commit 67370fd4f69b9b95f035ed611c5cbf21375f2c06. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49342907928 . الحالة النهائية: completed / failure.
- تطابق snapshots المصدر الخاص نجح، وتجميع Debug وRelease نجح، وإعداد Android API 35 والمحاكي نجح. بدأت 6 اختبارات instrumentation.
- الاختبارات الوظيفية الجديدة للـ candidate أظهرت: complete_protocol=PASS collision=EEXIST target_preserved=PASS temp_cleanup=PASS. وسجل primitive أظهر: publish=PASS file_fsync=PASS dir_fsync=PASS readback=PASS no_replace=PASS، وrace=PASS one_success_one_EEXIST final_bytes=PASS.
- فشل اختبار exact-source exactSourcePluginPublishesExclusivelyAndNeverReplaces فقط بسبب Os.link مع EACCES. التشخيص أكد أن directory وsource مملوكان لنفس UID الخاص بالتطبيق (dirUid=10209, sourceUid=10209) ومع ذلك رفض المحاكي hard-link. لا نسقط الاختبار ولا نعتبر workflow ناجحاً.
- الخلاصة المحدودة: candidate كامل باستخدام renameat2 اجتاز النشر والمزامنة والقراءة والتحقق والتصادم والتنظيف على Android 15 emulator. لا يزال candidate validation-only، ولم يثبت بعد تغطية fault injection أو السباق داخل طبقة candidate الكاملة أو unsupported errno. ونجاحه لا يحل وحده مشكلة exact-source plugin الحالية.
- أضيف الآن اختبار تنافس على مستوى candidate الكامل: عمليتا نشر مستقلتان بنفس operation ID وحمولتين مختلفتين؛ المطلوب فائز واحد، EEXIST واحد، ملف نهائي كامل، وعدم بقاء temp artifacts. هذا اختبار جديد لا يعيد primitive race السابق.
- لا تغيير في private app repository أو integrationEnabled=false أو migration call path أو Keystore.

### 134.1 المتبقي حتى النشر

- تشغيل اختبار candidate-level race الجديد، ثم fault-injection لكل مرحلة (create/write/fsync/rename/directory-fsync/readback/cleanup/close) مع التحقق من الحالة النهائية والـ descriptors.
- اختبار ENOSYS/EINVAL/EOPNOTSUPP دون fallback إلى rename قابل للاستبدال، وتوسيع runtime matrix للأجهزة/أنظمة الملفات وABI.
- تحديد ومعالجة مسار hard-link في exact-source private plugin دون إخفاء EACCES، ثم مراجعة method-by-method قبل أي نقل إلى private.
- لا تزال بوابة الترحيل مغلقة: OS lock وfencing/generation وإعادة قراءة live state والتأكيد الصريح واختبارات الانقطاع والاستعادة والتنافس وPluginCall end-to-end. بعدها فقط build/sign/upgrade verification انطلاقاً من 2.0.39 وموافقة صريحة. لا يوجد موعد نشر موثوق.

## 135. Run 17 — اختبار تنافس candidate الكامل نجح، وبقي عائق Os.link في المصدر المطابق

- GitHub Actions Run 17: **49344532879**، Job **151848617826**، على commit **5a5971fe94b78ca2b2d0abfc4c18a939e2948fc3**. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49344532879 . النتيجة النهائية: **completed / failure**.
- التحقق من تطابق snapshots للمصدر الخاص نجح. بناء Debug وRelease نجح، وتجميع Java وC/C++ الأصلي نجح، بما في ذلك ABI: arm64-v8a وarmeabi-v7a وx86 وx86_64. أقلعت بيئة Android 15 / API 35 وبدأت مجموعة instrumentation المكونة من **7 اختبارات**.
- اختبار candidate-level race الجديد نجح: عمليتا نشر متزامنتان لنفس operation ID بحمولتين مختلفتين انتهتا بفائز واحد وEEXIST للطرف الآخر؛ الملف النهائي يطابق إحدى الحمولتين بالكامل، ولا توجد ملفات temp متبقية. السجل: `RENAME_NOREPLACE_CANDIDATE race=PASS one_success_one_EEXIST final_bytes=PASS temp_cleanup=PASS`.
- اختبارات candidate السابقة في التشغيل نفسه بقيت ناجحة: البروتوكول الكامل، file fsync، renameat2 no-replace، directory fsync، read-back، collision=EEXIST، حفظ الهدف وتنظيف temp. كما نجح primitive race المستقل.
- سبب فشل الوظيفة الوحيد من نتائج instrumentation هو اختبار exact-source `exactSourcePluginPublishesExclusivelyAndNeverReplaces` بسبب `android.system.ErrnoException: link failed: EACCES (Permission denied)`. سجل التشخيص أكد `dirUid=10209` و`sourceUid=10209`، أي UID واحد للتطبيق، ومع ذلك رفض المحاكي hard-link. لا نحذف هذا الاختبار ولا نعدّه نجاحاً؛ إنه يكشف أن مسار المصدر المطابق الحالي لا يعمل في بيئة الاختبار.
- النتيجة الدقيقة: **6 من 7 اختبارات نجحت، واختبار exact-source واحد فشل**. مرشح renameat2 الكامل اجتاز اختبار التنافس، لكنه ما زال validation-only ولا يثبت وحده جاهزية Plugin الإنتاجي أو توافق كل الأجهزة وأنظمة الملفات.
- لا نعيد Run 17 أو اختبارات candidate الناجحة على commit نفسه. الخطوة التالية ليست إعادة المحاولة العمياء؛ بل تدقيق موضع `Os.link` في snapshot المطابق وتحديد ما إذا كان اعتماد hard-link جزءاً ضرورياً من بروتوكول النشر أم يمكن استبداله بتصميم no-replace مكافئ مع الحفاظ على ضمانات الملف والدليل والتحقق والتنظيف. يبقى exact-source test مرئياً كفشل حتى يُحل السبب فعلياً. بعدها تُستكمل fault-injection لكل مرحلة وunsupported syscall errno دون fallback إلى rename قابل للاستبدال.
- لم يتغير المستودع الخاص أو `integrationEnabled=false` أو مسار الترحيل. لا تعديل في `main` أو Keystore، ولا merge أو release أو نشر.

### 135.1 المتبقي حتى النشر

- حسم hard-link EACCES في المصدر المطابق بتصميم موثق واختبار لا يخفي الفشل؛ تقييم إدخال renameat2 في المصدر الخاص لا يبدأ إلا بعد مراجعة parity والضمانات.
- استكمال fault injection لكل مرحلة من بروتوكول candidate، واختبارات ENOSYS/EINVAL/EOPNOTSUPP دون fallback قابل للاستبدال، ثم توسيع التحقق على أجهزة وملفات فعلية وABI متعددة.
- بعد إغلاق ذلك: مراجعة method-by-method للمصدر الخاص، OS lock عابر للعمليات، fencing/generation وإعادة قراءة live state، تأكيد المستخدم الصريح، اختبارات PluginCall والتنافس والانقطاع والاستعادة، ثم build/sign واختبار التحديث من 2.0.39.
- لا يوجد APK إنتاجي جديد أو موعد نشر يمكن تقديره بموثوقية. بوابة الترحيل تبقى مغلقة، ولا نشر دون موافقة صريحة.

## 136. مراجعة method-by-method بعد Run 17 — نقاط يجب حسمها قبل fault injection

- راجعت مباشرةً دالة المصدر المطابق `MukhbiriMigrationBackupPlugin.writeExclusiveDurable()` (snapshot SHA: `bec2ff14de2f1e9b45d3ba1e60b174f94743c683`) ومرشح `Renameat2DurablePublisherCandidate` (validation-only)، ولم أغير أياً منهما في هذه الخطوة.
- تسلسل المصدر المطابق: إنشاء temp عبر `Os.open(O_CREAT|O_EXCL)`، كتابة كاملة، `fsync(file)`، إغلاق الملف، ثم `Os.link(temp,target)` كعملية no-replace، `fsync(directory)`، read-back ومقارنة البايتات، حذف temp، ثم fsync ثانٍ للدليل. الفشل الحالي يقع تحديداً عند `Os.link` قبل النشر، بسبب EACCES.
- تسلسل candidate: فتح الدليل مرة واحدة باستخدام directory FD، إنشاء temp عبر `openat(O_CREAT|O_EXCL|O_NOFOLLOW)`، كتابة وfsync وإغلاق الملف داخل JNI، ثم `renameat2(RENAME_NOREPLACE)`، fsync للدليل، read-back، ثم إغلاق directory FD. renameat2 يستهلك اسم temp عند النشر؛ لذلك لا توجد خطوة حذف hard-link temp بعد النشر.
- حُددت ثلاث فجوات في candidate يجب إصلاحها أو اتخاذ قرار موثق بشأنها قبل اعتباره مرشحاً مكافئاً:
  1. في `finally`، فشل `closeDirectory` يرمي IOException مباشرة وقد يستبدل الاستثناء الأصلي الصادر من create/rename/fsync/read-back. يجب الحفاظ على الخطأ الأساسي وإضافة close error كـ suppressed exception، أو إظهاره وحده إذا لم يوجد خطأ سابق.
  2. `readFile()` يهيئ ByteArrayOutputStream من `(int) file.length()` دون حد أقصى صريح أو تحقق من طول الملف قبل القراءة؛ يجب تطبيق حد العقد نفسه والتحقق من الحجم لمنع overflow أو تخصيص غير مضبوط.
  3. إذا نجح renameat2 ثم فشل directory fsync أو read-back، يبقى الهدف منشوراً بينما ترجع الدالة خطأ. هذا يشبه سلوك المصدر الحالي بعد `published=true`، لكنه يحتاج عقداً صريحاً يميز “النشر حدث لكن تأكيد المتانة/التحقق فشل” عن “لم ينشر شيء”، مع سياسة recovery/retry تمنع اعتبار collision لاحق دليلاً على اكتمال backup.
- لا توجد حالياً fault-injection hooks في `renameat2_parity.c`؛ دوال JNI تنفذ syscalls مباشرة. لذلك لا نضيف اختبارات فشل شكلية أو mocks منفصلة عن البروتوكول. يلزم تصميم hooks في harness فقط، وتكون مواضعها محددة قبل/بعد syscall مع توثيق ما إذا كان الملف أو الاسم قد تغير فعلاً.
- الخطوة التالية المحددة: إصلاح فجوات candidate الثلاث في فرع التحقق، ثم بناء fault-injection harness حقيقي لاختبار create/write/file-fsync/close/renameat2/directory-fsync/read-back/cleanup/directory-close، مع فحص الحالة النهائية والأسماء والبايتات وdescriptor lifecycle. تبقى حالات ENOSYS/EINVAL/EOPNOTSUPP مستقلة، ولا fallback إلى `rename()` قابل للاستبدال.
- لا تعديل على المصدر الخاص أو bridge أو `integrationEnabled=false`، ولا تغيير في مسار الترحيل أو `main` أو Keystore. لا merge أو نشر.

### 136.1 المتبقي حتى النشر

- إغلاق EACCES في exact-source hard-link أو اعتماد بديل no-replace بعد إثبات التكافؤ ومراجعة parity؛ لا يزال اختبار المصدر المطابق فاشلاً.
- إصلاح candidate error preservation وحد القراءة وحدود الحجم وعقد حالة “نُشر لكن التحقق/المزامنة فشل”، ثم fault-injection والـ unsupported errno واختبارات التوافق الواقعية.
- بعدها OS lock عابر للعمليات وfencing/generation وlive-state revalidation وتأكيد المستخدم الصريح واختبارات PluginCall والتنافس والانقطاع والاستعادة، ثم build/sign واختبار التحديث من 2.0.39.
- لا APK إنتاجي جديد ولا موعد نشر موثوق؛ بوابة الترحيل تظل مغلقة حتى إغلاق هذه المتطلبات وموافقة صريحة.

## 137. Run 18 — تشديد حدود candidate ومعالجة أخطاء الإغلاق

- Commit الكود: `2cdb60f8b3969af4d86312f6e52939d74b06be76`.
- أُصلحت نقطتان في `Renameat2DurablePublisherCandidate` ضمن harness العام فقط:
  1. أصبح فشل إغلاق directory descriptor خطأً مضافاً عبر `addSuppressed` إذا كان هناك استثناء أصلي، بدلاً من استبدال السبب الأساسي؛ وإذا لم يوجد خطأ سابق يظهر close failure كخطأ مستقل.
  2. أصبحت قراءة read-back تتحقق من نوع الملف/عدم كونه symlink، وتفرض سقف `MAX_STORED_BYTES = 27 MiB + 1024`، وتتحقق من أن عدد البايتات المقروءة وطول الملف لم يتغيرا أثناء القراءة.
- أضيف اختبار instrumentation يمرر payload أكبر ببايت واحد من حد العقد، ويتحقق من رفضه قبل إنشاء أي temp أو target file.
- لم نعد تشغيل Run 17 أو أي اختبارات ناجحة على commit سابق.
- بدأ GitHub Actions Run 18: **49347586945**، Job **151859604960**، على commit أعلاه. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49347586945 . عند آخر تحقق: checkout وJava وGradle اكتملت؛ تثبيت Capacitor Android جارٍ. لم يصل التشغيل بعد إلى source parity أو build أو instrumentation، لذلك لا توجد نتيجة نجاح أو فشل للكود الجديد حتى الآن.
- لا يزال هناك تدقيق إضافي مطلوب: عند فشل `createAndSync`، ينفذ JNI محاولة حذف temp داخلياً ويتجاهل فشل الحذف؛ candidate لا يعيّن حالياً `tempMayExist` إلا بعد نجاح create. ينبغي تعديل ذلك بحيث يجري candidate محاولة cleanup مستقلة حتى عند فشل create، ثم اختبار ENOENT وcleanup failure. لم يُعدّل هذا المسار بعد.
- لم يتغير exact-source snapshot أو التطبيق الخاص أو `integrationEnabled=false` أو مسار الترحيل. لا merge أو نشر.

### 137.1 المتبقي حتى النشر

- انتظار Run 18 والتحقق من build وinstrumentation الجديدين؛ نتيجة التشغيل غير محسومة حالياً.
- إصلاح وإثبات cleanup عند فشل create/write/fsync، ثم fault-injection على المراحل الفعلية، وحالات ENOSYS/EINVAL/EOPNOTSUPP دون fallback إلى rename قابل للاستبدال.
- حسم exact-source `Os.link` EACCES بمراجعة تصميم no-replace مكافئ، ثم توافق أجهزة/filesystems/ABI.
- بعد ذلك OS lock وfencing/generation وlive-state revalidation والتأكيد الصريح واختبارات PluginCall والتنافس والانقطاع والاستعادة، ثم build/sign واختبار التحديث من 2.0.39.
- لا APK إنتاجي جديد ولا موعد نشر موثوق. بوابة الترحيل مغلقة حتى إغلاق المتطلبات وموافقة صريحة.

## 138. حسم Run 18 وإصلاح تتبع إنشاء الملف المؤقت — Run 19 جارٍ

### 138.1 النتيجة النهائية لـ Run 18
- GitHub Actions Run 18: 49347586945، Job 151859604960، على commit الكود 2cdb60f8b3969af4d86312f6e52939d74b06be76.
- الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49347586945
- النتيجة النهائية: completed / failure. اكتمل التحقق من snapshots المصدر الخاص، ونجح بناء Debug وRelease وتجميع Java/C/C++ لكل ABI. بدأ Android 15 / API 35 instrumentation بعدد 8 اختبارات.
- سبعة اختبارات نجحت، واختبار المصدر المطابق exactSourcePluginPublishesExclusivelyAndNeverReplaces فشل عند Os.link برسالة EACCES (Permission denied). أكد logcat أن dirUid=10209 وsourceUid=10209، مع بقاء الرفض نفسه. لا نخفي هذا الفشل ولا نعيد الاختبارات الناجحة على commit نفسه.
- اختبارات candidate التي نجحت في Run 18: حد الحجم قبل إنشاء أي ملف، النشر الكامل عبر renameat2(RENAME_NOREPLACE) مع file fsync وdirectory fsync وread-back، رفض التصادم EEXIST مع حفظ الهدف وتنظيف temp، وسباق candidate كامل بفائز واحد وEEXIST للطرف الآخر وملف نهائي كامل بلا temp artifacts.
- إذن Run 18 لم يفشل بسبب compile أو Release؛ الفشل الوحيد في instrumentation هو hard-link داخل snapshot المطابق. نجاح candidate لا يحل هذا العائق بعد.

### 138.2 فحص إضافي لمسار create/cleanup
- المراجعة المباشرة كشفت خللاً في تمييز حالة إنشاء temp: createAndSync() يعيد errno موجباً سواء فشل openat() قبل إنشاء الاسم أو فشل write/fsync/close بعد نجاح الإنشاء. كما أن JNI القديم يحاول حذف الاسم داخلياً ويتجاهل نتيجة الحذف، بينما Java candidate لم يكن يضبط tempMayExist إلا بعد نجاح الدالة.
- لم يكن الحل الآمن هو تعيين tempMayExist=true قبل الاستدعاء بصورة عمياء؛ لأن فشل O_EXCL بسبب EEXIST يعني أن العملية لم تنشئ الملف، ولا ينبغي حذف اسم موجود لم تنشئه هذه العملية.
- أضيفت في harness العام دالة JNI مستقلة createAndSyncTracked() بعقد نتائج واضح: 0 تعني نجاح الإنشاء والكتابة وfsync والإغلاق؛ errno سالب يعني فشل openat() قبل امتلاك الاسم؛ errno موجب يعني أن الاسم أُنشئ ثم وقع فشل لاحق، وعلى Java candidate محاولة unlinkat عبر directory FD.
- بقيت الدالة القديمة createAndSync() واختباراتها دون تغيير؛ التعديل الجديد معزول في candidate harness.
- أضيف اختبار instrumentation يغلق directory FD ثم يستدعي createAndSyncTracked() ليتحقق من -EBADF وأن الملف المؤقت لم يُنشأ. هذا يغطي مسار الفشل قبل الإنشاء فقط؛ fault injection بعد openat() لا يزال مطلوباً لاختبار التنظيف بعد إنشاء الاسم فعلياً.
- Commit الكود الجديد: 4f9e309658d6a9013668e8ceb00804fe74b9766d على فرع validation/daily-report-ledger-2026-12-11. لم يتغير المستودع الخاص أو التطبيق الإنتاجي أو main أو Keystore أو مسار الترحيل.

### 138.3 Run 19 — الحالة الحالية
- GitHub Actions Run 19: 49349101000، Job 151865088349، على commit 4f9e309658d6a9013668e8ceb00804fe74b9766d.
- الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49349101000
- الحالة عند تحديث هذه المذكرة: in_progress. اكتمل إعداد الوظيفة وبدأ checkout؛ لم تبدأ بعد Java أو Gradle أو تثبيت Capacitor أو البناء أو Android instrumentation. لا توجد نتيجة نجاح أو فشل للكود الجديد حتى الآن.
- لا نكرر Run 18. المطلوب في Run 19 هو إثبات أن الدالة JNI الجديدة تُبنى وتعمل، وأن اختبار -EBADF يمر، مع إعادة ظهور نتائج candidate السابقة. يبقى فشل Os.link المتوقع ظاهراً حتى يعالج التصميم المطابق؛ لا نعتبر workflow ناجحاً إذا استمر هذا الفشل.

### 138.4 الخطوات التالية
1. انتظار Run 19 وفحص سجله كاملاً قبل أي تعديل آخر.
2. إذا نجح البناء واختبار tracked_create، أضف fault injection مضبوطاً داخل validation harness فقط بعد openat() لاختبار فشل write/fsync/close والتنظيف الفعلي، مع التأكد من عدم بقاء temp ومن عدم حذف اسم لم تنشئه العملية.
3. اختبر كذلك فشل unlinkat وdirectory fsync بعد cleanup وclose، مع الحفاظ على الخطأ الأصلي وإظهار أخطاء التنظيف كـ suppressed.
4. أكمل حالات ENOSYS/EINVAL/EOPNOTSUPP لعملية renameat2 دون أي fallback إلى rename() قابل للاستبدال.
5. لا تنقل candidate إلى private قبل مقارنة method-by-method وعقد حالة «تم النشر لكن directory fsync/read-back فشل»، وبعد ذلك تبقى بوابات OS lock وfencing/generation وإعادة قراءة live state والتأكيد الصريح واختبارات PluginCall والتنافس والانقطاع والاستعادة واجبة.

### 138.5 المتبقي حتى النشر
لا يوجد APK إنتاجي جديد أو إصدار جاهز للنشر. المتبقي: Run 19، fault injection والتنظيف وحالات syscall غير المدعومة، حسم EACCES في exact-source hard-link أو اعتماد بديل no-replace بعد إثبات التكافؤ، توافق الأجهزة وأنظمة الملفات، OS lock وfencing وإعادة التحقق من البيانات والتأكيد الصريح، تكامل PluginCall والاستعادة، ثم build/sign واختبار التحديث من 2.0.39 وموافقة صريحة على النشر. لا يوجد أساس موثوق لتحديد موعد أو مدة نشر الآن، وتظل بوابة الترحيل مغلقة.

## 139. Run 19 — فشل ربط JNI محدد، وإضافة التنفيذ الأصلي في commit إصلاح مستقل

### 139.1 النتيجة الفعلية
- GitHub Actions Run 19: **49349101000**، Job **151865088349**، على commit `4f9e309658d6a9013668e8ceb00804fe74b9766d`.
- الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49349101000
- النتيجة: **completed / failure**. تحقق exact-source snapshots نجح، وبناء Debug وRelease نجح، كما نجح إعداد المحاكي Android 15 / API 35 وتجميع native libraries للأربع ABIs. بدأ instrumentation بعدد 9 اختبارات.
- سبب الفشل الجديد: Java أعلنت native method `createAndSyncTracked()` لكن ملف `renameat2_parity.c` لم يتضمن JNI implementation لها. ظهر `UnsatisfiedLinkError: No implementation found` في الاختبار الجديد واختباري candidate اللذين يستخدمان الإنشاء المتتبع؛ كما فشل اختبار candidate race الكامل تبعاً لذلك. هذا خطأ ربط في harness أُدخل في التعديل الأخير، وليس دليلاً ضد syscall renameat2.
- فشل مستقل بقي كما هو: exact-source `Os.link` أعاد `EACCES`. سجل التشخيص أكد UID متطابقاً للمجلد والملف. لا نتجاهل هذا الاختبار.
- نتائج مفيدة مستقلة داخل Run 19: حد الحجم قبل إنشاء الملفات نجح؛ اختبار primitive نشر no-replace وfile fsync وdirectory fsync وread-back نجح؛ primitive collision أعاد EEXIST؛ primitive race انتهى بفائز واحد وEEXIST للطرف الآخر. هذه لا تعوض فشل candidate الكامل.
- الخلاصة: 9 اختبارات بدأت؛ 5 نجحت و4 فشلت. ثلاثة من الإخفاقات بسبب غياب JNI symbol، والرابع هو EACCES في exact-source hard-link.

### 139.2 إصلاح JNI
- أُعيد فحص ملف C الفعلي وCMakeLists وJava declarations. ثبت أن الدالة لم تكن موجودة في الملف المصدر الذي يترجمه CMake؛ لذلك كان سبب `UnsatisfiedLinkError` واضحاً ومحدداً.
- أضيف JNI implementation لـ `createAndSyncTracked()` إلى `renameat2_parity.c`. تعيد الدالة errno سالباً إذا فشل `openat()` قبل إنشاء الاسم، وerrno موجباً إذا تم فتح/إنشاء الاسم ثم فشلت مرحلة لاحقة؛ لا تحذف JNI الاسم داخلياً، ليظل قرار التنظيف لدى Java candidate descriptor-relative.
- Commit الإصلاح: `7f5961ab1088e363963bf2872939e088734783a2`، فوق مذكرة القسم 138. التغيير محصور في مستودع التحقق العام. لا تغيير في private app repository أو المصدر المطابق أو main أو Keystore أو migration integration.
- بعد commit الإصلاح، لم يظهر حتى لحظة كتابة هذا القسم تشغيل Actions جديد مرتبط بالـ SHA `7f5961ab1088e363963bf2872939e088734783a2`. لذلك لا ندعي أن الإصلاح بُني أو اجتاز الاختبارات بعد. رابط Run 19 أعلاه يعرض التشغيل السابق على commit القديم فقط.

### 139.3 الخطوة التالية
1. التحقق من ظهور GitHub Actions run للـ commit `7f5961ab1088e363963bf2872939e088734783a2`؛ لا نعيد Run 19 القديم لأنه لا يحتوي JNI implementation.
2. إذا بدأ التشغيل، نتحقق من أن `createAndSyncTracked()` أصبحت مرتبطة فعلياً، ثم نراجع اختبار pre-create `EBADF` واختبارات candidate الكامل والسباق.
3. بعد إغلاق خطأ JNI فقط، نضيف fault injection بعد openat() لفشل write/fsync/close ونثبت تنظيف temp فعلياً، ثم فشل unlinkat وdirectory fsync وclose مع حفظ الخطأ الأساسي.
4. يظل `Os.link` EACCES عائقاً منفصلاً. لا نغيّر exact-source snapshot ولا نتجاوز الاختبار؛ يلزم قرار تصميم no-replace مكافئ ومراجعة parity قبل أي نقل إلى private.

### 139.4 المتبقي حتى النشر
ما زال النشر غير جاهز ولا يوجد APK إنتاجي جديد. المتبقي: تحقق إصلاح JNI في Actions، fault injection والتنظيف، حسم EACCES في المصدر المطابق أو إثبات بديل no-replace، unsupported syscall errno دون fallback قابل للاستبدال، توافق الأجهزة/filesystems، OS lock وfencing وإعادة قراءة live state والتأكيد الصريح، اختبارات PluginCall والانقطاع والاستعادة، ثم build/sign واختبار التحديث من 2.0.39 وموافقة صريحة. لا يوجد موعد نشر موثوق؛ بوابة الترحيل مغلقة.

## 140. Run 20 — إصلاح JNI نجح، وبقي عائق Os.link المستقل

### 140.1 النتيجة النهائية
- GitHub Actions Run 20: **49351085198**، Job **151872252459**، على commit الكود `7f5961ab1088e363963bf2872939e088734783a2`.
- الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49351085198
- النتيجة النهائية: **completed / failure**. نجح التحقق من snapshots المصدر الخاص، وبناء Debug وRelease، وإعداد محاكي Android 15 / API 35 وتجميع المكتبات الأصلية لكل ABIs.
- بدأ Android instrumentation بـ **9 اختبارات**. فشل اختبار واحد فقط: `exactSourcePluginPublishesExclusivelyAndNeverReplaces` عند `Os.link` برسالة `EACCES (Permission denied)`. إذن 8 اختبارات اجتازت، والوظيفة فشلت بسبب الاختبار المطابق للمصدر الخاص وحده.
- سجل logcat أكد مجدداً `dirUid=10209` و`sourceUid=10209` مع `errno=13`. هذا يثبت تكرار الرفض في محاكي Android 15 نفسه، ولا يثبت أن جميع أجهزة Android أو أنظمة الملفات ترفض hard links.

### 140.2 ما تم حسمه في هذا التشغيل
- اختفى `UnsatisfiedLinkError`: JNI implementation لـ `createAndSyncTracked()` أصبحت مرتبطة وقابلة للاستدعاء.
- `tracked_create=PASS precreate_errno=EBADF no_file=PASS`: فشل `openat` قبل إنشاء الاسم أعاد errno سالباً، ولم يُنشأ ملف.
- `size_limit=PASS no_files_created=PASS`: حد الحجم يُرفض قبل إنشاء أي ملف.
- primitive `renameat2(RENAME_NOREPLACE)` اجتاز النشر وfile fsync وdirectory fsync وread-back وno-replace.
- primitive race اجتاز بوجود فائز واحد و`EEXIST` للطرف الآخر مع بايتات نهائية كاملة.
- candidate الكامل اجتاز النشر والتصادم وحفظ الهدف والتنظيف؛ كما اجتاز سباق candidate بفائز واحد و`EEXIST` للطرف الآخر دون temp artifacts.
- لم يُختبر بعد فشل write/fsync/close بعد نجاح `openat`، ولا فشل unlinkat أو fsync أثناء التنظيف. لا نعتبر tracked-create test وحده دليلاً على سلامة cleanup بعد إنشاء الملف.

### 140.3 القرار والخطوة التالية
1. لا نعيد Run 20 أو الاختبارات التي نجحت على commit نفسه.
2. الخطوة التالية هي إضافة fault injection مضبوط في **validation harness فقط**، مع حصر hooks في Debug وإثبات غيابها من Release. يجب أن تغطي حالات ما بعد openat: write failure، file fsync failure، close failure، ثم cleanup unlinkat failure وdirectory fsync failure؛ ويجب أن يحافظ Java على الخطأ الأصلي ويضيف فشل التنظيف كـ suppressed، وألا يحذف اسماً لم تنشئه العملية.
3. بعد ذلك تختبر حالات unsupported syscall مثل `ENOSYS` و`EINVAL` و`EOPNOTSUPP` دون fallback إلى `rename()` قابل للاستبدال.
4. يظل `Os.link EACCES` مانعاً في exact-source parity. لا نتجاوزه ولا نغيّر snapshot؛ يلزم تصميم بديل no-replace ومقارنة دلالية كاملة قبل أي نقل للمصدر الخاص.
5. لا يتم نقل candidate إلى المستودع الخاص ولا تفعيل `integrationEnabled` أو كشف/استدعاء migration API. متطلبات OS lock وfencing وإعادة قراءة generation/live state والتأكيد الصريح واختبارات PluginCall والتنافس والانقطاع والاستعادة ما زالت قائمة.

### 140.4 المتبقي حتى النشر
لا يوجد APK إنتاجي جديد أو إصدار جاهز للنشر. المتبقي: fault injection وتنظيف post-open، إثبات عزل hooks عن Release، unsupported syscall behavior، حسم exact-source `Os.link EACCES` بتصميم no-replace مثبت، توافق الأجهزة/filesystems، OS lock وfencing وإعادة التحقق والتأكيد الصريح، تكامل PluginCall واختبارات الاستعادة، ثم build/sign واختبار التحديث من 2.0.39 وموافقة صريحة على النشر. لا يوجد موعد نشر موثوق حالياً، وبوابة الترحيل تظل مغلقة.


## 141. Run 27 — CMake parsing failure in the new fault-injection harness

### 141.1 Verified result
- GitHub Actions Run 27: **49359358802**, Job **151901846127**, code SHA **3de6491d2d3342de67cfd6e79033346aa227a537**.
- Link: https://github.com/yasser3381/mukhbiri-build/actions/runs/49359358802
- The workflow completed with failure before native compilation and before instrumentation. Exact-source snapshot verification and dependency setup succeeded; Java compilation progressed, but :app:configureCMakeDebug[arm64-v8a] failed while parsing CMakeLists.txt at line 9. The log states: Parse error. Expected "(", got newline.
- Therefore none of the newly added post-create fault-injection tests ran. This is a build-script parsing failure, not evidence about write/fsync/close or cleanup behavior. The prior successful candidate tests remain valid only for their earlier tested commits.

### 141.2 Corrective change
- Re-read the exact CMakeLists from Run 27's head SHA and the current validation branch. Replaced the multiline if()/endif() compile-definition block with a single generator-expression target_compile_definitions() entry controlled by MIGRATION_BACKUP_TEST_HOOKS.
- This retains the intended build contract: Debug passes -DMIGRATION_BACKUP_TEST_HOOKS=ON; Release passes OFF; the native fault-hook macro should therefore be compiled only in Debug. The workflow's explicit APK verifier must still prove Release contains no test hooks before considering this closed.
- Fix commit: e331921fd3bedcbcfe8e5e794fdc14b8b8c4a6de. Validation branch only; no private app repository, production source, main branch, Keystore, or migration integration changed.

### 141.3 Next verification
1. Check that Actions started for commit e331921fd3bedcbcfe8e5e794fdc14b8b8c4a6de and verify the exact head SHA.
2. If CMake config succeeds, inspect Debug and Release compile plus the explicit Release hook-isolation verifier.
3. Only then assess instrumentation results for injected write/fsync/close and cleanup failures. Preserve any new failure and fix only its demonstrated cause; do not rerun previously successful commits.
4. Os.link EACCES remains an independent exact-source parity blocker and must not be skipped or relabeled as success.

### 141.4 Remaining before publication
No production APK is ready. Remaining gates include fault-injection/cleanup tests, Debug-only hook proof, exact-source Os.link EACCES resolution through a semantically equivalent no-replace design, unsupported syscall behavior without unsafe rename() fallback, device/filesystem compatibility, native OS lock and fencing, live-state/generation revalidation, explicit user confirmation, PluginCall integration, interruption/recovery/concurrency tests, then release build/signing and update testing from 2.0.39 with explicit publication approval. No reliable publication date can be given; migration remains disabled.


## 142. Run 28 — fault-injection cleanup coverage passed; exact-source hard-link remains blocked

### 142.1 Verified result
- GitHub Actions Run 28: **49367073220**, Job **151929574286**. Link: https://github.com/yasser3381/mukhbiri-build/actions/runs/49367073220
- Code head was the CMake correction commit `e331921fd3bedcbcfe8e5e794fdc14b8b8c4a6de` (workflow run started for that commit). CMake configuration and Debug/Release builds succeeded.
- Explicit APK inspection passed: `DEBUG_NATIVE_FAULT_HOOKS_PRESENT=PASS` and `RELEASE_NATIVE_FAULT_HOOKS_ABSENT=PASS`.
- Instrumentation reached 12 tests. The following new fault coverage passed: post-open write failure, file fsync failure, close failure, temp cleanup; cleanup directory-fsync failure after unlink; preservation of primary write error with unlink failure retained as suppressed. Log markers: `post_open_write=PASS file_fsync=PASS close=PASS temp_cleanup=PASS`, `cleanup_dir_fsync_failure=PASS temp_unlinked=PASS`, `primary_error_preserved=PASS unlink_failure_suppressed=PASS`.
- Overall workflow remains **failure** because `exactSourcePluginPublishesExclusivelyAndNeverReplaces` failed on `Os.link` with `EACCES`. The independent hard-link diagnostic reproduced errno 13. Do not suppress or skip this exact-source test.

### 142.2 Next test addition — unsupported renameat2 behavior
- Added validation-only native fault injection for selected `renameat2` errno values and an instrumentation case to test `ENOSYS` (38), `EINVAL` (22), and `EOPNOTSUPP` (95).
- Intended assertion: candidate reports the original syscall error, publishes no target, leaves no temp file after cleanup, and does not fall back to ordinary `rename()`.
- Native hook commit: `fb09f9e130fca7eb2c79700b78d781f5edc09acc`.
- Instrumentation test commit: `8897aa3ca9f7ab306453c594d65c7a25a8cfc6d7`.
- These new cases are **not yet verified by Actions** at the time of this memo update. Do not treat them as passing until a run tied to the test commit completes.

### 142.3 Remaining before publication
Fault-injection coverage for post-open write/fsync/close and cleanup behavior is now evidenced on Run 28, and Debug-only native hook isolation is proven for that commit. Still outstanding: run and verify unsupported-syscall fail-closed tests; resolve exact-source `Os.link EACCES` without weakening no-replace semantics; verify device/filesystem compatibility; implement and test native OS lock/fencing, live-state and generation revalidation, explicit user confirmation, PluginCall integration, interruption/recovery/concurrency; then release build/signing and update test from 2.0.39 with explicit approval. No production APK is ready and no reliable publication date exists. Migration remains disabled.


## 143. نتائج اختبار رفض renameat2 غير المدعوم — Run 30

- اختُبر commit الاختبار `8897aa3ca9f7ab306453c594d65c7a25a8cfc6d7` في GitHub Actions Run **30** / `49369184380`، job `151937046815`.
- رابط التشغيل: https://github.com/yasser3381/mukhbiri-build/actions/runs/49369184380
- نجح التحقق من source snapshots، وبناء Debug وRelease، وفاحص عزل hooks بين Debug/Release، وإقلاع محاكي Android 15.
- بدأت 13 اختبارات instrumentation. فشل اختبار المصدر الخاص `exactSourcePluginPublishesExclusivelyAndNeverReplaces` عند `Os.link` بسبب `EACCES (Permission denied)`؛ وهذا يكرر عائق hard-link المقاس سابقاً ولا يثبت خللاً في اختبارات renameat2.
- نجحت علامة `RENAME_NOREPLACE_UNSUPPORTED`: `ENOSYS` و`EINVAL` و`EOPNOTSUPP` كلها تُرجع الفشل الأصلي، دون fallback إلى `rename()`، ودون نشر target أو ترك temp.
- نجحت كذلك اختبارات candidate: tracked create، نشر كامل، collision بـ `EEXIST`، سباق فائز واحد، حدود الحجم، وتنظيف الملفات مع الحفاظ على الخطأ الأصلي عند فشل unlink.
- النتيجة الإجمالية Run 30 = failure بسبب اختبار hard-link للمصدر الخاص فقط؛ لا يجوز تسجيل التشغيل كنجاح شامل ولا إعادة نفس الاختبارات على commit نفسه.

## 144. تمثيل حالة النشر غير المؤكد ومسار المصالحة — CI قيد التشغيل

- بعد مراجعة `Renameat2DurablePublisherCandidate.writeExclusiveDurable()` ظهر أن نجاح `renameat2` يتبعه `fsync(directory)` ثم read-back. إذا فشل fsync أو read-back، يكون الملف النهائي قد نُشر بالفعل، لكن الاستثناء السابق لم يميز هذه الحالة عن فشل ما قبل النشر.
- Commit التنفيذ `e6ffb9a2b312c538bede55a0db57b3b9430da11f`: أضيف `PublishedButUnconfirmedException` ويحمل مرجع target المنشور، وتُحفظ علة فشل durability/read-back كسبب أصلي. لا تتم محاولة حذف target بعد نجاح renameat2.
- أضيف `confirmPublishedTarget()` لمسار مصالحة صريح: يفتح الدليل، يعيد fsync، يقرأ target ضمن حدود الحجم/النوع، ويقارن البايتات المتوقعة؛ لا ينشئ target ولا يستبدله.
- Commit الاختبار `e5ee693e41008b229ebbdd9928a359242e89fc4e`: يحقن فشل directory fsync بعد النشر، ويتحقق من أن الاستثناء يعلن حالة published-but-unconfirmed، وأن target موجود ويحوي البايتات الكاملة، ثم يزيل الحقن ويجري المصالحة بنجاح دون ملفات إضافية.
- Actions Run **32** / `49370339641` أُطلق تلقائياً على commit الاختبار، وحالته عند كتابة هذه المذكرة `in_progress`. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49370339641. لم تُقرأ نتيجة البناء/الاختبارات بعد؛ لا تسجل هذه الإضافة كناجحة حتى اكتمال التشغيل.
- هذا candidate في مستودع التحقق العام فقط؛ لا يثبت بعد توافقه مع أجهزة Android فعلية أو نقله للمصدر الخاص. اختبار المصدر الخاص ما زال يفشل عند `Os.link EACCES`.

### 144.1 المتبقي حتى النشر

انتظار Run 32 وقراءة نتيجة اختبار published-but-unconfirmed تحديداً. بعد ذلك تبقى مراجعة semantics المصالحة عند read-back failure، ومقارنة candidate method-by-method مع plugin الخاص واختيار no-replace مدعوم على أجهزة Android المستهدفة، ثم سد فجوة OS lock/fencing وإعادة قراءة generation وتأكيد المستخدم وربط PluginCall/bridge. لا تفعّل `integrationEnabled` ولا الترحيل. وبعد إغلاق ذلك فقط: بناء وتوقيع إصدار الإنتاج واختبار التحديث من `2.0.39` وموافقة النشر. لا يوجد APK إنتاجي جديد أو موعد نشر موثوق.


## 145. نتائج Run 32 — اختبار حالة النشر غير المؤكد

- Run **32** / `49370339641`، job `151941119019`، على commit الاختبار `e5ee693e41008b229ebbdd9928a359242e89fc4e`.
- رابط Actions: https://github.com/yasser3381/mukhbiri-build/actions/runs/49370339641
- نجح: التحقق من snapshots للمصدر الخاص، بناء Debug وRelease، فاحص عزل native test hooks، وإقلاع Android 15 emulator.
- بدأت 14 اختبارات instrumentation. نجح الاختبار الجديد وسجل `published_unconfirmed=EXPLICIT recovery_fsync=PASS readback=PASS no_replace=PASS`: حُقن فشل directory fsync بعد renameat2، وتم إثبات أن target موجود ويحمل payload كاملاً، ثم نجحت المصالحة بإعادة fsync وقراءة البايتات دون إنشاء/استبدال target.
- نجحت كذلك علامات الاختبارات السابقة: `RENAME_NOREPLACE_UNSUPPORTED` للأخطاء ENOSYS/EINVAL/EOPNOTSUPP، complete protocol، collision EEXIST، سباق فائز واحد، حدود الحجم، tracked create، fault cleanup، والحفاظ على الخطأ الأصلي.
- فشل instrumentation واحد فقط: `exactSourcePluginPublishesExclusivelyAndNeverReplaces` بسبب `Os.link` -> `EACCES (Permission denied)`. التشخيص يؤكد directory/file كلاهما UID 10209، directory mode 40700، source mode 100600؛ مع ذلك kernel/emulator يمنع hard link. هذا يمنع نجاح workflow الإجمالي لكنه لا يلغي نجاح candidate protocol tests.
- النتيجة الإجمالية Run32 = failure بسبب اختبار hard-link exact-source. لا تعاد هذه الاختبارات على commit نفسه.

## 146. مراجعة تالية لازمة قبل نقل candidate

- مراجعة `Renameat2DurablePublisherCandidate` بعد Run32: حالة published-but-unconfirmed نجحت عند فشل fsync بعد النشر.
- الاختبار الحالي لا يغطي بعد فشل read-back بعد نجاح renameat2، ولا يميز حالة فشل إغلاق directory descriptor بعد اكتمال fsync/read-back عن فشل durability. يلزم اختبار read-back failure injected، ومراجعة semantics close failure كي لا يعاد وصف نشر تم التحقق منه على أنه غير مؤكد.
- يجب إبقاء كل ذلك في مستودع التحقق العام. لا يُنقل candidate للمصدر الخاص ولا يُغيّر plugin الخاص بسبب هذه النتائج وحدها.

### 146.1 المتبقي حتى النشر

إغلاق اختبارات read-back failure وclose failure semantics، ثم حل بديل no-replace للمصدر الخاص بدليل على أجهزة Android المستهدفة (العائق الحالي Os.link EACCES)، وبعدها إغلاق OS lock/fencing وإعادة قراءة generation وتأكيد المستخدم وربط bridge/PluginCall واختبارات الانقطاع/التزامن/الاستعادة. لا تفعيل للترحيل ولا تعديل للمستودع الإنتاجي في هذه المرحلة. بعد ذلك فقط يمكن الانتقال لبناء وتوقيع واختبار تحديث الإنتاج من 2.0.39 ومراجعة النشر.


## 147. اختبار فشل read-back بعد النشر — قيد التحقق في Actions

- أضيفت واجهة `ReadBackReader` في candidate لتوفير حقن فشل قراءة بعد نجاح `renameat2` وdirectory fsync، دون تغيير مسار الكتابة الافتراضي الذي يستخدم `readFile` الفعلي.
- Commit الواجهة `e9b9e0fca8188ea0bdc87413019b3f4e84ccad91`، ثم اختبار الفشل/المصالحة commit `6acb3cce2b00a8e1d23914bb054c2c3ebf6d317d`، ثم تنسيق signature commit `4e51765933d4e82445cda6c7097f3ecb6d6c1700`.
- الاختبار الجديد `candidateExposesPublishedButUnconfirmedStateAfterReadbackFailure` يحقن IOException في read-back بعد النشر، ويتحقق من بقاء target الكامل، ومن حفظ سبب الفشل، ثم يعيد `confirmPublishedTarget` للتحقق من نفس الملف دون استبدال أو duplicate.
- Run 33 على commit `e9b9e0f...`: https://github.com/yasser3381/mukhbiri-build/actions/runs/49373891399
- Run 34 على commit `6acb3cc...`: https://github.com/yasser3381/mukhbiri-build/actions/runs/49373915443
- Run 35 على أحدث commit `4e517659...`: https://github.com/yasser3381/mukhbiri-build/actions/runs/49373986914
- عند تحديث المذكرة: Run 35 ما زال `in_progress`، وRun 34 وRun 33 أيضاً ظهرا قيد التنفيذ؛ لم تُقرأ بعد نتائج instrumentation. Run 35 هو التشغيل المرجعي للأحدث، ويشمل source parity/build/hooks/instrumentation على أحدث SHA. لا تُسجل اختبارات read-back الجديدة ناجحة حتى ظهور marker `readback_failure=EXPLICIT recovery=PASS no_replace=PASS`.
- لا حاجة لإعادة تشغيل الاختبارات بعد اكتمال Run 35 على SHA نفسه؛ عالج الفشل المحدد فقط إذا ظهر.

### 147.1 المتبقي حتى النشر

انتظار Run 35 للتحقق من read-back failure test، ثم حسم semantics فشل إغلاق directory descriptor بعد نجاح fsync/read-back (يجب ألا يُصنف خطأ الإغلاق خطأً على أنه فشل نشر). ما زال `Os.link EACCES` في exact-source test عائقاً مستقلاً، ولم يُنقل candidate إلى المصدر الخاص. بعد ذلك تبقى OS lock/fencing، live generation revalidation، موافقة المستخدم، ربط bridge/PluginCall، اختبارات الاستعادة/التزامن، ثم بناء وتوقيع واختبار تحديث الإنتاج من 2.0.39. لا تغيير في المستودع الخاص ولا تفعيل ترحيل أو نشر.


## 148. حسم Run 35 — read-back failure بعد النشر

- GitHub Actions Run **35** / **49373986914**، job **151954172811**، commit المختبر **4e51765933d4e82445cda6c7097f3ecb6d6c1700**.
- الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49373986914
- النتيجة النهائية: **completed / failure**. نجح التحقق من snapshots، وبناء Debug وRelease، وفاحص عزل native hooks، وإقلاع Android 15 emulator.
- بدأت **15** اختبارات instrumentation. نجحت حالة read-back failure الجديدة وسجلت **readback_failure=EXPLICIT recovery=PASS no_replace=PASS**: بعد نجاح النشر وdirectory fsync، فشل read-back المحقون، فاحتفظت العملية بالملف المنشور ثم تمت المصالحة والتحقق من البايتات دون استبدال أو duplicate.
- نجحت كذلك candidate protocol، collision EEXIST، race بفائز واحد، unsupported renameat2 errors، حدود الحجم، tracked create، post-create cleanup faults، والحفاظ على الخطأ الأصلي مع suppression.
- الفشل الوحيد كان exact-source exactSourcePluginPublishesExclusivelyAndNeverReplaces عند Os.link مع EACCES. logcat أعاد تشخيص hard-link errno 13. إذن فشل Run35 ليس في read-back candidate بل في سلوك hard-link داخل plugin الأصلي على المحاكي.
- لا نعيد Run35 أو اختبارات read-back على commit نفسه.

## 149. تصنيف فشل إغلاق directory descriptor بعد النشر — تنفيذ جديد قيد التحقق

- أظهر فحص candidate أن close failure بعد نجاح renameat2 وdirectory fsync وread-back كان يخرج كـ IOException عام؛ وهذا لا يوضح أن الملف نُشر وتم التحقق من بايتاته بالفعل.
- في فرع التحقق العام فقط، أضيف DirectoryCloser قابل للحقن، وPublishedAndVerifiedCloseFailureException يحمل target المنشور ويصنف الحالة بوضوح: النشر والتحقق نجحا، لكن إغلاق descriptor أبلغ عن خطأ. لا يحذف الكود target ولا يحاول إعادة النشر.
- في مسار وجود خطأ أساسي سابق مثل read-back failure، يبقى الخطأ الأساسي هو cause، ويضاف close failure كـ suppressed بدلاً من أن يستبدله.
- التنفيذ commit: c68b80042bdf9c41ca714c451f7da5d1ff20c940.
- الاختبار commit: 91d0bfbdc43b940f64dc68f64079fef08cd3ce37.
- الاختبار يغلق descriptor فعلياً ثم يحقن errno=5 كإشارة فشل إغلاق، ويتحقق من أن الاستثناء يصرح بأن target منشور ومتحقق، وأن الملف الكامل يبقى وحيداً بلا temp. ويختبر أيضاً أن close failure الثانوي لا يطمس read-back EIO الأصلي.
- أطلقت Actions تشغيلين تلقائيين بسبب commit التنفيذ والاختبار:
  - Run 36: https://github.com/yasser3381/mukhbiri-build/actions/runs/49375321745 — head c68b80042bdf9c41ca714c451f7da5d1ff20c940.
  - Run 37: https://github.com/yasser3381/mukhbiri-build/actions/runs/49375329443 — head 91d0bfbdc43b940f64dc68f64079fef08cd3ce37.
- كلا التشغيلين كانا in_progress عند تسجيل هذا القسم. Run 37 هو المرجع للاختبار الكامل على أحدث SHA؛ لا تسجل semantics الجديدة ناجحة قبل قراءة نتيجة instrumentation وعلامة close_failure=EXPLICIT published_verified=PASS primary_error_preserved=PASS.
- لا يعاد أي اختبار ناجح سابق على SHA نفسه. إذا ظهر فشل جديد، يعالج السبب المحدد فقط.

### 149.1 المتبقي حتى النشر

لا يوجد إصدار إنتاجي جاهز. أولاً يجب إكمال Run37 والتأكد من اختبار close semantics؛ ويظل exact-source Os.link EACCES حاجزاً مستقلاً أمام اعتماد مسار plugin الأصلي. بعده لا تزال مطلوبة مقارنة دلالية نهائية وتوافق أجهزة Android، ثم OS lock عابر للعمليات مع fencing، وإعادة قراءة live state/generation، وتأكيد المستخدم، وربط PluginCall/bridge واختبارات الانقطاع والتنافس والاستعادة. لم يتغير المستودع الخاص ولم تُفعّل integrationEnabled أو عملية الترحيل. وبعد إغلاق تلك البوابات فقط يأتي build/sign واختبار التحديث من 2.0.39 وموافقة النشر. لا يوجد موعد نشر يمكن إثباته الآن.


### 149.2 تصحيح مرجع قارئ الاختبار قبل اعتماد التشغيل

- عند مراجعة test source بعد الإضافة، ظهر أن method reference كان يشير إلى readFile الخاص private method داخل candidate، وبالتالي لا يمكن لفئة الاختبار استدعاؤه مباشرة.
- تم تصحيح الاختبار لاستخدام helper readBytes الموجود في فئة الاختبار نفسها، دون تغيير مسار candidate الإنتاجي أو semantics.
- إصلاح compile-only للاختبار commit: 8e1bb974a5f7452c97fd52baae8450d5140716e2.
- لا نعتمد Run 37 لاختبار close الجديد إن انتهى بعد هذا الإصلاح؛ المرجع النهائي يجب أن يكون Actions على commit الإصلاح الأحدث. لا نعيد أي اختبار ناجح على commit قديم.


### 149.3 التشغيل المرجعي بعد تصحيح الاختبار

- بعد commit التصحيح 8e1bb974a5f7452c97fd52baae8450d5140716e2، أطلق GitHub Actions Run **38**: https://github.com/yasser3381/mukhbiri-build/actions/runs/49375475028
- head SHA مطابق لالتزام التصحيح. عند هذا التحديث، الوظيفة 151959479213 ما زالت in_progress؛ انتهى checkout وJava، وكان إعداد Gradle جارياً. لم يبدأ compile أو instrumentation بعد.
- Run 38 هو المرجع الوحيد لاعتماد اختبار close-failure على أحدث SHA. Run 36 و37 سبقا تصحيح مرجع الاختبار، فلا نستخدمهما لإثبات نجاح الاختبار النهائي.


## 150. Run 38 — اختبار close failure بعد التصحيح النهائي

- التشغيل المرجعي على commit **8e1bb974a5f7452c97fd52baae8450d5140716e2**: https://github.com/yasser3381/mukhbiri-build/actions/runs/49375475028
- الوظيفة **151959479213** اكتملت بنتيجة **failure**. جميع خطوات الإعداد، exact-source snapshot verification، بناء Debug وRelease، وفاحص عزل native fault hooks نجحت. محاكي Android 15 أقلع وبدأ **16** اختبار instrumentation.
- نجح الاختبار الجديد وسجل صراحة: `close_failure=EXPLICIT published_verified=PASS primary_error_preserved=PASS`. descriptor أُغلق فعلياً، ثم أُعيد خطأ close اصطناعي؛ بقي الملف المنشور سليماً ومتحققاً، ولم تُنشأ ملفات مؤقتة. وفي حالة read-back error سابق، بقي الخطأ الأصلي cause وأضيف close failure كـ suppressed.
- نجحت كذلك علامات `readback_failure=EXPLICIT recovery=PASS no_replace=PASS` و`published_unconfirmed=EXPLICIT recovery_fsync=PASS readback=PASS no_replace=PASS`، إضافة إلى complete protocol، collision EEXIST، race one-winner، unsupported ENOSYS/EINVAL/EOPNOTSUPP fail-closed، الحجم الأقصى، tracked-create، وcleanup fault injection.
- الفشل الوحيد في instrumentation: `exactSourcePluginPublishesExclusivelyAndNeverReplaces` عند `Os.link` مع `EACCES`. التشخيص أكد UID متطابقاً للملف والمجلد ومع ذلك errno=13. هذا دليل على فشل hard-link في بيئة المحاكي الحالية، ولا يثبت أن كل أجهزة Android ترفضه.
- النتيجة: **15/16 اختبارات ناجحة**؛ لا نعيد هذه الاختبارات على SHA نفسه. نجاح المرشح لا يُحوّل فشل exact-source إلى نجاح ولا يبرر إخفاء الاختبار.

## 151. القرار الفني التالي — مسار إزالة الاعتماد على hard-link

- تمت مراجعة المصدر الأصلي المحفوظ ببصمة SHA `bec2ff14de2f1e9b45d3ba1e60b174f94743c683`. طريقة النشر الحالية تنفذ `Os.link(temp,target)` ثم fsync للمجلد، read-back، ثم حذف الاسم المؤقت وfsync ثانٍ. هذا هو الموضع الذي يفشل في المحاكي.
- المرشح البديل يستخدم directory file descriptor مفتوحاً بـ `O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC`، وإنشاء temp عبر `openat(O_CREAT|O_EXCL|O_NOFOLLOW)`, ثم `renameat2(RENAME_NOREPLACE)` descriptor-relative، وبعده fsync للدليل وread-back. لا يوجد fallback إلى `rename()` العادي عند ENOSYS/EINVAL/EOPNOTSUPP؛ الاختبارات أثبتت fail-closed والتنظيف.
- قرار النقل إلى المصدر الخاص ما زال **مؤجلاً**: يجب أولاً نقل helper من probe validation إلى واجهة native إنتاجية باسم مستقل، ومراجعة build integration لكل ABI، والتأكد من دعم syscall على نطاق إصدارات الأجهزة المستهدفة. لا نعتبر اختبار x86_64 / Android 15 دليلاً على جميع kernels أو أنظمة الملفات.
- لا يُغيّر `integrationEnabled` ولا bridge ولا مسار الترحيل. لا تعديل للمستودع الخاص، ولا تغيير مفتاح Keystore أو صيغة النسخ.

### 151.1 المتبقي حتى النشر

1. اعتماد قرار no-replace publication بعد اختبار توافق kernel/filesystem على مستويات Android المستهدفة؛ دون fallback قابل للاستبدال.
2. دمج native directory operations في مصدر التطبيق الخاص على فرع التطوير فقط بعد مراجعة patch وخطة رجوع، ثم اختبار exact plugin المعدل وليس helper منفصلاً فقط.
3. إغلاق strict JSON/UTF-8 validation في المصدر الأصلي ومراجعة فرق المصدر مقابل harness.
4. OS lock عابر للعمليات مع fencing، وإعادة قراءة generation/live state قبل commit، وتأكيد المستخدم.
5. ربط PluginCall/bridge واختبارات انقطاع/تزامن/استعادة، ثم build/sign واختبار ترقية من 2.0.39 وموافقة نشر صريحة.

لا يوجد APK إنتاجي جاهز، ولا موعد نشر يمكن إثباته حالياً. جميع الأعمال المسجلة هنا تخص فرع التحقق العام؛ المستودع الخاص بقي دون تعديل.


## 152. اختبار توافق renameat2 على Android API 28 — تشغيل جديد

- لأن التحقق السابق كان على Android 15/API 35 ومحاكي x86_64 فقط، أضفت اختباراً منفصلاً يستهدف فجوة توافق kernel في الحد الأدنى العملي الأقدم.
- الاختبار `Renameat2KernelCompatibilityTest.renameat2NoReplaceIsAvailableAndNeverReplacesExistingTarget` ينفذ native `renameat2(RENAME_NOREPLACE)` فعلياً على app-private directory: ينشر الملف الأول، ثم يحاول نشر ملف ثانٍ إلى الاسم نفسه، ويتطلب EEXIST=17 مع بقاء بايتات الملف الأصلي. يزيل temp المتبقي ويعمل directory fsync قبل التنظيف.
- ملف الاختبار commit: `017aea6a6d125621b835873aad6940a5b93f8371`.
- أضيف workflow مستقل `.github/workflows/android-migration-backup-renameat2-compat.yml` يستهدف Android API 28 مع compile SDK 35 وNDK 27.2، ويشغّل هذا الاختبار فقط حتى لا يخلط نتيجة توافق syscall مع فشل hard-link المعروف في plugin الأصلي.
- workflow commit: `ddaa63656012086bf18e43326270a761d24d324e`.
- GitHub Actions Run 1: https://github.com/yasser3381/mukhbiri-build/actions/runs/49376976037 — job `151964916780`، workflow `Android migration backup renameat2 kernel compatibility`، head commit `ddaa63656012086bf18e43326270a761d24d324e`.
- عند التسجيل، job كان in_progress بعد بدء checkout، ولم يصل بعد إلى compile أو emulator instrumentation. لا نستنتج دعم API 28 قبل ظهور علامة `RENAMEAT2_KERNEL_COMPAT PASS`.
- Run 39 في workflow exact-source على commit الاختبار `017aea6...` منفصل ويغطي مجموعة الاختبارات كاملة؛ لا نكرر الاختبارات نفسها على commit نفسه.

### 152.1 المتبقي حتى النشر

اختبار API 28 لا يغلق وحده توافق جميع الأجهزة، لكنه يضيف دليلاً على kernel أقدم من API 35. بعد نتيجته نحدد هل `renameat2` متاح على هذه البيئة أم يفشل fail-closed. لا يزال عائق `Os.link EACCES` في المصدر الأصلي قائماً، ولا تزال عملية نقل helper إلى native production API، strict JSON/UTF-8، OS lock/fencing، live-generation revalidation، تأكيد المستخدم، bridge، اختبارات الاستعادة والتزامن، ثم build/sign وموافقة النشر مطلوبة. لا تغيير في المستودع الخاص أو تفعيل الترحيل.


### 152.2 حالة التشغيلين بعد بدء التحقق

- Run 39 exact-source suite: https://github.com/yasser3381/mukhbiri-build/actions/runs/49376947354 — job `151964810149`، انتهى إعداد Android API 35 والتحقق من source snapshots، وكان بناء Debug/Release جارياً. هذا التشغيل يضم الاختبار الجديد في مجموعة API35 ولا يعاد على نفس SHA.
- API 28 compatibility Run 1: https://github.com/yasser3381/mukhbiri-build/actions/runs/49376976037 — job `151964916780`، اكتمل checkout وJava وGradle وتثبيت Capacitor، وكان تثبيت Android toolchain جارياً. لم يبدأ اختبار kernel بعد.
- لا توجد نتيجة نجاح/فشل جديدة حتى هذه القراءة؛ التشغيلان ما زالا in_progress. رابط API28 هو المرجع الوحيد لإثبات syscall على Android 9/API28.

## 153. نتائج تشغيل API 28 ومجموعة exact-source — 14 ديسمبر 2026

- بعد انتهاء التشغيلين، جرى فحص job logs مباشرة، ولم يُعاد أي اختبار على commit سابق.
- **API 28 compatibility Run 1**: https://github.com/yasser3381/mukhbiri-build/actions/runs/49376976037 — job `151964916780`، head workflow commit `ddaa63656012086bf18e43326270a761d24d324e`، النتيجة `failure`. سبب الفشل ليس رفض syscall ولا نتيجة اختبار: محاكي Android لم يظهر في ADB (`device 'emulator-5554' not found`) طوال فترة الانتظار، ثم انتهى job بـ `Timeout waiting for emulator to boot`. لم يبدأ instrumentation، ولذلك تظل نتيجة دعم `renameat2` على API 28 **غير محسومة**. لا نسجلها نجاحاً أو فشلاً وظيفياً.
- **Exact-source suite Run 39**: https://github.com/yasser3381/mukhbiri-build/actions/runs/49376947354 — job `151964810149`، head commit `017aea6a6d125621b835873aad6940a5b93f8371`، النتيجة `failure`. بناء Debug وRelease نجحا، وفحص عزل native fault hooks نجح. بدأ Android 15 instrumentation بعدد 17 اختباراً، واكتملت الاختبارات مع فشل واحد فقط في `exactSourcePluginPublishesExclusivelyAndNeverReplaces` بسبب `Os.link` مع `EACCES (Permission denied)`.
- علامات المرشح `renameat2` نجحت في التشغيل نفسه: complete protocol، collision `EEXIST`، حفظ target الأصلي، race بفائز واحد، directory fsync/read-back، read-back failure recovery، published-unconfirmed، close failure semantics، fail-closed عند `ENOSYS/EINVAL/EOPNOTSUPP`، وحد الحجم والتنظيف. لا تزيل هذه النجاحات فشل المصدر الأصلي.
- **الاستنتاج**: لا توجد بعد نتيجة API28. على API35 المرشح البديل يعمل ضمن harness، بينما المصدر الأصلي ما زال يفشل في hard-link. لا تُنقل آلية المرشح إلى التطبيق الخاص قبل تحويلها من probe إلى native production API ومراجعة ABI/build integration.
- الخطوة التالية المحددة: مراجعة workflow API28 وإعداد المحاكي/الصورة والـ runner، ثم تعديل سبب boot instability فقط وإطلاق اختبار API28 جديد على commit جديد. بالتوازي يبقى مسار exact-source blocker بحاجة إلى candidate patch يعالج النشر دون hard-link، مع الحفاظ على اختبار المصدر الأصلي وعدم تعطيله.
- لا تعديل للمستودع الخاص `yasser3381/mukhbiri`، ولا تغيير `integrationEnabled=false`، ولا تنفيذ migration أو نشر.

### 153.1 المتبقي حتى النشر

لا يوجد إصدار إنتاجي جاهز ولا موعد نشر مثبت. ما زال يلزم: حسم توافق API28/إصدارات Android المستهدفة؛ حل `Os.link EACCES` في مصدر الإضافة نفسه واختبار المصدر المعدل؛ نقل native directory operations من probe إلى API إنتاجية لكل ABI؛ strict JSON/UTF-8 في المصدر الخاص؛ OS lock مع fencing وإعادة فحص generation/live state وتأكيد المستخدم؛ ربط bridge/PluginCall واختبارات التزامن والانقطاع والاستعادة؛ ثم build/sign واختبار الترقية من 2.0.39 وموافقة نشر صريحة. جميع الأعمال الحالية في فرع التحقق العام فقط.

## 154. إصلاح إعداد إقلاع محاكي API 28 في GitHub Actions

- تحليل سجل Run 1 أوضح السبب الدقيق: runner يعمل دون hardware acceleration، وandroid-emulator-runner بدأ المحاكي مع `-accel off`، لكن متغير السماح بـ TCG لم يكن مضبوطاً. سجل المحاكي نصاً: `Software CPU emulation (-accel off) is not supported ... set ANDROID_I_WANT_MY_TCG=yes`. لذلك كان فشل الإقلاع إعداد CI، لا اختبار kernel.
- تم تعديل workflow المستقل فقط `.github/workflows/android-migration-backup-renameat2-compat.yml` لإضافة environment variable `ANDROID_I_WANT_MY_TCG: "yes"` على خطوة تشغيل API28 emulator.
- commit الإصلاح: `e16ae7fa5f0efb3bf62098741a6661fc48502fb7`.
- تم الاستعلام عن Actions runs المرتبطة بهذا commit مرتين عبر GitHub، ولم يُرجع المصدر أي run حتى آخر تحقق. لذلك لا أدعي أن تشغيل الاختبار بدأ، ولا أسجل نجاحاً أو فشلاً جديداً. صفحة workflow لمتابعة ظهور التشغيل: https://github.com/yasser3381/mukhbiri-build/actions/workflows/android-migration-backup-renameat2-compat.yml
- عند ظهور run جديد، يجب التحقق من أن emulator تجاوز خطوة boot، ثم البحث عن العلامة `RENAMEAT2_KERNEL_COMPAT PASS publish=PASS collision=EEXIST original_preserved=PASS`. إذا فشل بعد boot، نصنف النتيجة حسب errno الفعلي؛ لا نخلط فشل الإقلاع مع عدم دعم syscall.
- لا يعاد Run39 على SHA نفسه؛ فشل exact-source `Os.link EACCES` معروف وموثق، بينما كل اختبارات candidate في تشغيله نجحت. لا تعديل للمستودع الخاص ولا تفعيل integration أو migration.

### 154.1 المتبقي حتى النشر

لا يزال النشر غير جاهز. ننتظر أولاً تشغيل API28 بعد إصلاح TCG ونحتاج نتيجة فعلية. يبقى أيضاً علاج hard-link في المصدر الأصلي، نقل native candidate إلى API إنتاجية متعددة ABI، strict JSON/UTF-8 في المصدر الخاص، قفل OS مع fencing وإعادة فحص generation/live state وتأكيد المستخدم، ربط bridge/PluginCall، اختبارات الانقطاع والتزامن والاستعادة، ثم build/sign واختبار الترقية من 2.0.39 وموافقة نشر صريحة. العمل الحالي ما زال محصوراً في مستودع التحقق العام.

## 155. مراجعة حدود نقل candidate إلى واجهة native إنتاجية

- أثناء انتظار API28، راجعت مصدر `Renameat2DurablePublisherCandidate` وواجهة `NoReplacePublicationProbe` في فرع التحقق.
- تأكد أن candidate ما زال مربوطاً بفئة probe المخصصة للاختبار، التي تحمّل المكتبة `migration_noreplace_parity`، ولا يمثل بعد API إنتاجية مستقلة. لذلك لا يجوز نسخه كما هو إلى التطبيق.
- ظهر أيضاً أن read-back في candidate يستخدم `File.isFile()/length()` ثم `FileInputStream` بعد فحص symlink بالمسار. هذا فحص path-based قابل نظرياً لسباق تبديل المسار بين التحقق والفتح؛ لا يحقق بعد descriptor-relative no-follow read. هذا لا يبطل نتائج الاختبارات الحالية، لكنه يمنع اعتماد candidate كتنفيذ إنتاجي.
- خطوة التصميم التالية بعد حسم API28: واجهة native مستقلة باسم إنتاجي، تربط كل العمليات بنفس directory FD؛ تشمل إنشاء temp، النشر no-replace، قراءة target عبر `openat(O_NOFOLLOW|O_CLOEXEC)` والتحقق من regular-file وsize/length عبر `fstat` قبل/بعد القراءة، ثم إغلاق descriptors مع المحافظة على primary/suppressed errors. ويجب عزل أي hooks للاختبار في Debug وعدم تصديرها إلى Release.
- لم يُجر أي تعديل على التطبيق الخاص أو على candidate بسبب هذه المراجعة؛ هذا بند تصميم/تنفيذ قادم، وليس نتيجة اختبار جديدة.

### 155.1 حالة تشغيل API28

- Run 49383999579: https://github.com/yasser3381/mukhbiri-build/actions/runs/49383999579 — job `151989990789`.
- حتى وقت كتابة هذا القسم، التجميع focused compatibility test نجح، ومرحلة `Run renameat2 compatibility test on Android API 28` ما زالت in_progress. لم تظهر بعد علامة `RENAMEAT2_KERNEL_COMPAT PASS`، فلا يوجد استنتاج بشأن دعم kernel على API28.

### 155.2 المتبقي حتى النشر

ما زال النشر غير جاهز. يجب إكمال API28 run، معالجة `Os.link EACCES` في المصدر الأصلي، بناء native production API descriptor-relative مع تغطية ABI والأجهزة المستهدفة، إغلاق strict JSON/UTF-8، OS lock مع fencing وإعادة فحص generation/live state وتأكيد المستخدم، ربط bridge/PluginCall، واختبارات التنافس والانقطاع والاستعادة، ثم build/sign واختبار الترقية من 2.0.39 وموافقة نشر صريحة. العمل الحالي محصور في مستودع التحقق العام.



## 156. نتيجة API 28 بعد إصلاح TCG — فشل تثبيت APK قبل بدء الاختبار

- تم فحص GitHub Actions Run **49383999579** بعد اكتماله: https://github.com/yasser3381/mukhbiri-build/actions/runs/49383999579 — job `151989990789`، head commit `e16ae7fa5f0efb3bf62098741a6661fc48502fb7`.
- نجحت خطوات checkout وJava وGradle وCapacitor وتثبيت Android API 35/NDK/CMake وإعداد Maven mirror، كما نجح compile للـ focused compatibility test.
- تجاوز المحاكي مشكلة TCG السابقة وبدأت مهمة `:app:connectedDebugAndroidTest`، لكن UTP لم يتمكن من تثبيت APK على emulator-5554. سجل التشغيل: `Failed to install split APK(s)` ثم `ShellCommandUnresponsiveException` أثناء تثبيت الحزمة؛ انتهى التشغيل بـ `BUILD FAILED` و`Finished 0 tests`.
- التصنيف الصحيح: **تعثر بيئي في تثبيت APK على محاكي API28؛ لا توجد نتيجة syscall**. لا نعدّه فشل renameat2 ولا نجاحاً، ولا نستنتج عدم توافق API28. كما لا نكرر هذا التشغيل على SHA نفسه؛ الإصلاح التالي يجب أن يعالج تثبيت APK/استجابة المحاكي أو يخفف تركيب APK/تهيئة UTP، ثم يكون التشغيل الجديد على commit جديد.
- رابط السجل المباشر: https://github.com/yasser3381/mukhbiri-build/actions/runs/49383999579
- لم تُجر اختبارات جديدة على source-parity suite ولم يُعاد أي اختبار ناجح على commit سابق.

### 156.1 المتبقي حتى النشر

لا يوجد إصدار إنتاجي جاهز أو موعد نشر مثبت. ما زالت البنود الحرجة: حسم توافق API28 عبر تشغيل فعلي؛ معالجة `Os.link EACCES` في exact source دون تعطيل الاختبار؛ تحويل candidate إلى native production API descriptor-relative مع read-back آمن عبر `openat/O_NOFOLLOW/fstat` وتغطية ABI؛ strict JSON/UTF-8 في المصدر الخاص؛ OS lock مع fencing وإعادة فحص generation/live state وتأكيد المستخدم؛ ربط bridge/PluginCall واختبارات التزامن والانقطاع والاستعادة؛ ثم build/sign واختبار ترقية من 2.0.39 وموافقة نشر صريحة. جميع الأعمال ما زالت في `yasser3381/mukhbiri-build`، فرع التحقق العام؛ لم يُعدّل المستودع الخاص ولم يُفعّل الترحيل.


## 157. تضييق حزمة اختبار API28 بعد فشل تثبيت APK

- بعد مراجعة workflow وسجل Run `49383999579`، تبين أن الاختبار المستهدف لا يحتاج بناء مكتبات native لكل معماريات Android؛ جهاز الاختبار نفسه `x86_64`. كانت مهمة CMake تبني arm64-v8a وarmeabi-v7a وx86 وx86_64، ثم حاول UTP تثبيت APK متعدد المكتبات على محاكي يعمل بمحاكاة CPU برمجية (TCG)، وانتهت خطوة التثبيت بـ `ShellCommandUnresponsiveException`.
- لتقليل حجم وتعقيد APK لهذا الاختبار المحدد فقط، أضفت في `app/build.gradle` دعماً اختيارياً للخاصية `migrationBackupCompatAbi` بحيث تضبط `ndk.abiFilters` فقط عند تمريرها. لم أضع قيد ABI عاماً على باقي harness.
- عدلت workflow API28 ليستخدم `-PmigrationBackupCompatAbi=x86_64` في كل من assembleDebug وconnectedDebugAndroidTest. يظل اختبار syscall نفسه كما هو، ولا يتغير مصدر native أو منطق النشر.
- commit Gradle: `bfbe080b2ce6a19f59c4124f512ebc816dbc91ab`.
- commit workflow: `401b782d34b9665fca034aa48cca9ec3a2b06e67`.
- فُحصت runs المرتبطة بـ commit الأخير عبر GitHub Actions push event ولم يظهر run بعد لحظة الاستعلام. لذلك لا أقول إن البناء بدأ أو نجح؛ ننتظر ظهور تشغيل جديد على commit `401b782...`.
- صفحة التشغيل المباشرة: https://github.com/yasser3381/mukhbiri-build/actions/workflows/android-migration-backup-renameat2-compat.yml

### 157.1 حدود التغيير والمتبقي

هذا تعديل خاص ببيئة اختبار API28 لتقليل APK إلى ABI المحاكي فقط؛ لا يثبت توافق syscall ولا يغير المنتج. عند ظهور run، يجب التأكد من نجاح assemble والتثبيت وظهور `RENAMEAT2_KERNEL_COMPAT PASS publish=PASS collision=EEXIST original_preserved=PASS`. إذا استمر فشل التثبيت، نحتاج تشخيص emulator/UTP مستقلاً بدلاً من تغيير native code بناءً على خطأ بيئي. بقية بوابات النشر المذكورة في القسم 156 ما زالت مفتوحة، ولا تعديل للمستودع الخاص أو تفعيل الترحيل.


## 158. API28 Run 4 — ABI narrowing لم يعالج تثبيت APK؛ تجاوز UTP في المحاولة التالية

- Run 4: https://github.com/yasser3381/mukhbiri-build/actions/runs/49388382310 — job `152005551112`، head commit `401b782d34b9665fca034aa48cca9ec3a2b06e67`، انتهى `failure`.
- نجحت كل خطوات الإعداد وassemble، وتم بناء native library لـ `x86_64` فقط كما قصدنا. المحاكي API28 أقلع، لكن `connectedDebugAndroidTest` انتهى مرة أخرى قبل بدء أي اختبار: `Failed to install split APK(s)` مع `ShellCommandUnresponsiveException`، ثم `Finished 0 tests`.
- النتيجة: ABI narrowing لم يكن علاجاً كافياً. لا يوجد دليل عن syscall من هذا التشغيل، ولا نعيده على SHA نفسه.
- لتجاوز نقطة التعطل في UTP installer، تم تعديل workflow المستقل فقط ليبني APK التطبيق وAPK instrumentation صراحةً (`:app:assembleDebug` و`:app:assembleDebugAndroidTest`)، ثم يثبتهما عبر `adb install -r` ويشغّل الفئة المحددة عبر `adb shell am instrument -w`. لا تغيير في test body أو native implementation.
- workflow commit الجديد: `c07cd52d565e2c8ecda519b3799ae530daaa8c1e`.
- تم الاستعلام عن Actions runs المرتبطة بهذا commit على push event مباشرة بعد التعديل ولم يظهر run بعد. لا أدعي أن التشغيل بدأ. صفحة workflow: https://github.com/yasser3381/mukhbiri-build/actions/workflows/android-migration-backup-renameat2-compat.yml

### 158.1 ضوابط التحقق

عند ظهور run جديد، نتحقق من نجاح تثبيت APK التطبيق وAPK الاختبار، ثم من نتيجة `am instrument` وعلامة `RENAMEAT2_KERNEL_COMPAT PASS publish=PASS collision=EEXIST original_preserved=PASS`. إذا فشل `adb install` نفسه، نلتقط `adb logcat` و`pm install` status لتصنيف المشكلة؛ لا نفسرها كفشل syscall. إذا بدأ الاختبار وظهر errno، نسجل دعم kernel وفق النتيجة الفعلية.

### 158.2 المتبقي حتى النشر

تظل جميع بوابات النشر مفتوحة: نتيجة API28 فعلية، حل exact-source `Os.link EACCES`، native production API descriptor-relative مع read-back عبر `openat/O_NOFOLLOW/fstat` وتغطية ABI، strict JSON/UTF-8 في المصدر الخاص، OS lock/fencing وlive-generation revalidation وتأكيد المستخدم، ربط bridge/PluginCall واختبارات الانقطاع والتزامن والاستعادة، ثم build/sign واختبار ترقية من 2.0.39 وموافقة نشر صريحة. لا تغيير للمستودع الخاص أو تفعيل الترحيل.


## 159. API28 Run 5 — المحاكي أقلع لكن shell أوقف التنفيذ؛ إصلاح قابلية shell

- فُحص Run 5: https://github.com/yasser3381/mukhbiri-build/actions/runs/49391391657 — job `152016280751`، head commit `c07cd52d565e2c8ecda519b3799ae530daaa8c1e`، والنتيجة `failure`.
- نجحت خطوات الإعداد، تثبيت Android toolchain، إعداد Maven mirror، وتجميع focused compatibility test. كما أقلع محاكي Android API28 بنجاح.
- فشل تنفيذ script قبل أوامر `adb install` وقبل instrumentation بسبب تشغيل `set -euo pipefail` تحت `/usr/bin/sh`: الرسالة الحرفية `set: Illegal option -o pipefail`. لذلك لم يتم تثبيت APK ولم يبدأ الاختبار، ولا توجد نتيجة عن دعم `renameat2` على API28.
- أصلحت workflow وحده بحذف خيار `pipefail` من script الخاص بالمحاكي والاكتفاء بـ `set -eu`؛ لا تغيير للاختبار أو native code. commit الإصلاح: `1ed4ff545c7f9586fd7c8ebadf2ab6972ebe2145`.
- بعد الإصلاح، تم الاستعلام عن runs المرتبطة بالـ commit على push event ولم يظهر run جديد في نتيجة الاستعلام؛ لذلك لا أقول إن التشغيل بدأ. نحتاج متابعة ظهور run على SHA الجديد قبل أي حكم. صفحة workflow: https://github.com/yasser3381/mukhbiri-build/actions/workflows/android-migration-backup-renameat2-compat.yml

### 159.1 المتبقي حتى النشر

لا يوجد إصدار جاهز للنشر ولا موعد مثبت. ما زال يلزم الحصول على نتيجة API28 فعلية، حل فشل `Os.link EACCES` في exact-source test دون تعطيله، إكمال native production API descriptor-relative وقراءة read-back عبر `openat/O_NOFOLLOW/fstat`، نقل/إثبات strict JSON وUTF-8 في المصدر الخاص، تنفيذ OS lock مع fencing وإعادة فحص live generation وتأكيد المستخدم، ربط bridge/PluginCall واختبارات التزامن والانقطاع والاستعادة، ثم build/sign واختبار الترقية من 2.0.39 وموافقة نشر صريحة. هذا التعديل في مستودع التحقق العام فقط؛ لم يُعدّل المستودع الخاص ولم يُفعّل الترحيل.


## 160. API28 Run 6 — shell portability fixed; working-directory was not persistent

- فُحص Run 49395472329: https://github.com/yasser3381/mukhbiri-build/actions/runs/49395472329 — job 152030754825، head commit 1ed4ff545c7f9586fd7c8ebadf2ab6972ebe2145، والنتيجة failure.
- نجح إعداد Java/Gradle/Android toolchain، mirror، وتجميع اختبار التوافق. المحاكي API28 أقلع فعلياً (sys.boot_completed=1).
- بعد إزالة pipefail، ظهر عائق workflow آخر: emulator-runner ينفذ أسطر script كلٌ في shell مستقل؛ لذلك سطر cd لم يؤثر في سطر Gradle التالي. حاول Gradle البناء من جذر المستودع، وسجل: Directory ... does not contain a Gradle build. لم يصل التنفيذ إلى adb install أو instrumentation، وبالتالي لا توجد نتيجة syscall.
- الإصلاح الجديد workflow-only: جمع cd وGradle وعمليتي adb install ثم adb shell am instrument في أمر shell واحد متصل بـ && حتى يستمر working directory وتفشل السلسلة عند أي خطوة.
- commit: 5b2f450ae9497435cb66261359b9f75954772250. بعد فحص قائمة Actions، لم يظهر تشغيل على هذا SHA حتى آخر استعلام؛ لا أعتبره بدأ بعد.
- رابط workflow: https://github.com/yasser3381/mukhbiri-build/actions/workflows/android-migration-backup-renameat2-compat.yml

### 160.1 المتبقي حتى النشر

نتيجة API28 الفعلية ما زالت غير متاحة. وتبقى بوابات الإصدار الأخرى دون تغيير: exact-source Os.link EACCES، native production API آمن descriptor-relative، strict JSON/UTF-8 في المصدر الخاص، OS lock/fencing/live-state revalidation وتأكيد المستخدم، ربط bridge/PluginCall واختبارات التزامن والانقطاع والاستعادة، build/sign واختبار الترقية من 2.0.39 وموافقة نشر صريحة. لا تغيير للمستودع الخاص ولا تفعيل للترحيل.


## 161. API28 Run 7 — direct ADB install and instrumentation succeeded; renameat2 compatibility PASS

- Run 7: https://github.com/yasser3381/mukhbiri-build/actions/runs/49398200742 — job `152040456797`, head SHA `5b2f450ae9497435cb66261359b9f75954772250`, workflow conclusion `success`.
- أصلح commit السابق `5b2f450ae9497435cb66261359b9f75954772250` تجميع `cd` وGradle وعمليتي التثبيت وinstrumentation في shell واحد. هذا التشغيل أثبت أن المسار وصل إلى نهاية الاختبار، لا مجرد نجاح إعداد المحاكي.
- نجح بناء APK التطبيق وAPK الاختبار: `BUILD SUCCESSFUL`. نجح `adb install -r` لكليهما (مرتان `Success`). ثم نفّذ Android instrumentation الفئة `Renameat2KernelCompatibilityTest` على محاكي Android API28 / x86_64 وأرجع `OK (1 test)`.
- الاختبار يؤكد نشر الملف الأول عبر `renameat2(RENAME_NOREPLACE)`، ورفض المحاولة الثانية على الاسم نفسه بـ `EEXIST`، مع بقاء محتوى الهدف الأصلي دون استبدال. النطاق المثبت هو Android 9/API28 على محاكي x86_64 فقط؛ لا نعمم على كل الأجهزة أو ABI.
- لا تغيير في test body أو native syscall implementation في هذا التشغيل؛ كان التغيير workflow-only لتجاوز UTP، وضبط shell، وتثبيت APK مباشرةً عبر ADB.

### 161.1 الدلالة والحدود

أُغلقت بوابة اختبار توافق API28 المحددة لهذه البيئة. هذا لا يحل فشل exact-source plugin عند `Os.link` بـ `EACCES`، ولا يثبت أن كل إصدارات Android/الأجهزة تدعم renameat2. كما أن candidate ما زال يحتاج API إنتاجياً مستقلاً وربط JNI/ABI إنتاجي وقراءة read-back descriptor-relative باستخدام `openat(O_NOFOLLOW)` و`fstat` بدلاً من مسار File path المعرض لـ TOCTOU.

### 161.2 المتبقي حتى النشر

لا يوجد إصدار جاهز للنشر ولا موعد مثبت. المتبقي: حسم exact-source `Os.link EACCES` دون تعطيل الاختبار، إنهاء native production API descriptor-relative مع read-back آمن وتغطية ABI، إثبات strict JSON وUTF-8 في المصدر الخاص، OS lock مع fencing وإعادة قراءة live generation وتأكيد المستخدم، ربط bridge/PluginCall، واختبارات التزامن والانقطاع والاستعادة، ثم build/sign واختبار الترقية من 2.0.39 وموافقة نشر صريحة. لا تعديل للمستودع الخاص، لا تفعيل للترحيل، ولا دمج أو نشر.


## 162. Run 49403936087 — descriptor-relative read-back passes; exact-source hard-link remains the sole failure

- Tested HEAD: `9addffbc0e504b4e146f756d45a05c81e3ba00e7`. Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49403936087 — job `152060907660`, conclusion `failure`.
- Exact private-source snapshot verification passed. Debug and Release compile/package passed: `BUILD SUCCESSFUL`. Debug-only native fault hooks present and Release absence check passed.
- Android API35 instrumentation started and finished 18 tests. There was exactly one failure: `exactSourcePluginPublishesExclusivelyAndNeverReplaces`, with `android.system.ErrnoException: link failed: EACCES (Permission denied)`. This is the already-known hard-link limitation of the exact source plugin in this emulator sandbox, not a regression in descriptor read-back.
- New descriptor-relative read-back test passed with log `RENAME_NOREPLACE_READBACK descriptor_relative=PASS bounded=PASS nofollow_symlink=PASS`. It verifies reading via `openat(dirfd, name, O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK)`, regular-file validation using `fstat`, bounded length, full read, extra-byte check, and metadata stability across the read. Candidate's normal read-back now uses this JNI path rather than a path-based FileInputStream.
- The other candidate protocol tests also passed in this run: full publish/fsync/readback/no-replace, collision EEXIST, concurrent exactly-one-winner, fault injection, cleanup error preservation, published-unconfirmed recovery, verified-close failure semantics, unsupported syscall fail-closed, size bounds.

## 162.1. API28 compatibility workflow on the same HEAD — PASS

- Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49403936208 — job `152060907738`, conclusion `success`, same tested HEAD `9addffbc0e504b4e146f756d45a05c81e3ba00e7`.
- Focused build succeeded. Both app and instrumentation APKs installed successfully through direct ADB. Instrumentation reported `OK (1 test)` for `Renameat2KernelCompatibilityTest`.
- This confirms `renameat2(RENAME_NOREPLACE)` publication and EEXIST non-replacement behavior on the API28 x86_64 emulator only.

## 162.2. Current status and remaining release gates

- The new JNI read-back code is still validation-harness code. It is not integrated into the private app or a production JNI library, and this does not make the migration feature release-ready.
- Exact-source plugin test remains failing at `Os.link` with EACCES; keep the test visible and failing until the source implementation is changed and proven. Do not mask or skip it.
- Next code work: review JNI error handling and API compatibility for the new read-back helper, add explicit tests for mutation/short-read and directory-entry replacement cases where practical, then complete the standalone production native API and ABI build integration. Preserve descriptor ownership and primary/suppressed close errors.
- Separate gates remain: strict JSON/UTF-8 parity in private source, Android OS-level lock plus fencing and live-generation revalidation, explicit user confirmation, bridge/PluginCall integration, crash/concurrency/recovery tests, signed upgrade validation from app 2.0.39, and explicit approval before merge/release.
- No private app repository changes, no migration enablement, no stable/main branch change, no merge, and no release.


## 163. EINTR retry hardening for descriptor-relative read-back — validation pending

- Code commit: `5a1f16ad2a3c2d568df3b017a3401a21dc1d7520` on `validation/daily-report-ledger-2026-12-11`.
- Added bounded retry wrappers for `openat` and `fstat` in the descriptor-relative read-back helper. Both metadata snapshots and the no-follow file open now retry only when interrupted with `EINTR`; the existing read loop already retries interrupted reads. `close` is intentionally not blindly retried because descriptor state after interrupted close is platform-sensitive.
- New validation runs were observed on this exact commit:
  - Exact-source parity + API35 instrumentation: https://github.com/yasser3381/mukhbiri-build/actions/runs/49408941063
  - API28 renameat2 compatibility: https://github.com/yasser3381/mukhbiri-build/actions/runs/49408941057
- At memo update time both runs were in progress. No pass/fail claim is made for commit `5a1f16a` until Actions completes. Do not repeat tests on this commit once completed.
- The previously established result remains: API28 compatibility passed on the preceding commit; API35 candidate tests passed including descriptor-relative bounded/no-follow read-back, while the exact-source `Os.link` test remained the only failure with EACCES.


## 164. Run results for EINTR read-back hardening commit 5a1f16a — API28 PASS; API35 candidate PASS with exact-source EACCES

- Tested commit: `5a1f16ad2a3c2d568df3b017a3401a21dc1d7520`.
- API28 compatibility run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49408941057 — job `152078622346`, conclusion `success`. Debug app and instrumentation APKs built successfully; direct ADB installation succeeded for both; instrumentation reported `OK (1 test)`. The API28 x86_64 emulator confirmed `renameat2(RENAME_NOREPLACE)` publication, collision rejection, and preservation of the original target.
- Exact-source parity/API35 run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49408941063 — job `152078623011`, conclusion `failure`. Exact private source snapshot verification passed; Debug and Release compilation/package passed; Release test-hook isolation passed. Android API35 instrumentation ran 18 tests and exactly one failed: `exactSourcePluginPublishesExclusivelyAndNeverReplaces`, due to `android.system.ErrnoException: link failed: EACCES (Permission denied)` from the exact-source `Os.link` call.
- The remaining 17 tests passed, including candidate descriptor-relative read-back and the new EINTR-safe `openat_retry`/`fstat_retry` implementation. Log markers include `RENAME_NOREPLACE_READBACK descriptor_relative=PASS bounded=PASS nofollow_symlink=PASS`, candidate complete protocol PASS, race exactly-one-winner PASS, unsupported syscall fail-closed PASS, and explicit published-unconfirmed / verified-close failure semantics PASS.
- Diagnosis: this is not an emulator boot, dependency, compile, or candidate read-back failure. It reproduces the known exact-source hard-link denial. Do not weaken, skip, or relabel the exact-source test as passed. The candidate demonstrates a possible no-hard-link publication path, but it remains harness-only and is not production-integrated.
- Next work: inspect exact-source publisher and candidate side-by-side, then define a source-level migration from hard-link publication to descriptor-relative `renameat2(RENAME_NOREPLACE)` with explicit API/ABI compatibility and error semantics. Keep that change isolated until reviewed; no private production repository change is authorized by these results.
- No private app repository changes, no migration enablement, no stable/main branch changes, no merge, and no release.

### 164.1. Remaining release gates

No release-ready build or defensible publication date exists yet. Remaining gates include source-level replacement of the failing hard-link path; standalone production JNI/API and ABI integration; strict JSON and UTF-8 parity in the private source; OS-level lock, fencing and live-generation revalidation; explicit user confirmation; bridge/PluginCall integration; crash, concurrency and recovery tests; signed upgrade validation from app version 2.0.39; and explicit release approval.


## 165. Method-level source/candidate review — do not transplant a one-line Os.link replacement

- Reviewed the exact-source snapshot at plugin SHA `bec2ff14de2f1e9b45d3ba1e60b174f94743c683`, candidate Java publisher blob `5825d0691c377607b1eba4d8e954821ebcfefd23`, native probe blob `d5a91fee7434029a064a266e80219256a7c80859`, and CMake/Gradle wiring on the validation branch.
- Exact-source publisher sequence is: path-based temp `Os.open(O_CREAT|O_EXCL)`; full write; file fsync; close; path-based `Os.link(temp,target)`; directory fsync; path-based read-back; unlink temp; second directory fsync. The current observed EACCES occurs at the hard-link publication step.
- Candidate sequence is materially different, not a safe one-line substitution: open a directory FD with `O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC`; create temp relative to that FD with `openat(O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC)`; write/fsync/close; publish relative to the same FD with `renameat2(RENAME_NOREPLACE)`; fsync the directory FD; read target using `openat(O_NOFOLLOW)` + `fstat` bounded stable read; explicitly classify published-but-unconfirmed and published-and-verified-close-failure states.
- The candidate remains validation-only. Its Java API is `NoReplacePublicationProbe`, which loads `migration_noreplace_parity`; the CMake target is also named `migration_noreplace_parity`. This is not a production API/library name or production integration. The probe class must not be carried into release as-is.
- The parity harness Gradle file currently declares minSdk 24 and an optional ABI filter used by the API28 emulator workflow. The native C file intentionally fails compilation if `__NR_renameat2` is unavailable. API28 x86_64 success therefore proves only that emulator/ABI combination, not all supported Android ABIs or devices. Before production adoption, define and test explicit ABI/syscall availability and fail-closed behavior; do not add an unsafe ordinary-rename fallback.
- Review findings to carry into production design:
  1. Preserve descriptor-relative operations end-to-end; do not mix a checked directory path with later path-based create, publish, cleanup, or read-back.
  2. Preserve exact no-replace semantics; map EEXIST to collision without touching the existing target.
  3. Preserve the two post-publication outcomes: if directory fsync/read-back fails after rename, target is already present and must be reconciled, never blindly republished; if close fails after successful fsync/read-back, report published-and-verified with close failure.
  4. Preserve the original write/read/fsync failure as primary and attach cleanup/close failures as suppressed diagnostics.
  5. Add production JNI registration/loading and ABI packaging separately from test-only fault hooks; verify Release contains no test setters or fault state.
  6. Add tests for directory/path replacement boundaries, short/changed reads, close errors, ENOSYS/EINVAL/EOPNOTSUPP, EEXIST races, and each ABI actually shipped.
- No code change was made in this review step. The exact-source test remains intentionally failing at `Os.link EACCES`; the candidate's passing tests do not change the production source result.
- No private app repository changes, migration enablement, stable/main changes, merge, or release.

### 165.1. Immediate next implementation boundary

The next safe unit of work is a separately named production-native publisher design and test harness that reuses the proven descriptor-relative protocol without depending on `NoReplacePublicationProbe` or the test library. Only after ABI compatibility, error-state semantics, and Release hook isolation are proven should a proposed source change be prepared for explicit review. Do not alter the private repository automatically.


## 166. Separate production-shaped JNI/API prototype added on the public validation branch

- Work was continued only in `yasser3381/mukhbiri-build`, branch `validation/daily-report-ledger-2026-12-11`; branch head at this record: `203702b614dceb40ad1913275e83696aa0083159`.
- Added `NativeRenameNoReplace.java` and `NativeRenameNoReplacePublisher.java` under the source-parity harness. These are separate from the test-only `NoReplacePublicationProbe` and `Renameat2DurablePublisherCandidate`.
- Added separately named native source `native_rename_no_replace.c` and CMake target/library `mukhbiri_migration_backup`. The new native source has no fault-injection setters or test-hook state. It implements pinned directory-FD open, exclusive temp create/write/fsync, EINTR retries for open/openat/write/fsync/fstat/read/unlinkat/renameat2, no-replace publication, bounded descriptor-relative no-follow read-back with stable metadata checks, and explicit close handling at the Java publisher layer.
- Added Android instrumentation coverage for: publication success; EEXIST collision without replacement; reconciliation; descriptor-relative bounded read-back; and symlink rejection. Updated the workflow to require the new library and JNI entry point in Debug and Release APKs for `arm64-v8a`, `armeabi-v7a`, `x86`, and `x86_64`, and to assert the new Release library has no test-hook class symbols.
- CI triggered automatically by the sequential file commits:
  - Run 50, commit `0427c232046d083978ac7f56dbfc7958bfd9c6f0`: https://github.com/yasser3381/mukhbiri-build/actions/runs/49413118546 — job `152093481532`, pending at the time of this record.
  - Run 51, commit `203702b614dceb40ad1913275e83696aa0083159`: https://github.com/yasser3381/mukhbiri-build/actions/runs/49413124954 — job `152093504204`, pending at the time of this record.
- These are validation-only prototype changes. No result is claimed until logs are read. The known exact-source `Os.link EACCES` test remains present and must not be skipped or weakened; its expected failure is separate from whether the new production-shaped JNI tests pass.
- Review caveat before considering this production-ready: the native create method returns the primary errno when a later close also fails, so it does not yet expose both native write/fsync and close errors as a structured primary/suppressed pair. This must be corrected or explicitly modeled before adoption. Also, the path passed to `openDirectory` must be an OS-provided trusted app-private anchor; `O_NOFOLLOW` protects the final component, not every ancestor. Do not treat arbitrary caller paths as trusted.
- The new code is not wired into the private app, not enabled in the migration plugin, and not yet validated on physical devices or every ABI at runtime. No private repository, production signing material, stable/main branch, merge, or release was changed.

### 166.1. Current gate

Wait for Runs 50 and 51, inspect their job logs once complete, and fix only failures introduced by this prototype. If its tests pass, next add focused tests for native close-error precedence and syscall-unavailable behavior, then separately validate runtime behavior on supported ABI/device targets. Keep the exact-source hard-link failure visible until the proposed source migration is actually reviewed.

## 167. Run 50/51 outcome and native create/close error contract correction

- Runs 50 and 51 completed with failure: [Run 50](https://github.com/yasser3381/mukhbiri-build/actions/runs/49413118546), [Run 51](https://github.com/yasser3381/mukhbiri-build/actions/runs/49413124954).
- Both built Debug and Release successfully, compiled the new JNI library for all four configured Android ABIs, and ran 20 instrumentation tests. 19/20 passed in each run. The single failure remains the exact-source test `exactSourcePluginPublishesExclusivelyAndNeverReplaces`, failing at the original plugin's `Os.link` with `EACCES`. This is the known original-source incompatibility and is not a failure of the new `renameat2` publisher.
- Device log markers in both runs confirmed the new production-shaped publisher passed publication, EEXIST collision, original-target preservation and reconciliation; descriptor-relative bounded no-follow read-back also passed. Existing candidate protocol, race, unsupported-syscall fail-closed and fault-state tests passed.
- Method review confirmed the new JNI create method had an error-reporting weakness: a close failure after a write/fsync error was lost, and the Java layer could not distinguish open failure from a failure after temp-file creation. Corrected on the validation branch in commit `a8b4b13808543f3df2d4944d19a6f8ec15e6f243`.
- The JNI create method now returns a three-field status tuple `{primary_errno, close_errno, created_flag}`. Java translates it so a primary write/fsync error remains primary and a close error is attached as suppressed; close-only errors remain visible; open failures explicitly report that no temp file was created. Added instrumentation coverage for these translation semantics.
- New validation runs for commit `a8b4b13808543f3df2d4944d19a6f8ec15e6f243`:
  - Private-source parity Run 52: https://github.com/yasser3381/mukhbiri-build/actions/runs/49416851569 — job `152106565364`, in progress at this record.
  - API28 renameat2 compatibility Run 18: https://github.com/yasser3381/mukhbiri-build/actions/runs/49416851577 — job `152106565568`, in progress at this record.
- Do not call this new revision passed until these runs complete and logs confirm the new create/close semantics test. The original-source EACCES remains an explicit unresolved compatibility finding; do not remove or skip its test.
- No private application repository changes, migration enablement, production signing changes, merge, or release occurred.

### 167.1. Next gate

Wait for Runs 52 and 18. If compilation or the new error-contract test fails, fix only that defect. If they pass, add a native-level test seam for close failure only in the validation Debug build, verify Release contains no such seam, and test the publisher on the API28 and API35 emulator targets. Physical-device runtime and production app integration remain later gates.


## 168. Run 52 / API28 Run 18 results and JNI allocation-order correction

- Rechecked both workflows for commit `a8b4b13808543f3df2d4944d19a6f8ec15e6f243`; no tests were repeated.
- Private-source parity Run 52: https://github.com/yasser3381/mukhbiri-build/actions/runs/49416851569 — job `152106565364`, conclusion `failure`. Debug and Release builds passed; the new `mukhbiri_migration_backup` library was packaged for all four configured ABIs; Release test-hook isolation passed. Android API35 instrumentation ran 20 tests, with 19 passing. The sole failure was the unchanged exact-source test `exactSourcePluginPublishesExclusivelyAndNeverReplaces`, failing at `Os.link` with `EACCES`. New production-shaped markers passed: `PRODUCTION_SHAPED_PUBLISHER`, `PRODUCTION_SHAPED_READBACK`, and `PRODUCTION_SHAPED_CREATE_ERRORS`.
- API28 Run 18: https://www.github.com/yasser3381/mukhbiri-build/actions/runs/49416851577 — job `152106565568`, conclusion `success`; focused Android API28 instrumentation reported `OK (1 test)`.
- Follow-up code review identified an additional JNI allocation-order hazard: if `GetByteArrayElements` or allocation of the status tuple failed after the temp file had been created, Java might not receive the `created_flag`, leaving a temp artifact. Fixed on the public validation branch in commit `804b974d479d777a569a0fd3cd123ef996b02f10`:
  1. Allocate the three-int status array before creating any filesystem object.
  2. Acquire the Java byte-array view before `openat`; if that allocation fails, no temp file has been created.
  3. Populate the preallocated status tuple after the file operation, preserving `primary_errno`, `close_errno`, and `created_flag`.
  4. In Java, treat the temp name as potentially created if JNI exits unexpectedly, then attempt descriptor-relative `unlinkat`; an `ENOENT` cleanup result is harmless.
  5. Added `productionShapedCreateReportsPrecreateFailureWithoutLeavingTemp`, using an invalid directory FD to verify `EBADF`, `created_flag=0`, and no temp artifact.
- New runs for commit `804b974d479d777a569a0fd3cd123ef996b02f10` are active; do not claim a result until they finish:
  - Private-source parity Run 53: https://github.com/yasser3381/mukhbiri-build/actions/runs/49420293304 — job `152118611994`.
  - API28 compatibility Run 19: https://github.com/yasser3381/mukhbiri-build/actions/runs/49420293412 — job `152118612795`.
- At this record both jobs had completed checkout and were still in Gradle setup. No outcome is inferred from that state.
- All changes remain in the public validation repository and branch only. The private app repository, production plugin, signing material, migration enablement, stable/main branches, merge, and release remain untouched.

### 168.1. Next verification gate

Wait for Runs 53 and 19. Inspect the full job logs and confirm the new pre-create failure marker, Debug/Release packaging and ABI checks, plus API28 compatibility. If they pass, continue reviewing native read-back close-error preservation and add fault coverage only where it can be isolated from Release. Keep the exact-source `Os.link EACCES` failure visible until the production-source publication method is changed and separately validated.

### 168.2. Current release estimate

The work is still in validation/prototype stage, not release-candidate stage. There is no reliable remaining-days estimate. The blocking items are still: production-source no-replace publisher replacement and integration; strict JSON/UTF-8 parity in the private source; OS-level migration lock, fencing and live-generation revalidation; explicit user confirmation; bridge/PluginCall wiring; crash/concurrency/recovery testing; supported-device and shipped-ABI validation; signed upgrade validation from app `2.0.39`; and explicit approval to merge/release. The feature remains disabled.


## 169. Run53/Run19 compile failure diagnosis and assertion compatibility fix

- Runs 53 and 19 on commit `804b974d479d777a569a0fd3cd123ef996b02f10` both reached Android test compilation, then failed before instrumentation because the newly added test used an unavailable overload `assertNotNull(String, int[])`. This is a test-source compile error, not evidence of a native runtime failure.
  - Run53: https://github.com/yasser3381/mukhbiri-build/actions/runs/49420293304 — job `152118611994`.
  - Run19: https://github.com/yasser3381/mukhbiri-build/actions/runs/49420293412 — job `152118612795`.
- Debug/Release builds and JNI packaging for all four configured ABIs had succeeded in Run53 before the instrumentation test compilation failure. API28 focused build also succeeded in Run19; its test did not launch because the shared Android test source did not compile.
- Corrected only the unsupported assertion in commit `3636169496124720687d9da9be17a41a0403fd60`: replaced `assertNotNull(String, result)` with the already-supported `assertTrue(String, result != null)`. No production/native implementation was changed in this fix.
- New Actions triggered on the corrected commit:
  - Private-source parity Run54: https://github.com/yasser3381/mukhbiri-build/actions/runs/49421624422 — job `152123254227`.
  - API28 compatibility Run20: https://github.com/yasser3381/mukhbiri-build/actions/runs/49421624476 — job `152123254370`.
- At memo update time both jobs were still in Gradle setup. No test result is claimed yet.
- Do not repeat Runs53/19; their failure is diagnosed and the test-source correction is now under validation. No private app repository changes, migration enablement, merge, or release.

### 169.1. Current gate

Wait for Runs54 and20. Confirm Android test compilation succeeds, the pre-create `EBADF` test reports no temp file, production-shaped create-error tests pass, the API28 focused test launches, and Release remains free of test hooks. Then review native read-back close-error handling before adding any new test seam.


## 170. Run54/Run20 results and native read-back close-error review

- Inspected the completed GitHub Actions job results and full logs; no rerun was performed:
  - Run54: https://github.com/yasser3381/mukhbiri-build/actions/runs/49421624422 — failed at the known exact-source Os.link EACCES test. Debug/Release compilation and packaging completed; Android instrumentation ran 22 tests, 21 passed. The production-shaped markers PRODUCTION_SHAPED_READBACK, PRODUCTION_SHAPED_CREATE_PRECREATE, PRODUCTION_SHAPED_CREATE_ERRORS, and PRODUCTION_SHAPED_PUBLISHER passed. Candidate protocol, race, unsupported-syscall fail-closed and cleanup tests also passed.
  - Run20: https://github.com/yasser3381/mukhbiri-build/actions/runs/49421624476 — succeeded on API28; direct ADB installation succeeded and Renameat2KernelCompatibilityTest reported OK (1 test).
- Method review of native_rename_no_replace.c found a remaining error-reporting gap in nativeReadFileAt(): if read/stat/validation already failed and the subsequent file-descriptor close() also fails, the close errno is currently discarded. The primary error is preserved, but the secondary close failure is not attached/surfaced as suppressed information. This is a fault-path observability/descriptor-lifecycle gap to close before promoting this prototype.
- Next work: add a narrow native error-reporting path that preserves both primary read-back errno and close errno without replacing the primary failure; add deterministic instrumentation coverage if a safe Debug-only seam can be isolated, and verify Release contains no fault hooks. Do not repeat the completed API28 compatibility test on unchanged code.
- The exact-source Os.link EACCES remains the sole failing test in the exact-source suite. The production-shaped renameat2 publisher is still validation-only and is not wired into the private application.
- All changes/results above remain confined to public validation branch validation/daily-report-ledger-2026-12-11. The private app repository, production plugin, migration enablement, signing material, stable/main branches, merge, and release remain untouched.
- Release remains blocked by production-source publisher replacement/integration, migration OS lock/fencing/live-generation checks, explicit user confirmation, bridge wiring, strict contract/UTF-8 parity in the private source, crash/concurrency/recovery coverage, shipped-device/ABI validation, signed upgrade validation from app 2.0.39, and explicit merge/release approval. No reliable calendar estimate is available.


## 171. Preserve native read-back close errors and validate

- Implemented a focused correction in the public validation branch only. In native_rename_no_replace.c, nativeReadFileAt() now records close(fd) failure independently instead of discarding it when an earlier read/stat/validation errno already exists.
- Native error construction now delegates to NativeRenameNoReplacePublisher.readFailureFromErrors(primary_errno, close_errno): the primary read-back error remains the main IOException and the close error is attached as a suppressed IOException; if close is the only failure, it becomes the visible primary exception. Buffer wiping/free and JNI string release remain on the error path.
- Added instrumentation coverage for combined primary+close failure, close-only failure, and the no-error case. Expected marker: PRODUCTION_SHAPED_READBACK_ERRORS. This tests the deterministic error mapping; the OS-level close failure itself is not forcibly injected into the production-shaped native library, which remains free of test hooks.
- Code commits on validation/daily-report-ledger-2026-12-11: native change 37a427a3670083df3d6a7c14ba51b9e99845db7d; Java mapping ae0608dc8f972e5be1f08d0bdf129a75672dc7c6; instrumentation test 866626346776cc42a1f406847ab80a2b71e46753.
- GitHub Actions runs were triggered and are still in progress; no success/failure is claimed yet:
  - Latest private-source parity Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49427580584 — job 152143906825, commit ae0608dc8f972e5be1f08d0bdf129a75672dc7c6.
  - Latest API28 compatibility Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49427580615 — job 152143906602, same commit.
  - Earlier intermediate-commit runs also started: private-source parity https://github.com/yasser3381/mukhbiri-build/actions/runs/49427569038 and API28 compatibility https://github.com/yasser3381/mukhbiri-build/actions/runs/49427569096. Prefer the latest pair for final validation; do not rerun successful jobs on unchanged code.
- The known exact-source Os.link EACCES remains unresolved. The new publisher and native library are still validation-only; no changes were made to the private app repository, migration enablement, production plugin, signing material, stable/main branches, merge, or release.
- Next gate: inspect the latest pair's complete logs, confirm C/Java compilation, all-four-ABI packaging, Release hook isolation, Android instrumentation including PRODUCTION_SHAPED_READBACK_ERRORS, and API28 direct-ADB compatibility. If those pass, continue with the unresolved exact-source publication incompatibility and production integration gates.


## 172. نتائج Run بعد معالجة أخطاء إغلاق read-back

- اكتمل فحص السجلين الكاملين للتشغيلين على commit ae0608dc8f972e5be1f08d0bdf129a75672dc7c6، ولم تتم إعادة تشغيل أي منهما:
  - Private-source parity Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49427580584 — فشل الاختبار الإجمالي بسبب اختبار المصدر الخاص exactSourcePluginPublishesExclusivelyAndNeverReplaces فقط، مع Os.link يرجع EACCES (Permission denied). تحقق snapshot للمصدر نجح، وبناء Debug وRelease نجح، وعزل test hooks في Release نجح، وبدأت 22 instrumentation tests وانتهت مع فشل واحد فقط.
  - API28 compatibility Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49427580615 — نجاح. بناء APKين وADB installation اكتمل، والاختبار المركز انتهى بـ OK (1 test)، مؤكداً توافق renameat2 no-replace على Android 9/API28 x86_64 emulator.
- نتائج الاختبارات تؤكد استمرار نجاح production-shaped publisher، bounded descriptor-relative read-back، create error/close handling، published-but-unconfirmed reconciliation، unsupported syscall fail-closed، collision/race، وcandidate protocol. اختبار المصدر القديم الذي يعتمد Os.link هو الفشل الوحيد المسجل في instrumentation (22 tests).
- اختبار معالجة أخطاء read-back primary/close مضمن ضمن مجموعة الـ22 اختباراً؛ الاختبار يثبت mapping للخطأ الأساسي والثانوي في Java، لكنه لا يحقن فشل close من نظام التشغيل داخل المكتبة الأصلية، لأن المكتبة production-shaped لا تحتوي test hooks.
- الاستنتاج: معالجة إظهار خطأ close لم تُدخل regression ظاهراً في البناء أو بقية الاختبارات؛ لكن المجموعة لا تزال غير خضراء بسبب عدم توافق hard-link في بيئة Android emulator هذه. لا نستنتج من ذلك أن كل أجهزة Android تمنع Os.link.
- لا تعاد هذه الاختبارات على نفس commit. الخطوة التالية هي حسم التعامل مع اختبار exact-source Os.link: لا نتجاوز الفشل بإخفائه أو تعطيل الاختبار؛ نراجع ما إذا كان اختبار التوافق يعكس شرط الإنتاج، ونبقي النتيجة الحمراء ظاهرة إلى أن يوجد تفسير موثق ومقبول.
- بالتوازي يستمر فحص قابلية نقل publisher إلى مصدر الإنتاج دون تغيير المستودع الخاص. لم يتغير كود التطبيق الإنتاجي، ولم يتم تفعيل الترحيل أو الدمج أو النشر أو تعديل مفاتيح التوقيع.
- بوابات النشر المتبقية: اعتماد ونقل publisher الآمن إلى المصدر الخاص بعد مراجعة مستقلة؛ OS lock/fencing وإعادة قراءة generation والتحقق النهائي؛ تأكيد المستخدم قبل commit؛ ربط bridge بمسار UI آمن؛ strict JSON/UTF-8 parity في المصدر الخاص؛ اختبارات crash/concurrency/recovery؛ اختبار الأجهزة وABIs المستهدفة؛ التحقق من الترقية الموقعة من 2.0.39؛ وموافقة صريحة على الدمج والإصدار. لا يوجد تقدير زمني موثوق بعد.

## 173. نتائج التشغيلين الإضافيين على commit 8666263

- راجعت أحدث Actions المرتبطة بفرع التحقق بعد تحديث القسم172. أحدث commit برمجي شمل اختبار mapping لأخطاء read-back هو 866626346776cc42a1f406847ab80a2b71e46753؛ وHEAD الحالي للفرع بعد توثيق النتائج هو 92034efce9bee75e542e8b71a0d3b1692d039afb.
- Private-source parity Run57: https://github.com/yasser3381/mukhbiri-build/actions/runs/49427596410 — فشل الاختبار الإجمالي. تحقق exact source snapshot نجح، Debug وRelease build نجحا، Release test-hook isolation نجح، وJNI production-shaped library packaged for all four ABIs. بدأت 23 instrumentation tests وانتهت بفشل واحد: exactSourcePluginPublishesExclusivelyAndNeverReplaces بسبب Os.link EACCES. جميع markers الخاصة بالمرشح الجديد، ومنها PRODUCTION_SHAPED_READBACK_ERRORS primary=preserved close=suppressed close_only=visible، ظهرت ناجحة.
- API28 compatibility Run23: https://github.com/yasser3381/mukhbiri-build/actions/runs/49427596396 — فشل قبل تشغيل الاختبار. التجميع نجح، لكن ADB/emulator تعثر في استدعاء خدمة settings برسالة Failed transaction (2147483646)، ثم انتهى ADB exit code 2. لا توجد نتيجة syscall جديدة ولا دليل على regression في renameat2. لا نكرر هذا التشغيل على commit نفسه؛ لدينا نتيجة API28 ناجحة سابقة على commit ae0608dc8f972e5be1f08d0bdf129a75672dc7c6 (Run22).
- هذا التشغيل الأحدث يؤكد أن اختبار حفظ primary وsuppressed close errors يمر ضمن مجموعة الـ23، وأن مكتبة JNI الجديدة تُعبأ لكل ABIs الأربعة وأن Release خالٍ من test hooks. لكنه لا يجعل suite خضراء بسبب فشل اختبار Os.link في المصدر الأصلي.
- قرار المتابعة: لا نغيّر assertion أو نعطل exact-source test لتجميل النتيجة. نبقي فشل Os.link ظاهراً كحاجز توافق حقيقي في نسخة المصدر التي اختُبرت. API28 لا يعاد حتى يتغير الكود أو سبب فشل البيئة؛ نجاح Run22 يظل آخر دليل API28 صالحاً، مع التنبيه إلى أن Run23 لم يصل إلى الاختبار.
- لم يحدث تعديل في مستودع التطبيق الخاص، ولم يتم تفعيل الترحيل أو الدمج أو الإصدار أو تغيير مفاتيح التوقيع.
- بوابات النشر ما زالت كما هي: استبدال مسار Os.link في مصدر الإنتاج بآلية no-replace التي تمت مراجعتها، نقل JNI/Java إلى التطبيق مع تغطية ABIs الفعلية، قفل OS/fencing وإعادة قراءة generation، تأكيد المستخدم قبل commit، bridge wiring، strict JSON/UTF-8 parity في المصدر الخاص، اختبارات crash/concurrency/recovery، اختبارات أجهزة فعلية، ترقية موقعة من 2.0.39، وموافقة صريحة على الدمج والإصدار. لا يوجد تقدير زمني موثوق بعد.

## 174. تصحيح حالة close بعد نجاح confirmPublished

- أثناء مراجعة NativeRenameNoReplacePublisher.confirmPublished() ظهر خلل محدد: بعد نجاح fsync وإعادة القراءة ومطابقة البايتات، كان فشل closeDirectory() يُرمى كـ IOException عام. هذا لا يميز بين فشل التحقق وفشل الإغلاق بعد تحقق ناجح، بخلاف مسار publish() الذي يملك حالة صريحة PublishedAndVerifiedCloseFailureException.
- عولج الخلل في فرع التحقق العام فقط:
  1. إضافة حالة readBackVerified لمسار confirmPublished().
  2. عند نجاح المقارنة ثم فشل إغلاق directory FD، تُرمى PublishedAndVerifiedCloseFailureException مع target نفسه وسبب errno واضح.
  3. إذا فشل sync/read-back أولاً ثم فشل الإغلاق، يبقى الخطأ الأول هو الأساسي ويضاف خطأ الإغلاق كـ suppressed.
  4. إضافة helper واختبار instrumentation مستقل يؤكد أن حالة النسخة المتحقق منها والهدف وسبب فشل الإغلاق ظاهرة بوضوح.
- commits: Java fix bc0810b575ca15cd863015c28333ef74c24c172f؛ instrumentation test 6ecdc99e811ac0858d10c0f3c79fe1270678f108. أحدث HEAD وقت هذا التوثيق هو commit الاختبار 6ecdc99e811ac0858d10c0f3c79fe1270678f108.
- Actions على commit الاختبار:
  - Private-source parity Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49480924083
  - API28 compatibility Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49480924091
  - كلاهما بدأ، ولم تكن النتيجة النهائية قد ظهرت وقت كتابة هذا القسم. لا يُعد هذا الاختبار ناجحاً حتى تؤكد السجلات تشغيل instrumentation وظهور marker PRODUCTION_SHAPED_CONFIRM_CLOSE.
- توجد أيضاً تشغيلات وسيطة على commit Java السابق bc0810b بسبب ترتيب تحديث الملفين؛ لا يُعاد أي تشغيل مكتمل على نفس commit. يُعتمد تشغيل commit الاختبار النهائي 6ecdc99 لتقييم التغيير كاملاً.
- لا يوجد أي تعديل على مستودع التطبيق الخاص أو production plugin، ولا تفعيل للترحيل أو دمج أو إصدار. اختبار المصدر الأصلي Os.link يبقى دون تعطيل، وفشله السابق EACCES يظل حاجز توافق قائماً.
- بوابات النشر لم تتغير: استبدال آلية Os.link في مصدر الإنتاج بآلية no-replace معتمدة؛ دمج JNI/Java فعلياً ضمن التطبيق وABIs المستهدفة؛ OS lock/fencing وإعادة قراءة generation؛ تأكيد المستخدم قبل commit؛ bridge wiring؛ strict JSON/UTF-8 parity؛ crash/concurrency/recovery؛ اختبار الأجهزة الفعلية والترقية الموقعة من 2.0.39؛ وموافقة صريحة على الدمج والإصدار. لا يوجد تقدير زمني موثوق بعد.


## 175. نتائج تشغيل confirmPublished close-state — Run 24 / parity

- فُحصت النتائج الفعلية للـ commit 6ecdc99e811ac0858d10c0f3c79fe1270678f108، دون إعادة تشغيل أي اختبار على commit نفسه.
- Private-source parity Run 49480924083: فشل إجمالي الاختبارات، لكن خطوات التحقق من source snapshots نجحت، وبناء Debug وRelease نجح، وفحص عزل native fault hooks في Release نجح. بدأ Android API35 instrumentation ونفّذ 24 اختباراً؛ 23 نجحت واختبار واحد فقط فشل.
- الاختبار الجديد confirm-close ظهر ناجحاً في سجل الجهاز: PRODUCTION_SHAPED_CONFIRM_CLOSE published_verified=EXPLICIT close_error=VISIBLE PASS. كما ظهرت نجاحات create/readback error preservation، descriptor-relative bounded no-follow readback، publisher collision/reconciliation، concurrency exactly-one-winner، unsupported syscall fail-closed، وfault cleanup.
- الفشل الوحيد المتبقي في suite هو اختبار exactSourcePluginPublishesExclusivelyAndNeverReplaces بسبب ErrnoException: link failed: EACCES من Os.link في المصدر الأصلي. تشخيص التشغيل أكد أن المجلد والملف يملكان UID التطبيق نفسه وبصلاحيات app-private، ومع ذلك أعاد link EACCES. لم يُعطل الاختبار ولم تُخفف شروطه.
- API28 compatibility Run 49480924091: SUCCESS. بنيت APKs وثُبتا مباشرة عبر ADB، ثم انتهى Renameat2KernelCompatibilityTest بـ OK (1 test). هذا يؤكد renameat2(RENAME_NOREPLACE) على Android 9/API28 x86_64 emulator فقط؛ لا يثبت جميع الأجهزة أو ABIs.
- الروابط المباشرة:
  - https://github.com/yasser3381/mukhbiri-build/actions/runs/49480924083
  - https://github.com/yasser3381/mukhbiri-build/actions/runs/49480924091
- الخلاصة: إصلاح حالة إغلاق confirmation ناجح في الاختبار المضاف، وAPI28 compatibility ناجح؛ لكن مجموعة parity الكاملة ما زالت حمراء بسبب عيب Os.link في plugin الأصلي. لا يجوز وصف البناء/التحقق الكلي بأنه ناجح.
- لا تغييرات على المستودع الخاص أو الإنتاج، ولا تفعيل للترحيل أو دمج أو إصدار. الخطوة الهندسية التالية ليست إعادة الاختبار نفسه؛ بل إعداد patch إنتاجي مضبوط لاستبدال hard-link publication بـ descriptor-relative renameat2(RENAME_NOREPLACE) مع توصيل JNI production library فعلياً، ثم مراجعة ABI/device support وإغلاق lock/fencing/confirmation/bridge gates قبل أي تشغيل ترحيل.


## 176. الحفاظ على حالة النشر عند أخطاء JVM القاتلة

- المراجعة الإضافية كشفت أن مساري publish() وconfirmPublished() كانا يلتقطان Exception فقط. أخطاء JVM التي ترث Error (ومنها OutOfMemoryError) قد تتجاوز مسار cleanup/تسجيل حالة النشر، كما قد يسمح خطأ close في finally بحجب الخطأ القاتل الأصلي.
- في فرع التحقق العام فقط، تم تعديل الناشر بحيث:
  1. يلتقط Throwable للحفاظ على bookkeeping والتنظيف، ثم يعيد رمي Exception أو Error الأصلي بنوعه دون تحويل Error إلى نجاح.
  2. إذا وقع Error بعد نجاح renameat2، يبقى Error هو الخطأ الأساسي ويُرفق به marker من نوع PublishedButUnconfirmedException يحدد target، دون إنشاء حلقة cause.
  3. أخطاء cleanup تُضاف كـ suppressed ولا تحجب السبب الأصلي.
  4. confirmPublished() يحافظ على Error الأصلي أيضاً، مع إبقاء close error suppressed عند وجود خطأ سابق.
- Java implementation commit: 00ea9ea4ed9b6126d42d853035739f4a772595aa.
- Instrumentation test commit: 94e0a4bbcfb28972b529b4954fe80dd53595af53. يختبر helper الخاص بحالة fatal Error: بقاء AssertionError هو الأساسي، وإرفاق marker يحمل target دون cause دائري. هذا اختبار لحالة إدارة الاستثناءات، وليس محاكاة OOM حقيقي أو إثبات cleanup تحت نفاد الذاكرة.
- Actions للـ HEAD النهائي 94e0a4bb:
  - Source parity: https://github.com/yasser3381/mukhbiri-build/actions/runs/49487462201
  - API28 compatibility: https://github.com/yasser3381/mukhbiri-build/actions/runs/49487462267
  - التشغيلان كانا قيد التنفيذ وقت كتابة هذا القسم؛ لا تُعلن النتيجة حتى اكتمال instrumentation وفحص السجلات.
- توجد تشغيلات إضافية على commit Java السابق 00ea9ea؛ لا تُكرر اختبارات ناجحة على أي commit، ويُعتمد HEAD 94e0a4bb لتقييم التغيير مع الاختبار الجديد.
- لم يُعدّل المستودع الخاص أو كود الإنتاج، ولم يُفعّل الترحيل أو الدمج أو الإصدار. اختبار Os.link الأصلي لا يزال مطلوباً ولا يُعطّل.


## 176.1 تصحيح خطأ الترجمة بعد توسيع نوع الخطأ الأساسي

- تشغيل HEAD السابق `94e0a4bbcfb28972b529b4954fe80dd53595af53` كشف فشل ترجمة Java، وليس فشل اختبار: الحقل `primaryError` كان معلناً كـ `Exception` بينما مسار الالتقاط الجديد يخزن `Throwable`. لذلك توقف Debug compilation قبل instrumentation؛ وتشغيل API28 توقف في خطوة compile أيضاً. لم تُنفذ اختبارات Android في هذين التشغيلين.
- سجل المصدر parity: https://github.com/yasser3381/mukhbiri-build/actions/runs/49487462201
- سجل API28: https://github.com/yasser3381/mukhbiri-build/actions/runs/49487462267
- صُحح الإعلانان إلى `Throwable primaryError` في commit `27b52cfc2160ccf39fcd7dcd3cc12fd64a0c44a0`، بعد التأكد من وجود إعلانين فقط ومن خلو الملف من الإعلان القديم.
- التشغيلان الجديدان على HEAD المصحح:
  - Source parity: https://github.com/yasser3381/mukhbiri-build/actions/runs/49487900298
  - API28 compatibility: https://github.com/yasser3381/mukhbiri-build/actions/runs/49487900250
  - كلاهما كان في مرحلة إعداد Gradle عند تحديث هذا القسم؛ النتيجة غير محسومة حتى الآن.
- لا نعيد تشغيل الاختبارات على commit سابق؛ ننتظر نتيجة التشغيلين على HEAD المصحح، ثم نفحص logs ونتائج instrumentation تحديداً.


## 176.2 إصلاح توافق assertions في اختبار fatal Error وإطلاق التشغيلين

- اكتملت مراجعة التشغيلين على commit `27b52cfc2160ccf39fcd7dcd3cc12fd64a0c44a0`:
  - Source parity Run 49487900298: فشل عند `:app:compileDebugAndroidTestJavaWithJavac` لأن JUnit المستخدم لا يوفر التوقيعين `assertSame(String, ...)` و`assertNull(String, ...)` في الاختبار. تجميع plugin Debug/Release وفحص عزل hooks كان ناجحاً، لكن لم يبدأ instrumentation.
  - API28 Run 49487900250: وصل emulator إلى التشغيل، وبناء APKين نجح حتى مرحلة تجميع Android test، ثم توقف بسبب توقيعي assertion نفسيهما؛ لم يتم التثبيت أو تشغيل اختبار renameat2.
  - الروابط:
    - https://github.com/yasser3381/mukhbiri-build/actions/runs/49487900298
    - https://github.com/yasser3381/mukhbiri-build/actions/runs/49487900250
- الإصلاح محصور في اختبار `productionShapedFatalErrorRetainsPublishedButUnconfirmedState`: استُبدل `assertSame(...)` بمقارنة هوية مباشرة عبر `assertTrue(fatal == propagated)`، واستُبدل `assertNull(...)` بـ `assertTrue(state.getCause() == null)`. لم يتغير منطق الناشر أو native code.
- commit الإصلاح: `8439506f968f48f706a7ccc49babb87d47961655`.
- أُطلقت تلقائياً تشغيلات جديدة على هذا commit:
  - Source parity: https://github.com/yasser3381/mukhbiri-build/actions/runs/49489534346
  - API28 compatibility: https://github.com/yasser3381/mukhbiri-build/actions/runs/49489534301
  - الحالة عند تسجيل هذه المذكرة: `in_progress`؛ لا توجد نتيجة نجاح/فشل نهائية بعد.
- لا تكرر الاختبارات على commits السابقة. افحص هذين التشغيلين فقط، ثم تحقق من marker `PRODUCTION_SHAPED_FATAL_ERROR` في Android instrumentation ومن نتيجة API28 المركزة.
- ما زال فشل `Os.link` في exact-source plugin بوابة مستقلة غير مغلقة من التشغيلات السابقة؛ لا يُعطّل ولا يُعتبر محلولاً بتصحيح compile الخاص بالاختبار.
- لا تعديل على مستودع التطبيق الخاص أو الإنتاج، ولا تفعيل للترحيل أو الدمج أو الإصدار.


## 176.3 نتائج التشغيلين على commit إصلاح JUnit

- اكتمل التشغيلان على HEAD الكودي `8439506f968f48f706a7ccc49babb87d47961655`.
- Source parity Run 49489534346: فشل إجمالي suite بسبب فشل واحد فقط من 25 اختباراً:
  - exact-source test `exactSourcePluginPublishesExclusivelyAndNeverReplaces` فشل عند `Os.link` برسالة `EACCES (Permission denied)`.
  - source snapshot verification نجح.
  - Debug وRelease compile/package نجحا.
  - فحص native fault hooks في Release نجح، وفحص JNI الإنتاجي في ABIs الأربعة نجح.
  - شغّل Android API35 instrumentation الاختبارات الـ25؛ 24 منها نجحت.
  - marker الاختبار الجديد ظهر صراحة: `PRODUCTION_SHAPED_FATAL_ERROR primary=preserved published_state=visible PASS`.
  - نجحت كذلك production-shaped publisher، descriptor-relative readback، close/error preservation، fault cleanup، unsupported syscall fail-closed، وrace/collision tests.
  - النتيجة: الإصلاح الجديد لاختبار fatal Error ناجح؛ الفشل الوحيد المتبقي في suite هو hard-link behavior للمصدر الأصلي، ولا يُعطل الاختبار.
  - الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49489534346
- API28 compatibility Run 49489534301:
  - compile/build للـ focused compatibility test نجح.
  - المحاكي أقلع، لكن فشل workflow قبل تثبيت/تشغيل الاختبار عند أمر تعطيل animation scale، بسبب `cmd: Failure calling service settings: Failed transaction (2147483646)`.
  - لم يبدأ `Renameat2KernelCompatibilityTest`، لذا لا توجد نتيجة syscall جديدة ولا يصح تسجيله نجاحاً أو فشلاً في كود renameat2.
  - الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49489534301
- commit JUnit fix: `8439506f968f48f706a7ccc49babb87d47961655`. لم تتغير ملفات الناشر أو native code في هذا التصحيح.
- الخطوة التالية: معالجة تعطل أمر إعداد المحاكي في workflow API28 دون تغيير الاختبار نفسه، مع تجنب إعادة تشغيل source parity suite كاملة على commit نفسه؛ لأن الاختبارات الـ24 الناجحة لا ينبغي تكرارها، والفشل الوحيد معروف ومثبت.
- لا تعديل على المستودع الخاص أو تطبيق الإنتاج، ولا تفعيل migration أو الدمج أو الإصدار.


## 176.4 تجاوز تعطل إعداد الرسوم المتحركة في محاكي API28

- سبب توقف API28 Run 49489534301 كان أمر إعداد من action المحاكي لتعطيل animation scales، والذي فشل بخطأ Android Settings service `Failed transaction` قبل تشغيل سكربت الاختبار. لا يدل هذا على فشل renameat2.
- عُدّل workflow فقط، بإضافة `disable-animations: false` إلى إعداد `android-emulator-runner` لتجاوز أوامر تغيير إعدادات الرسوم المتحركة غير الضرورية. لم يتغير مصدر الاختبار أو JNI أو ABI.
- Workflow-only commit: `36ee8c12f77a277631c55273804e7671ab32889f`.
- أُطلق تشغيل API28 جديد: https://github.com/yasser3381/mukhbiri-build/actions/runs/49490838633
- الحالة عند تسجيل المذكرة: `in_progress`؛ النتيجة النهائية غير معروفة. ننتظر تثبيت APK وتشغيل `Renameat2KernelCompatibilityTest` قبل الحكم.
- لا نعيد source parity suite على HEAD نفسه؛ اختبارات 24/25 الناجحة في Run 49489534346 موثقة، وفشل Os.link الأصلي باقٍ كحاجز مستقل.
- لم يُعدّل التطبيق الخاص أو الإنتاج، ولم يُفعّل الترحيل أو الدمج أو الإصدار.


## 176.5 نتيجة API28 النهائية وتثبيت بوابة Os.link

- اكتمل API28 Run 49490838633 على workflow commit `36ee8c12f77a277631c55273804e7671ab32889f` بنتيجة success.
- سجل job `renameat2-api28` يؤكد:
  - تجميع Debug APK وAndroidTest APK نجح.
  - تثبيت APK التطبيق وتثبيت APK الاختبار عبر ADB نجحا.
  - تم تشغيل `dz.mukhbiri.app.Renameat2KernelCompatibilityTest` فعلياً.
  - النتيجة النهائية `OK (1 test)`.
  - الرابط المباشر: https://github.com/yasser3381/mukhbiri-build/actions/runs/49490838633
- الدلالة محدودة بدقة: `renameat2(RENAME_NOREPLACE)` نجح على Android 9 / API 28 بمحاكي x86_64، بما في ذلك النشر الأول، ورفض الاستبدال بـ EEXIST، والحفاظ على بيانات الهدف الأصلي. لا تثبت النتيجة جميع أجهزة Android أو جميع ABIs.
- مصدر parity Run 49489534346 على كود commit `8439506f968f48f706a7ccc49babb87d47961655` فشل إجمالياً بسبب اختبار واحد من 25:
  - `exactSourcePluginPublishesExclusivelyAndNeverReplaces` فشل في `Os.link` مع `EACCES (Permission denied)`.
  - الـ24 اختباراً الأخرى نجحت، بما فيها `PRODUCTION_SHAPED_FATAL_ERROR primary=preserved published_state=visible PASS` واختبارات الناشر الإنتاجي النموذجي وقراءة descriptor-relative وإدارة أخطاء الإغلاق والتصادم والتزامن.
  - Debug/Release build وRelease hook isolation وABI packaging نجحت.
  - الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49489534346
- القرار: لا نعيد الاختبارات الـ24 الناجحة على نفس الكود commit، ولا نوقف اختبار `Os.link` ولا نغيّر نتيجته. فشل `Os.link` مثبت في محاكي API35 تحت UID التطبيق نفسه، ويبقى عائقاً في plugin الأصلي. نجاح API28 هو اختبار مستقل للبديل `renameat2` ولا يعالج وحده هذا الفشل أو يثبت تكامل الإنتاج.
- لا تغييرات على مستودع التطبيق الخاص أو الإنتاج، ولا تفعيل للترحيل أو الدمج أو الإصدار.
- الخطوة التالية: مراجعة وتصميم نقل publisher ذي `renameat2` إلى تكامل الإنتاج الحقيقي مع JNI/ABI والتسجيل والتحميل، ثم إغلاق قفل OS وfencing وإعادة التحقق وموافقة المستخدم قبل commit. لا يجوز استبدال hard-link في المصدر الإنتاجي قبل مراجعة كاملة واختبارات التوافق ذات الصلة.


## 176.6 مراجعة واجهة الناشر الإنتاجي النموذجي قبل النقل

- أُعيدت قراءة الملفات الحالية على فرع التحقق فقط:
  - `NativeRenameNoReplace.java` blob `249f35b4b5c684f5b8aa978a7fe9822ffde83e4a`
  - `NativeRenameNoReplacePublisher.java` blob `5a7bfbc3d201f6e0fe3db0f0774beaa8c6e2bfae`
  - `native_rename_no_replace.c` blob `1e374b198e73c9369c0622902c93e692a168bbe6`
  - `CMakeLists.txt` blob `5f685d65b7a1a4cd273752bcc041b55eb5fd48d4`
  - `app/build.gradle` blob `39126e175a9d21d38e4d398e339e56b7c023a843`
- تأكدت المراجعة من وجود مكتبة منفصلة باسم `mukhbiri_migration_backup` دون test hooks، وعمليات ما بعد فتح الدليل تتم عبر dirfd، وقراءة الهدف تستخدم `openat(O_NOFOLLOW)` مع fstat وحدود الحجم وثبات metadata، والنشر يستخدم `renameat2(RENAME_NOREPLACE)`. هذه خصائص جيدة في prototype ولا تعني أنه مدمج أو مستخدم في التطبيق الخاص.
- نقطة تصميم يجب إغلاقها قبل نقل API: `publish()` و`confirmPublished()` يعيدان `java.io.File target` بعد التحقق عبر directory FD مثبت. هذا المسار النصي ليس هوية inode المثبتة؛ إذا تغيّر اسم الدليل أو استُبدل المسار بعد فتح FD، فقد يشير File لاحقاً إلى كائن آخر. لا أعدّ ذلك ثغرة مستغلة مثبتة في مساحة التطبيق الخاصة، لكنه عقد API غير مناسب لإثبات أن المسار الراجع هو نفس الملف الذي تحققنا منه. التوصية: إعادة نتيجة غير قابلة للالتباس (operationId + حالة publication/verification، أو handle/descriptor محكوم بعمر واضح)، وإبقاء أي إعادة قراءة/استخدام لاحق descriptor-relative، وعدم السماح للمستدعي باعتبار File الراجع إثباتاً للهوية.
- نقطة حدود الثقة: `nativeOpenDirectory` يفتح absolute path باستخدام `O_DIRECTORY|O_NOFOLLOW`. هذا يمنع symlink في المكوّن النهائي فقط، ولا يمنع symlink في المكونات الوسيطة. يلزم في عقد الإنتاج توثيق مصدر المسار كـ app-private filesDir موثوق، أو فتحه نسبةً إلى جذر موثوق ومثبت والتحقق من مكونات المسار؛ لا يُوسّع الاستخدام لقبول مسارات يحددها المستخدم.
- راجعت مسارات close/error في Java وJNI: close لا يعاد على EINTR، أخطاء close الثانوية تُحفظ كـ suppressed عند وجود خطأ أساسي، وحالات published-but-unconfirmed وpublished-and-verified-close-failure لها تمثيل صريح. اختبار fatal Error الحالي يثبت bookkeeping مع AssertionError مُنشأ، ولا يثبت قدرة JVM على ضمان cleanup أثناء OOM فعلي؛ يجب عدم وصفه بأنه اختبار OOM.
- لا تعديل كود في هذا القسم، ولا تشغيل Actions جديد؛ هذه مراجعة static على blobs محددة ولا تستدعي إعادة اختبارات سابقة.
- القرار التالي: معالجة عقد نتيجة النشر وهوية الهدف وحدود فتح الدليل في prototype واختبارهما على فرع التحقق أولاً، ثم إعداد patch نقل مستقل. يظل المصدر الخاص دون تغيير، و`integrationEnabled=false`، ولا migration/merge/release.


## 177 معالجة فتح دليل النسخ ضد الروابط الرمزية الوسيطة

- استؤنف العمل من ملاحظة القسم 176.6، وبعد إعادة قراءة النسخة الفعلية تأكد أن nativeOpenDirectory() كان يستخدم open(absolutePath, O_DIRECTORY|O_NOFOLLOW). هذا يحمي المكوّن النهائي فقط ولا يمنع المرور عبر symlink في مكوّن وسيط.
- تعديل على فرع التحقق العام فقط، دون لمس مستودع التطبيق الخاص:
  - commit native: 45c19144c575a354a3c154dd57c992b4a0d671ad
  - commit test: 794aa4f2778578aa8f41a5ac51ba55e73f4dde72
- استبدلت عملية فتح المسار المطلق بمسح مكوّنات المسار بالتتابع:
  - يبدأ بفتح / كدليل.
  - يفتح كل مكوّن تالٍ عبر openat نسبةً إلى واصف الدليل السابق مع O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC.
  - يرفض . و ..، ويحافظ على errno الأصلي عند فشل فتح المكوّن، ويغلق الواصف السابق قبل الانتقال.
  - بذلك لا يمكن المرور عبر symlink في أي مكوّن من المسار، لا النهائي فقط.
- أضيف اختبار instrumentation productionShapedDirectoryOpenRejectsIntermediateSymbolicLink: ينشئ دليلاً حقيقياً ورابطاً رمزياً إلى المجلد الأب، ويتوقع ELOOP عند محاولة فتح المجلد الفرعي عبر الرابط، ثم يتأكد أن فتح المسار الحقيقي ينجح.
- أُطلقت تلقائياً عمليتا Actions على test commit:
  - API28 kernel compatibility Run 32: https://github.com/yasser3381/mukhbiri-build/actions/runs/49508412739
  - API35 private-source parity Run 65: https://github.com/yasser3381/mukhbiri-build/actions/runs/49508412779
  - الحالة عند تحديث هذه المذكرة: العمليتان in_progress؛ لا توجد نتيجة نجاح أو فشل بعد.
- يجب فحص نتيجة الاختبار الجديد في API35، وكذلك التأكد أن فتح المسار الحقيقي لـ filesDir ينجح على المحاكي. نجاح الاختبار لا يغني عن تمرير جذر app-private موثوق صراحةً في عقد Java؛ ما زالت هذه الخطوة مطلوبة قبل اعتبار حدود الثقة مكتملة.
- لم يُعالج بعد عقد إرجاع File بدلاً من نتيجة نشر ثابتة؛ لا تزال هذه ملاحظة API مفتوحة. لا ندّعي إغلاق القسم 176.6 بالكامل.
- لا تعديل على التطبيق الخاص أو الإنتاج، ولا تغيير لمفتاح Keystore أو صيغة النسخة، ولا تفعيل للترحيل أو الدمج أو الإصدار.


## 178 تصحيح خطأ بناء مسار منع الروابط الرمزية

- اكتمل تشغيل API28 Run 32 وAPI35 Run 65 على commit الاختبار 794aa4f2778578aa8f41a5ac51ba55e73f4dde72، وكلاهما فشل قبل تشغيل instrumentation بسبب خطأ C في الدالة open_directory_nofollow.
- السبب المحدد من سجلات compiler: أُدخلت محارف NUL بصيغة متعددة المحارف '\\\\0' بدلاً من محرف C الصحيح '\\0'. مع -Werror ظهرت أخطاء -Wmultichar و-Wconstant-conversion و-Wtautological-constant-out-of-range-compare. لم يبدأ اختبار API28، ولم يبدأ اختبار API35 بعد فشل بناء مكتبة JNI.
- روابط التشغيل الفاشل (للتوثيق فقط، لا نعيدها):
  - API28 Run 32: https://github.com/yasser3381/mukhbiri-build/actions/runs/49508412739
  - API35 Run 65: https://github.com/yasser3381/mukhbiri-build/actions/runs/49508412779
- صُحح مصدر C بتبديل المحارف متعددة المحارف إلى محرف NUL الصحيح، في commit 10f9559019cbf40928825262c041b9e11ffe3a28. لم يتغير منطق traversal نفسه.
- أطلقت GitHub Actions تلقائياً تشغيلين جديدين على commit التصحيح:
  - API28 Run 33: https://github.com/yasser3381/mukhbiri-build/actions/runs/49509055941
  - API35 Run 66: https://github.com/yasser3381/mukhbiri-build/actions/runs/49509055949
  - الحالة عند كتابة هذا القسم: in_progress؛ ننتظر نتيجة البناء ثم instrumentation.
- لا نعيد الاختبارات السابقة على commits قديمة. لا تغيير في المستودع الخاص أو الإنتاج، ولا تفعيل migration أو الدمج أو الإصدار.


## 179 نتيجة Run33/Run66 والتراجع عن اجتياز المسار من جذر Android

- API28 Run33 على commit 10f9559019cbf40928825262c041b9e11ffe3a28 نجح: البناء والتركيب عبر ADB واختبار renameat2 kernel compatibility انتهت بـ OK (1 test). النطاق API28 x86_64 فقط. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49509055941
- API35 Run66 على commit نفسه: Debug/Release build وRelease hook isolation نجحت؛ 26 اختباراً بدأت، 22 نجحت و4 فشلت. الفشل في اختبارَي NativeRenameNoReplace اللذين تعثرا عند فتح المسار بـ errno=13، واختبار intermediate symlink الذي حصل على EACCES بدلاً من ELOOP، إضافة إلى اختبار exact-source Os.link المعروف الذي فشل بـ EACCES. بقية اختبارات candidate، بما فيها descriptor-relative readback وclose/error semantics وrace وfault paths، اجتازت. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49509055949
- السبب: اجتياز جميع مكونات المسار من `/` يطلب من تطبيق Android الوصول إلى مكونات `/data` التي يمنعها sandbox، لذلك لا يصل إلى مجلد التطبيق. هذا التصميم غير صالح على Android app sandbox.
- تراجعنا في فرع التحقق فقط عن هذا الاجتياز: أعيد nativeOpenDirectory إلى فتح المسار المطلق مباشرة مع O_DIRECTORY|O_NOFOLLOW، وحُذف اختبار intermediate symlink الذي كان يفترض رفض روابط في المكونات السابقة. التغييران في commitين: 9650e2fc160cd38202a9005d89c5f549d0f2f724 (native) و2398e2b48bc4533d05a536823adcab26926fcd2f (test removal).
- هذا يعيد توافق فتح app-private directory، لكنه لا يدعي حماية مكونات المسار الوسيطة من الروابط الرمزية. يجب أن يظل مدخل المسار محصوراً في filesDir موثوق يحدده التطبيق، وألا يكون مساراً يتحكم به المستخدم. لا نعتبر اختبار رفض intermediate symlink بوابة مغلقة.
- لم يظهر حتى الآن تشغيل Actions مرتبط بالـ commits التصحيحية؛ لا أضع رابط تشغيل غير موجود ولا أكرر تشغيلات قديمة. الخطوة التالية هي التحقق من HEAD/workflow triggers ثم تشغيل تحقق على النسخة المصححة إذا لم يبدأ تلقائياً.
- لا تغيير في المستودع الخاص أو الإنتاج، ولا migration أو دمج أو نشر.


## 180 نتائج التشغيل بعد التراجع عن اجتياز المسار

- تحققنا من branch HEAD: 0f656200eca9f510dc91ae425bba0b54f08b5447. تشغيلات Actions كانت قد بدأت تلقائياً على commits الآباء قبل تحديث المذكرة، لذلك لم نكررها.
- API28 Run34 على native commit 9650e2fc160cd38202a9005d89c5f549d0f2f724 نجح: كل خطوات البناء والتثبيت واختبار renameat2 kernel compatibility انتهت بنجاح. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49512660945
- API35 Run67 على commit نفسه: Debug/Release builds وRelease test-hook isolation نجحت؛ 26 اختباراً بدأت. فشل اختبار intermediate symlink القديم بسبب EACCES بدلاً من ELOOP، وفشل اختبار exact-source plugin عند Os.link بـ EACCES. بقية candidate tests اجتازت. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49512661035
- API28 Run35 على test-removal commit 2398e2b48bc4533d05a536823adcab26926fcd2f نجح كذلك: focused API28 test `OK (1 test)`. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49512667431
- API35 Run68 على commit حذف اختبار intermediate symlink: Debug/Release builds وRelease hook isolation نجحت؛ 25 اختباراً بدأت، وفشل اختبار واحد فقط: exact-source plugin `Os.link` EACCES. بذلك أزيل فشل الاختبار غير الصالح، وبقيت بقية 24 اختباراً ناجحة. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49512667370
- الخلاصة: native publisher candidate وعمليات descriptor-relative readback وcollision/race/cleanup/error semantics اجتازت في هذا harness؛ API28 renameat2 اجتاز. لكن workflow source-parity ما زال أحمر حصراً بسبب Os.link في نسخة plugin الأصلية، وهو السلوك الذي يمنع اعتماد مسار النشر الأصلي على بيئة الاختبار. لا نعتبر فشل Os.link دليلاً عاماً على كل أجهزة Android، لكنه يمنع ادعاء نجاح source parity.
- لا توجد حاجة لإعادة أي من هذه التشغيلات. لم يحدث تغيير في المستودع الخاص أو الإنتاج، ولا تفعيل migration أو دمج أو إصدار.


## 181 مراجعة بديل Os.link وإضافة بوابة توافق الحد الأدنى API24

- راجعنا المقطع الأصلي writeExclusiveDurable() في MukhbiriMigrationBackupPlugin.java: ينشئ temp بـ Os.open(O_CREAT|O_EXCL)، يكتب ويعمل fsync ثم يغلق، وينشر عبر Os.link(temp,target)، وبعدها fsync للمجلد وقراءة تحقق ثم إزالة temp. الفشل المرصود في API35 هو EACCES من Os.link رغم أن المجلد والملف مملوكان لنفس UID وبصلاحيات app-private. لا يجوز استبداله بـ rename عادي؛ لأنه قد يستبدل الهدف الموجود.
- البديل المرشح في harness موجود بالفعل في NativeRenameNoReplacePublisher + libmukhbiri_migration_backup: إنشاء temp descriptor-relative، fsync للملف، renameat2(RENAME_NOREPLACE)، fsync للمجلد، read-back عبر openat/O_NOFOLLOW وfstat bounded/stability، ومعالجة حالات published-but-unconfirmed وverified-close. اختبارات هذا المرشح نجحت في API35 عدا اختبار المصدر الأصلي Os.link، كما نجح اختبار kernel API28. هذا ليس بعدُ تكاملاً مثبتاً في plugin الأصلي، ولم يتغير source snapshot الذي يتحقق منه workflow.
- لأن minSdk في harness هو 24، لا تكفي نتيجة API28 لإثبات التوافق على الحد الأدنى. أضفنا workflow مستقل .github/workflows/android-migration-backup-renameat2-api24.yml واختبار Renameat2Api24KernelCompatibilityTest الذي يثبت أنه يعمل حصراً على API24 ويختبر النشر ورفض الاستبدال EEXIST وحفظ bytes الأصلية.
- الاختبار API24 يتخطى نفسه (Assume) على إصدارات API الأعلى حتى لا يفشل تشغيل API35 العام، والـ workflow يثبت ABI x86_64 فقط كما في بوابة API28. لم يظهر حتى الآن أي Actions run مرتبط بآخر commit 9c56948493e97eea15168186a49c9724e4b8d7ef؛ لذلك حالة API24 = لم تُختبر بعد، لا نجاح ولا فشل. لا نكرر تشغيلات سابقة ولا نزعم أن التشغيل بدأ.
- ملفات/commits: workflow مبدئي 1e3f2500841c88d555fc9959cee9fe3ab9af890c ثم إصلاح workflow 93b74bb47df0f420093d94894a4b896dae4fb3b2؛ اختبار API24 90cb041aaee0ea3c34f202cfe95676a337a3cf1e ثم قصره على API24 مع workflow test target e0a287fea9b1d2688b0d759eefb623ebedf6c18b و9c56948493e97eea15168186a49c9724e4b8d7ef.
- لا تعديل في المستودع الخاص أو الإنتاج. integrationEnabled يبقى false، ولا migration أو merge أو release.


## 182 نتيجة بوابة API24 وتأكيد استمرار فشل Os.link في source parity

- تحققنا من تشغيل API24 الفعلي رقم 49517389795 على commit 9c56948493e97eea15168186a49c9724e4b8d7ef. الحالة completed/success، والـ job renameat2-api24 انتهى conclusion=success. الرابط المباشر: https://github.com/yasser3381/mukhbiri-build/actions/runs/49517389795
- هذا التشغيل يؤكد نجاح اختبار Renameat2Api24KernelCompatibilityTest على Android API24 emulator x86_64: البناء والتثبيت والتنفيذ نجحت، واختبار النشر الحصري وEEXIST وحفظ الهدف الأصلي اجتاز. النتيجة تثبت هذا الـ ABI والمحاكي فقط، ولا تثبت كل معماريات وأجهزة Android.
- تشغيل source parity رقم 49517380401 على commit e0a287fea9b1d2688b0d759eefb623ebedf6c18 انتهى failure. Debug/Release build وRelease hook isolation نجحت؛ بدأت 27 instrumentation tests، والفشل الوحيد المبلغ عنه هو exactSourcePluginPublishesExclusivelyAndNeverReplaces بسبب android.system.ErrnoException: link failed: EACCES. marker HARDLINK_DIAG أكد errno=13. بقية 26 اختباراً، بما فيها native renameat2 candidate ومسارات fault/cleanup/error، اجتازت. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49517380401
- القرار: بوابة توافق renameat2 على الحد الأدنى API24 مغلقة ضمن نطاق emulator x86_64. بوابة source parity للأصل لا تزال مفتوحة لأن Os.link يفشل في محاكي API35؛ لا نغير وصفها ولا نعدّ candidate بديلاً مدمجاً في plugin الأصلي. يلزم الآن إعداد adapted-source harness واضح يفصل التغيير الوحيد في primitive النشر، ثم اختبارات التكافؤ قبل أي نقل إلى plugin. لا نستخدم rename عادي كـ fallback.
- لا تغيير في المستودع الخاص أو الإنتاج، ولا تفعيل migration أو merge أو release. integrationEnabled يبقى false.


## 183 تصحيح نتيجة API24 وإصلاح رصد فشل instrumentation

- مراجعة سجل job رقم 49517389795 كشفت أن حالة GitHub Actions الإجمالية success كانت مضللة: أداة `adb shell am instrument -w` أعادت exit code صفراً رغم أن تقرير JUnit احتوى `FAILURES!!!` و`Tests run: 1, Failures: 1`. سبب الفشل: `renameat2(RENAME_NOREPLACE)` أعاد ENOSYS=38 على Android API24 x86_64 emulator. لذلك اختبار API24 فشل فعلياً، ولا يوجد توافق مثبت لهذا المسار على API24.
- القسم 182 سجّل النجاح بناءً على conclusion الإجمالي فقط؛ هذا التصنيف مصحح هنا: نتيجة API24 = FAIL (kernel syscall unavailable)، وليس PASS.
- أصلحنا سير العمل API24 في commit 54fa9e115b9e2bef3bd1a9fab171a72702bc08d0 بحيث يحفظ خرج instrumentation باستخدام tee ثم يشترط ظهور `OK (1 test)`. بذلك لن تتحول نتيجة JUnit الفاشلة إلى Actions success بسبب exit code الخاص بـ adb.
- هذا ليس إصلاحاً لتوافق التطبيق؛ إنه إصلاح موثوقية CI. يجب الآن اعتبار renameat2 غير متاح على بيئة API24 المختبرة. لا يجوز إضافة fallback إلى rename عادي؛ يلزم بحث بروتوكول نشر حصري آخر يدعم API24، أو رفع الحد الأدنى المدعوم بعد مراجعة قرار المنتج والتوافق.
- تشغيل API35 source parity رقم 49517380401 فشل كذلك في اختبار المصدر الأصلي بسبب Os.link EACCES، مع نجاح بقية 26 اختباراً من أصل 27. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49517380401
- لا تغيير في المستودع الخاص أو الإنتاج، ولا تفعيل migration أو merge أو release. integrationEnabled يبقى false.


## 184 فشل renameat2 على API24، وبدء فحص بديل الحزمة ذات المجلد الحصري

- تشغيل API24 بعد إصلاح فحص JUnit رقم 49525692587 انتهى failure كما ينبغي. البناء والتثبيت نجحا، لكن instrumentation فشل صراحة: `renameat2(RENAME_NOREPLACE)` أعاد `ENOSYS=38`. هذا يؤكد أن kernel في محاكي API24 x86_64 لا يوفر syscall؛ لا يجوز اعتبار البديل الحالي متوافقاً مع minSdk24. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49525692587
- لا يمكن حل ذلك بـ `rename()` عادي لأنه قد يستبدل الهدف، كما أن `Os.link` في plugin الأصلي يفشل EACCES على محاكي API35. بدأنا فحص مسار بديل لا يتطلب link أو renameat2: إنشاء مجلد نهائي للعملية بـ `mkdirat(O_EXCL semantics)`، وضع payload داخله، ثم إنشاء completion marker حصري بعد fsync للبيانات والمجلد. يقرأ المستهلكون المجلد فقط عند وجود marker صالح؛ المجلد غير المكتمل يبقى قابلاً للتعرف عليه كحالة recovery ولا يُعامل كنسخة منشورة.
- هذا التصميم يغير شكل التخزين من ملف واحد إلى bundle directory، ولذلك هو اختبار feasibility فقط وليس تغييراً معتمداً لتنسيق النسخ الاحتياطي. يحتاج تصميم recovery/cleanup وقفل يمنع إزالة bundle نشط، والتحقق من marker وربطه بمحتوى payload وoperationId، ومراجعة توافق أي قارئ/مستعيد قائم قبل التفكير في نقله.
- أضفنا JNI `mkdirAt(directoryFd,name,mode)` إلى الناشر المعزول، واختبار `ExclusiveDirectoryApi24CompatibilityTest` على API24: ينشئ bundle حصرياً، يثبت أن محاولة إنشاء الاسم نفسه ترجع EEXIST، ينشئ payload وcompletion marker باستخدام O_EXCL، ثم يعمل fsync للمجلد الداخلي والأب. هذا يختبر primitives فقط ولا يثبت بروتوكول backup كاملاً.
- تغييرات الاستكشاف في commits: Java API 1682a9da3bcc8ab08b08cca28427cbab2bbf8cc2؛ native mkdirat d3ee5e82aa0388143376406ee8523dcc4f8551bb؛ test a46d5b52584f3b31836a0e7d0af5481f0c6b073b؛ workflow b5b64c33bfb217166e186d7bd250926dd27594f3.
- التشغيل على أحدث workflow commit b5b64c33bfb217166e186d7bd250926dd27594f3 بدأ: API24 run 49528625233 (https://github.com/yasser3381/mukhbiri-build/actions/runs/49528625233)؛ API28 run 49528617404 (https://github.com/yasser3381/mukhbiri-build/actions/runs/49528617404)؛ source parity run 49528617461 (https://github.com/yasser3381/mukhbiri-build/actions/runs/49528617461). كلها كانت in_progress عند توثيق هذا القسم؛ لا نعلن نتيجة قبل اكتمالها.
- لا تغيير في المستودع الخاص أو الإنتاج، ولا تعديل لتنسيق backup الإنتاجي، ولا تفعيل migration أو merge أو release. integrationEnabled يبقى false.


## 185 نتائج API24/API28/API35 وتصحيح فحص سجل API24

- اكتمل تشغيل API24 رقم 49528625233 على commit b5b64c33bfb217166e186d7bd250926dd27594f3. البناء والتثبيت المباشر عبر ADB نجحا، والاختبار المستهدف `ExclusiveDirectoryApi24CompatibilityTest` أعاد `OK (1 test)`. بذلك نجحت primitives إنشاء مجلد حصري عبر mkdirat، ورفض الاسم المكرر EEXIST، وإنشاء payload وCOMPLETE marker، وعمليات fsync على محاكي Android API24 x86_64.
- رغم نجاح الاختبار، انتهى Actions بالفشل لأن workflow كتب السجل إلى `exclusive-directory-api24.log` ثم بحث عن `api24-instrumentation.log`. هذا خطأ في مسار ملف السجل بعد تنفيذ الاختبار، وليس فشل instrumentation. أصلحنا المرجع في commit f663ed63b03f3397e678248a05760196b9b828da؛ يلزم تشغيل جديد للتحقق من أن workflow نفسه ينتهي success. الرابط للتشغيل السابق: https://github.com/yasser3381/mukhbiri-build/actions/runs/49528625233
- تشغيل API28 رقم 49528617404 انتهى success؛ اختبار renameat2 no-replace نجح على محاكي API28 x86_64. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49528617404
- تشغيل source parity رقم 49528617461 انتهى failure: source snapshot وDebug/Release وRelease hook isolation نجحت، وبدأت 29 اختبارات instrumentation (منها اختبارات تخطٍ حسب API). الفشل الوحيد هو exactSourcePluginPublishesExclusivelyAndNeverReplaces بسبب `Os.link` الذي يعيد `EACCES=13`. علامات اختبارات الناشر البديل production-shaped والـ readback وإدارة الأخطاء وfatal-error اجتازت. الرابط: https://github.com/yasser3381/mukhbiri-build/actions/runs/49528617461
- الاستنتاج: API24 أثبت فقط إمكانية primitives الخاصة بحزمة المجلد الحصري على x86_64 emulator، ولم يثبت بعد marker-content validation أو recovery أو race/concurrency protocol أو تكافؤ التخزين. API28 يثبت renameat2 على بيئة API28 x86_64 فقط. source parity للأصل ما زال محجوباً بسبب Os.link EACCES.
- لا ننقل bundle directory إلى صيغة النسخ الاحتياطي الإنتاجية؛ يلزم أولاً بروتوكول متكامل يربط marker بـ operationId والحجم وSHA-256، ويعامل الحزم غير المكتملة بأمان، ويغطي التنافس والانقطاع والاستعادة والتنظيف تحت OS lock/fencing. لا نستخدم rename العادي كبديل.
- لم يتغير المستودع الخاص أو الإنتاج، ولا حالة integrationEnabled=false، ولا تم تشغيل migration أو merge أو release. إصلاح workflow في commit f663ed63b03f3397e678248a05760196b9b828da فقط.


## 186 توسيع اختبار بروتوكول bundle على API24 وانتظار CI

- أضفنا في harness العام فقط `ExclusiveDirectoryBundleProtocolCandidate`، وهو عقد marker تجريبي ثابت الحجم يحتوي magic/version وoperationId بطول ثابت وحجم payload وSHA-256. دالة التحقق ترفض marker المبتور أو الزائد، operationId غير المطابق، الحجم المختلف، أو digest لا يطابق payload. هذا عقد تحقق استكشافي، وليس تنسيق إنتاج معتمداً.
- وسعنا `ExclusiveDirectoryApi24CompatibilityTest` ليختبر التسلسل الأقوى: إنشاء المجلد حصرياً؛ كتابة payload وfsync؛ read-back للـ payload قبل marker؛ إنشاء marker حصرياً ثم fsync للمجلد والأب؛ إعادة قراءة marker والتحقق من operationId والحجم وSHA-256؛ رفض operationId مختلف وpayload معدل وdigest معدل وmarker مبتور؛ وإثبات أن مجلداً بلا COMPLETE يبقى incomplete.
- أضفنا اختبار تنافس متزامن على mkdirat لنفس اسم bundle، ويشترط فائزاً واحداً فقط ونتيجة EEXIST واحدة للطرف الآخر، بلا أخطاء أخرى. جميع هذه الاختبارات محصورة في harness العام ولا تغيّر تنسيق backup الفعلي.
- commits: marker contract 8005cfa3ef3259fb0f4ee6a0f712ab15bb75dd7d؛ توسيع API24 test a77bedc258dbeeeff2690af84f7db0e06c4b9165. كما أصلحنا خطأ اسم ملف سجل API24 في workflow في commit f663ed63b03f3397e678248a05760196b9b828da.
- تشغيل التحقق من إصلاح workflow فقط: API24 run 49535647433، https://github.com/yasser3381/mukhbiri-build/actions/runs/49535647433 (كان in_progress عند هذا التوثيق).
- التشغيلات على commit الاختبار الموسع a77bedc258dbeeeff2690af84f7db0e06c4b9165: API24 run 49535837106 https://github.com/yasser3381/mukhbiri-build/actions/runs/49535837106؛ API28 run 49535837046 https://github.com/yasser3381/mukhbiri-build/actions/runs/49535837046؛ source parity run 49535837056 https://github.com/yasser3381/mukhbiri-build/actions/runs/49535837056. كانت جميعها in_progress عند كتابة هذا القسم؛ لا نسجل نجاحاً أو فشلاً قبل قراءة نتائج الاختبارات والسجلات.
- تبقى بوابة source parity للأصل محجوبة بخطأ Os.link EACCES في المحاكي API35. وحتى لو نجح bundle candidate على API24، فذلك لا يثبت recovery protocol كاملاً أو OS lock/fencing أو التكافؤ مع قارئ النسخ الحالي. لا تغيير في المستودع الخاص أو الإنتاج، ولا migration أو merge أو release؛ integrationEnabled يظل false.


## 187 حسم تشغيلات API24/API28 وفشل مطابقة المصدر الأصلي (15 ديسمبر 2026)

### 187.1 نتائج التشغيلات التي كانت معلّقة في القسم 186
- API24 workflow fix: [Run 49535647433](https://github.com/yasser3381/mukhbiri-build/actions/runs/49535647433) — completed / success على commit `f663ed63b03f3397e678248a05760196b9b828da`. سجل الاختبار المستهدف انتهى صراحة بـ `OK (1 test)`. بذلك ثبت أن إصلاح مسار log verification أزال فشل workflow السابق.
- API24 expanded bundle protocol: [Run 49535837106](https://github.com/yasser3381/mukhbiri-build/actions/runs/49535837106) — completed / success على commit `a77bedc258dbeeeff2690af84f7db0e06c4b9165`. سجل الاختبار المستهدف انتهى بـ `OK (1 test)`. الاختبار يغطي marker المرتبط بـ operationId والحجم وSHA-256، رفض marker أو payload المعدّل/المبتور، حالة bundle بلا COMPLETE، وحسم تنافس mkdirat بفائز واحد وEEXIST للطرف الآخر.
- API28 renameat2: [Run 49535837046](https://github.com/yasser3381/mukhbiri-build/actions/runs/49535837046) — completed / success على commit `a77bedc258dbeeeff2690af84f7db0e06c4b9165`. سجل الاختبار انتهى بـ `OK (1 test)`.
- لا حاجة لإعادة هذه الاختبارات على نفس commit؛ نتائجها حُسمت وموثقة.

### 187.2 فشل source parity المتكرر — السبب لم يتغير
- [Run 49535837056](https://github.com/yasser3381/mukhbiri-build/actions/runs/49535837056) — completed / failure على commit `a77bedc258dbeeeff2690af84f7db0e06c4b9165`.
- تحقق workflow من source snapshots، ونجح Debug/Release compilation، ونجح فحص عزل test hooks عن Release APK. فشل job في Android instrumentation فقط.
- سجل الاختبار يحدد فشلاً واحداً: `MigrationBackupSourceParityTest.exactSourcePluginPublishesExclusivelyAndNeverReplaces`، والاستثناء `android.system.ErrnoException: link failed: EACCES (Permission denied)`. سجل التشخيص يؤكد `HARDLINK_DIAG result=FAIL errno=13`.
- هذا هو العائق المعروف نفسه في `Os.link(temp,target)` داخل المصدر الأصلي. لم يتغير primitive في المصدر الذي اختُبر، ولذلك لا نعيد تشغيل exact-source parity كما هو ولا نعتبر اختبارات الناشر البديل إصلاحاً له.
- تحذيرات emulator/ADB ظهرت أثناء الإعداد، لكن workflow استعاد الاتصال وأكمل إلى instrumentation؛ الفشل النهائي المسجل هو EACCES وليس مجرد تحذير ADB.

### 187.3 ما ثبت وما لم يثبت
- ثبتت على محاكي x86_64: primitives وبروتوكول bundle-directory candidate مع COMPLETE marker والتحقق من operationId/length/SHA-256 والتنافس على إنشاء المجلد حصرياً في API24؛ كما ثبت renameat2 no-replace على API28.
- لم يثبت دعم bundle candidate على أجهزة فعلية أو كل ABI/إصدارات Android، ولم يثبت بعد recovery متكامل بعد الانقطاع، أو cleanup آمن تحت OS lock، أو fencing/revalidation، أو تكافؤ القراءة والاستعادة مع صيغة backup الحالية.
- لم يُصلح `Os.link EACCES` في الإضافة الأصلية. ولا يجوز وصف candidate بأنه إصلاح للمصدر الخاص.
- لا fallback إلى `rename()` العادي؛ لأنه قد يستبدل الهدف الموجود. كما لا نعتمد تغيير bundle-directory storage format قبل مراجعة reader/recovery والتوافق الخلفي.

### 187.4 نقطة الاستئناف
1. لا تعِد تشغيل API24/API28 tests أو source parity على commit `a77bedc...` دون تغيير يعالج سبباً محدداً.
2. الخطوة الفنية التالية في harness العام: بناء adapted-source parity محدود يبدّل primitive النشر فقط إلى خيار مدعوم على API24+، مع إبقاء بقية شروط المصدر الأصلي ثابتة، ثم مقارنة no-replace والـ durability والـ cleanup والـ read-back ودلالات الأخطاء. يجب أن يكون الفرق صريحاً ومراجعاً، وألا يُعرض كاختبار للمصدر الأصلي.
3. قبل اعتماد bundle-directory، أكمل recovery state machine تحت OS lock/fencing: التمييز بين incomplete وcomplete، التعامل مع crash قبل/بعد marker، منع حذف bundle نشط، وإعادة التحقق من digest والـ generation قبل commit.
4. حدّث المذكرة بعد كل نتيجة مثبتة، ولا تشغّل full suite إلا بعد اجتياز الاختبار المستهدف.

### 187.5 حدود المستودعات والإصدار
- جميع هذه التغييرات والاختبارات في `yasser3381/mukhbiri-build`، الفرع `validation/daily-report-ledger-2026-12-11` فقط.
- لم يتغير المستودع الخاص `yasser3381/mukhbiri` أو فرع التطوير الخاص أو `main)، ولم يحدث merge أو release.
- `integrationEnabled=false` يبقى كما هو؛ لم يتم ربط migration أو تشغيلها، ولم تُمس بيانات المستخدم أو Keystore/alias الإنتاجي.
- الإصدار المعروف للمستخدم ما زال `2.0.39`، ولا يوجد تحديث جديد منشور. لا يمكن إعطاء موعد نشر موثوق قبل إغلاق source parity، والتكامل المرحلي الآمن، واختبارات recovery/locking، ومراجعة مسار الإصدار.


## 188 نموذج نشر بديل باستخدام O_EXCL على الاسم النهائي — قيد التحقق (15 ديسمبر 2026)

### 188.1 سبب فتح هذا المسار
- بعد ثبوت ENOSYS لـ `renameat2(RENAME_NOREPLACE)` على API24، وEACCES لـ `Os.link` في المصدر الأصلي على API35، اختبرنا خياراً ثالثاً لا يستخدم link أو rename: إنشاء الاسم النهائي مباشرةً عبر native `openat(O_CREAT|O_EXCL|O_NOFOLLOW)` ثم الكتابة وfsync.
- primitive `createAndSyncTracked` موجود مسبقاً في JNI المعزول؛ لذلك لم نضف syscall جديداً ولم نغيّر المكتبة الأصلية.

### 188.2 التغيير المعزول
- أضيف `ExclusiveCreatePublisherCandidate.java` في commit `42f272233c3098c0e07caddd2a3c23fff2467005`.
- الناشر يستخدم directory FD مثبتاً، وينشئ الهدف النهائي حصرياً، ثم fsync للمجلد، ثم read-back descriptor-relative ومقارنة constant-time للبايتات.
- إذا فشل الإنشاء بعد وجود الهدف، يرفع `IncompleteTargetException` ولا يحذف الملف ولا يستبدله. وإذا نجح إنشاء الملف لكن تعذر تأكيد fsync/read-back، يسجل حالة PublishedButUnconfirmed. توجد دالة `confirmExisting` للمصالحة دون إعادة نشر أو حذف.
- أضيفت ثلاثة اختبارات instrumentation: نجاح الكتابة والمصالحة ومنع الاستبدال؛ إبقاء الهدف الجزئي غير مقبول وعدم استبداله؛ والتنافس المتزامن مع فائز واحد فقط.
- تم تعديل الاختبار لإزالة الاعتماد على `java.nio.file.Files` حتى لا يمنع تشغيله على API24.
- أضيف workflow مستقل `.github/workflows/android-migration-backup-exclusive-create-api24.yml` لتشغيل الاختبارات الثلاثة المستهدفة على محاكي API24 x86_64 فقط، دون إعادة تشغيل exact-source parity.

### 188.3 حدود التصميم
- هذا المسار يخلق الاسم النهائي قبل اكتمال كتابة المحتوى؛ لذلك قد يرى القارئ ملفاً جزئياً أثناء الكتابة أو بعد crash. يجب ألا يقبل القارئ الملف إلا بعد تحقق envelope الكامل وAES-GCM authentication وoperationId، كما يجب أن تتوفر recovery procedure تحت OS lock/fencing.
- لا يجوز حذف الهدف الجزئي أو إعادة الكتابة فوقه تلقائياً؛ يلزم reconciliation آمن يميز عملية نشطة من عملية متوقفة، مع generation/fencing. لا يوجد هذا القفل في candidate الحالي.
- لذلك لا يعد هذا مكافئاً ذرياً لتسلسل temp+link، ولا إصلاحاً للمصدر الخاص، ولا تغييراً معتمداً لتنسيق backup.

### 188.4 CI الجاري
- focused API24 candidate run: [Run 49541864028](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541864028) — in_progress على commit workflow `22325bf5d581e887e5eaa95205f396fe0256a35f` وقت التوثيق. يلزم انتظار `OK (3 tests)` و`EXCLUSIVE_CREATE_API24_TESTS=PASS` قبل تسجيل النجاح.
- يوجد تشغيل focused أسبق [Run 49541784822](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541784822) ناتج عن إضافة workflow أول مرة؛ لا نحتاج إعادة أي تشغيل بعد اكتمال أحدث واحد.
- تغييرات ملفات candidate أدت آلياً إلى بدء عدة workflows أقدم بسبب اتساع path filters في ملفات workflow السابقة. هذه تشغيلات تلقائية على commits متتابعة وليست طلباً لإعادة الاختبارات يدوياً. لن ننشئ commits أخرى ضمن مجلد source-parity قبل قراءة نتائج التشغيلات الحالية.
- التشغيلات الآلية الأخرى التي كانت in_progress وقت التوثيق:
  - [Run 49541751714](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541751714) — source parity على commit `12ba249...`.
  - [Run 49541751684](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541751684) — API24 على commit `12ba249...`.
  - [Run 49541751731](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541751731) — API28 على commit `12ba249...`.
  - [Run 49541686461](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541686461)، [Run 49541686505](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541686505)، [Run 49541686575](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541686575) — workflows الثلاثة على commit `6e9bc34...`.
  - [Run 49541680715](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541680715)، [Run 49541680765](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541680765)، [Run 49541680784](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541680784) — workflows الثلاثة على commit `42f2722...`.
- لا نعيد تشغيل هذه النتائج يدوياً. سنقرأ نتائجها الحالية فقط، ونستخدم أحدث تشغيل مستهدف للحكم على candidate.

### 188.5 نقطة الاستئناف والحدود
1. انتظر نتيجة Run 49541864028 وافحص سجل الاختبارات الثلاثة؛ لا تكتفِ بـ conclusion إذا لم يظهر عدد الاختبارات وعلامة النجاح الصريحة.
2. إذا نجح، اعتبره إثبات feasibility على API24 emulator فقط، ثم اختبر نفس candidate على API35 إذا لزم بعد تقييم نتيجة API24، دون إعادة source parity.
3. قبل أي دمج مستقبلي، يلزم OS lock حقيقي + fencing/revalidation، واختبارات crash أثناء الكتابة وبعد fsync، وقراءة آمنة لا تقبل partial target، وآلية recovery لا تحذف ملفاً نشطاً.
4. لم يتغير المستودع الخاص أو production plugin، ولم تتغير صيغة التخزين الإنتاجية، ولا migration أو release. `integrationEnabled=false` باقٍ. الإصدار المعروف ما زال `2.0.39` ولا يوجد تحديث منشور.


## 189 إصلاح خطأ ترجمة candidate وانتظار تشغيلات التحقق الجديدة (15 ديسمبر 2026)

- نتائج التشغيلات السابقة على commits `42f2722...` و`6e9bc34...` و`12ba249...` كشفت خطأ ترجمة واحداً في `ExclusiveCreatePublisherCandidate.java`: استدعاء `NativeRenameNoReplacePublisher.errno(...)` رغم أن الدالة `private`. لم تصل هذه التشغيلات إلى الاختبارات؛ لذلك لا تُصنّف كفشل في بروتوكول النشر.
- أصلحنا السبب في commit `c4b8705b3904d899ea6c94befde3d0032ae650af` بإضافة errno helper محلي داخل candidate بدلاً من تغيير visibility في الناشر السابق. لم نغير JNI أو native syscall أو source plugin.
- التشغيلات على commit الإصلاح:
  - focused exclusive-create API24: [Run 49542111299](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111299) — in_progress وقت كتابة هذا القسم؛ setup جارٍ، ولم تبدأ compilation أو instrumentation بعد.
  - API24 renameat2 compatibility: [Run 49542111348](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111348) — in_progress.
  - API28 renameat2 compatibility: [Run 49542111352](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111352) — in_progress.
  - exact-source parity: [Run 49542111417](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111417) — in_progress.
- يوجد تشغيل focused أسبق على commit `22325bf...` [Run 49541864028](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541864028)، كما انتهى التشغيل الأسبق [Run 49541784822](https://github.com/yasser3381/mukhbiri-build/actions/runs/49541784822) بالفشل المتوقع من خطأ visibility نفسه. لا نعيد تشغيل هذه النسخ؛ نعتمد على run commit الإصلاح للحكم على candidate.
- بعض التشغيلات الآلية على commits المتتابعة انتهت compile failure بسبب السبب نفسه؛ لم تتكرر instrumentation. تم توثيق السبب مرة واحدة هنا حتى لا نخلط compile errors مع EACCES الأصلي.
- لا تُعلن نتيجة candidate قبل ظهور `OK (3 tests)` و`EXCLUSIVE_CREATE_API24_TESTS=PASS` في سجل run المركز. إذا فشل، أصلح فقط أول خطأ حقيقي، ولا تعِد تشغيل الاختبارات الناجحة على نفس commit.
- جميع التغييرات ما زالت في harness العام. لم يتغير المصدر الخاص أو تنسيق backup الإنتاجي أو integrationEnabled=false، ولم تُفعّل migration أو يحدث merge/release. الإصدار المعروف ما زال `2.0.39`.


## 190 إصلاح أسطر الاختبار المشفرة ومتابعة التشغيلات الجديدة (15 ديسمبر 2026)

### 190.1 نتيجة تشغيل commit c4b8705
- التشغيلات الأربعة على [commit c4b8705](https://github.com/yasser3381/mukhbiri-build/commit/c4b8705b3904d899ea6c94befde3d0032ae650af) انتهت بالفشل.
- السبب المباشر في جميعها كان ملف `ExclusiveCreatePublisherCandidateTest.java`: دالة `readBytes` أُدرجت مع محارف backslash+n الحرفية (`\n`) بدلاً من فواصل أسطر Java. compiler أبلغ `illegal character: '\\'` و`';' expected`. لم تنفذ اختبارات candidate.
- تشغيلات ذلك commit:
  - [Run 49542111299](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111299) — compile focused candidate test failed.
  - [Run 49542111348](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111348) — تعطل تشغيل API24 بسبب فشل تجميع test source.
  - [Run 49542111352](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111352) — تعطل تشغيل API28 بسبب فشل تجميع test source.
  - [Run 49542111417](https://github.com/yasser3381/mukhbiri-build/actions/runs/49542111417) — source parity وصل إلى instrumentation step لكنه لم ينفذ instrumentation بسبب test compilation failure.
- هذا compile defect مستقل عن خطأ visibility السابق، وقد عولج كلاهما في commits منفصلة.

### 190.2 الإصلاح والتشغيلات الجديدة
- أصلحنا الملف في commit `ccdf0c15aba050c1db608ba9ad176b04b6cc5185` بتحويل محارف `\n` الحرفية إلى فواصل أسطر فعلية. فحص المحتوى بعد التعديل أكد عدم بقاء هذه المحارف في الملف.
- التشغيلات التي أنشأها GitHub تلقائياً على commit الإصلاح:
  - [Run 49547794929 — focused exclusive-create API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794929) — in_progress عند التوثيق.
  - [Run 49547794790 — renameat2 API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794790) — in_progress.
  - [Run 49547794853 — renameat2 API28](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794853) — in_progress.
  - [Run 49547794771 — private-source parity](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794771) — in_progress.
- لا نحكم على هذه التشغيلات حتى يكتمل compile/instrumentation وتظهر نتائج الاختبارات الصريحة. لا نعيد تشغيل commit السابق.

### 190.3 نقطة الاستئناف
1. افحص أولاً تشغيل `49547794929` وتأكد أن `assembleDebugAndroidTest` ينجح، ثم انتظر `OK (3 tests)` و`EXCLUSIVE_CREATE_API24_TESTS=PASS`.
2. راجع API24/API28 وsource parity الجديدة دون إعادة تشغيلها.
3. إذا نجح candidate على API24، الخطوة التالية اختبار API35 targeted، ثم crash/recovery/locking/fencing. لا تعتبر نجاحه حلاً لـ `Os.link EACCES` في المصدر الأصلي.
4. لم يتغير المستودع الخاص أو الإنتاج، ولا صيغة النسخ الاحتياطي الإنتاجية أو `integrationEnabled=false`. لا migration ولا merge ولا release. الإصدار المعروف `2.0.39`.



## 191 حسم تشغيلات commit ccdf0c وإصلاح تحقق التنافس في اختبار candidate (15 ديسمبر 2026)

### 191.1 نتائج التشغيلات بعد إصلاح أسطر Java
- جميع التشغيلات الأربعة على commit `ccdf0c15aba050c1db608ba9ad176b04b6cc5185` اكتملت، وتم فحص سجلات الوظائف لا الاكتفاء بحالة Actions:
  - [Run 49547794929 — focused Exclusive Create API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794929): **success**؛ `BUILD SUCCESSFUL`، ثم `OK (3 tests)` و`EXCLUSIVE_CREATE_API24_TESTS=PASS`.
  - [Run 49547794790 — API24 compatibility](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794790): **success**؛ `BUILD SUCCESSFUL` و`OK (1 test)`.
  - [Run 49547794853 — API28 compatibility](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794853): **success**؛ `BUILD SUCCESSFUL` و`OK (1 test)`.
  - [Run 49547794771 — private-source parity](https://github.com/yasser3381/mukhbiri-build/actions/runs/49547794771): **failure**؛ Debug/Release compilation وفحص release hooks اجتازت، لكن Android instrumentation انتهى بفشلين من أصل 32 اختباراً.
- لا حاجة لإعادة focused API24 أو compatibility API24/API28 على commit نفسه؛ نتائجها محسومة وناجحة.

### 191.2 فصل سببي فشل source parity
- الفشل الأول: `MigrationBackupSourceParityTest.exactSourcePluginPublishesExclusivelyAndNeverReplaces`، والسبب المسجل `android.system.ErrnoException: link failed: EACCES (Permission denied)` في `Os.link(temp,target)`. تشخيص المحاكي سجل `HARDLINK_DIAG result=FAIL errno=13` رغم أن UID وmode للمجلد والملف يطابقان app-private directory. هذا هو عائق المصدر الأصلي المعروف، ولم يتغير.
- الفشل الثاني: `ExclusiveCreatePublisherCandidateTest.concurrentExclusiveCreateHasExactlyOneWinner`، وكان خطأً في منطق الاختبار: بعد تحديد وجود فائز واحد، كان الاختبار يستدعي `confirmExisting` ببيانات المتنافس الأول على افتراض أن الدالة ستعيد false عند اختلاف المحتوى. الدالة في الواقع ترفض الاختلاف برمي IOException؛ فإذا فاز المتنافس الثاني كان الاختبار يفشل خطأً رغم صحة النشر.
- سجل المحاكي أظهر أيضاً تعذر بدء Emulator console وتحذيرات ADB أولية، لكن instrumentation أكمل الاختبارات وسجل الفشلين المحددين أعلاه؛ لا ننسب فشل البروتوكول إلى التحذير وحده.

### 191.3 تصحيح الاختبار فقط
- تم تعديل `ExclusiveCreatePublisherCandidateTest.java` في harness العام لقراءة بايتات الهدف المنشور أولاً، ومقارنتها مع حمولة المتنافس الأول والثاني، ثم التأكد من أن نتيجة Future الناجحة توافق الحمولة المنشورة، واستخدام تلك الحمولة نفسها في `confirmExisting`.
- التعديل لا يغير `ExclusiveCreatePublisherCandidate.java` أو JNI/native implementation أو private source plugin، ولا يغير storage format. وهو تصحيح assertion/reconciliation في test فقط.
- commit تصحيح الاختبار: `be2fa8e6de7941fedf2eb24107c379a83e8858e2`.
- سيؤدي تغيير ملف الاختبار إلى تشغيل workflows المطابقة لمساراته تلقائياً؛ تُقرأ نتائج التشغيلات الجديدة أولاً، ولا يعاد تشغيل أي run سابق.

### 191.4 الحالة والبوابات المتبقية
- المرشح exclusive-create اجتاز focused API24 بثلاثة اختبارات، لكن اختبار التنافس ضمن المجموعة الكاملة لم يكن صحيحاً منطقياً حتى هذا التصحيح؛ يلزم انتظار التشغيل الجديد لإثباته ضمن source-parity instrumentation.
- source plugin الأصلي ما زال يفشل عند `Os.link` بـ EACCES على المحاكي. لا نعيد نفس exact-source test دون تغيير primitive في نسخة adapted-source منفصلة، ولا نعتبر exclusive-create candidate إصلاحاً للمصدر الخاص.
- لا يزال exclusive-create candidate غير مكافئ ذرياً لـ temp+link: الاسم النهائي يظهر أثناء الكتابة، ويلزم reader validation صارم وOS lock/fencing وgeneration revalidation وrecovery بعد الانقطاع قبل أي اعتماد.
- API24 bundle-directory وAPI28 renameat2 نتائج feasibility منفصلة، ولا تحسم وحدها compatibility/storage design للأجهزة المستهدفة.
- لم يتغير المستودع الخاص `yasser3381/mukhbiri` أو التطبيق الإنتاجي، وبقي `integrationEnabled=false`. لم تُفعّل migration ولم يحدث merge أو release، ولم تُمس بيانات المستخدم أو Keystore/alias الإنتاجي.
- الإصدار المعروف للمستخدم ما زال `2.0.39`. لا يوجد تحديث جديد منشور. المتبقي للنشر: حسم primitive نشر آمن ومتوافق عبر API24+، adapted-source parity، OS lock/fencing/recovery، ربط مرحلي يتضمن preview ثم confirmation/commit وإعادة التحقق من generation، اختبارات التكامل والاستعادة، ثم build/sign/update verification ومراجعة إصدار بموافقة صريحة. لا يوجد موعد نشر موثوق حالياً.


### 191.5 تشغيلات التحقق الناتجة عن تصحيح الاختبار
- بعد commit الاختبار `be2fa8e6de7941fedf2eb24107c379a83e8858e2` بدأت GitHub Actions تلقائياً أربعة workflows:
  - [Run 49552389027 — focused exclusive-create API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552389027).
  - [Run 49552388859 — renameat2 API24 compatibility](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552388859).
  - [Run 49552388829 — renameat2 API28 compatibility](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552388829).
  - [Run 49552388854 — private-source parity](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552388854).
- عند تحديث هذا القسم كانت التشغيلات الأربعة `in_progress` على commit الاختبار `be2fa8e...`. لم تبدأ بعد نتيجة نهائية، ولا نسجل نجاحاً قبل مراجعة job logs ونتائج instrumentation.
- تشغيلات API24/API28 compatibility أعيدت آلياً بسبب path filters، رغم أن نتائج commit السابق كانت ناجحة؛ لا حاجة إلى تكرارها مستقبلاً على نفس commit بعد اكتمال هذه التشغيلات. التركيز الأساسي هو focused exclusive-create ونتيجة source parity بعد إصلاح assertion.


## 192 حسم تشغيلات تصحيح اختبار التنافس وإضافة تحقق API35 للمرشح (15 ديسمبر 2026)

### 192.1 نتائج commit `be2fa8e6de7941fedf2eb24107c379a83e8858e2`
- [Run 49552389027 — focused Exclusive Create API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552389027): **completed / success**. سجل الوظيفة يثبت `BUILD SUCCESSFUL`، ثم `OK (3 tests)` و`EXCLUSIVE_CREATE_API24_TESTS=PASS`. هذا يحسم اختبارات النجاح ومنع الاستبدال والهدف الجزئي والتنافس بعد إصلاح assertion.
- [Run 49552388859 — API24 exclusive-directory compatibility](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552388859): **completed / success**، وظهر `OK (1 test)`.
- [Run 49552388829 — API28 renameat2 compatibility](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552388829): **completed / success**، وظهر `OK (1 test)`.
- [Run 49552388854 — exact private-source parity](https://github.com/yasser3381/mukhbiri-build/actions/runs/49552388854): **completed / failure**. تحقق exact source snapshots وDebug/Release compilation وفحص Release hooks نجح؛ instrumentation بدأ 30 test case وأكمل 32 اختباراً، مع فشل واحد فقط: `MigrationBackupSourceParityTest.exactSourcePluginPublishesExclusivelyAndNeverReplaces` بسبب `Os.link(temp,target)` الذي رجع `EACCES (Permission denied)`. سجل التشخيص: `HARDLINK_DIAG result=FAIL errno=13`. لم يعد اختبار التنافس candidate ضمن حالات الفشل.
- أخطاء ADB/Emulator console الأولية استعادها workflow، ثم بدأ instrumentation؛ الفشل النهائي المثبت هو EACCES في المصدر الأصلي.
- لا نعيد focused API24 أو API24/API28 compatibility على commit نفسه؛ نتائجها ناجحة ومثبتة.

### 192.2 تحقق إضافي مستهدف للمرشح على API35
- لأن focused exclusive-create workflow السابق كان يقيس API24 فقط، أضيف workflow مستقل `.github/workflows/android-migration-backup-exclusive-create-api35.yml`، يشغل نفس `ExclusiveCreatePublisherCandidateTest` بثلاثة اختبارات على Android API35 x86_64.
- workflow الجديد لا يغيّر Java candidate أو JNI/native code أو private source، ولا يشغّل exact-source parity؛ هدفه فقط قياس قابلية candidate على API35 دون إعادة اختبار API24.
- commit workflow: `374053698f3e3f29e5c47bf201e70ca745ed4329`.
- التشغيل التلقائي: [Run 49556187282 — exclusive-create candidate API35](https://github.com/yasser3381/mukhbiri-build/actions/runs/49556187282). عند تسجيل هذا القسم كانت الحالة `queued`؛ لا توجد نتيجة build أو instrumentation بعد. لا نسجل نجاحاً حتى يظهر `OK (3 tests)` و`EXCLUSIVE_CREATE_API35_TESTS=PASS`.

### 192.3 التفسير والحدود
- تم تصحيح فشل اختبار التنافس الكاذب في القسم 191؛ candidate اجتاز focused API24 بثلاثة اختبارات بعد التصحيح.
- فشل exact-source EACCES بقي وحده، لأن private plugin snapshot ما زال يستخدم `Os.link`. لا تغيير في هذا الـ primitive ولا دليل على إصلاح المصدر الأصلي.
- لا تزال دلالات exclusive-create candidate مختلفة عن temp+link: الاسم النهائي يصبح مرئياً قبل اكتمال الكتابة، لذلك لا يعتمد دون قارئ يرفض envelope غير المكتمل/غير المصادق، وقفل OS وفصل العمليات بـ fencing، وrecovery/reconciliation آمن.
- API24 bundle-directory marker candidate وAPI28 renameat2 compatibility نتائج منفصلة؛ لا تحسم وحدها تنسيق تخزين backup النهائي أو recovery أو دعم جميع الأجهزة.

### 192.4 الحالة والبوابات المتبقية
- المستودع المعدل الوحيد هو `yasser3381/mukhbiri-build`، الفرع `validation/daily-report-ledger-2026-12-11`. لا تغيير في private repo أو production app أو `main`.
- `integrationEnabled=false` باقٍ، ولا توجد migration فعالة أو merge أو release. لم تمس بيانات المستخدم أو Keystore/alias.
- الإصدار المعروف ما زال `2.0.39`، ولا يوجد تحديث جديد منشور.
- الخطوة التالية: حسم Run 49556187282 من سجل الاختبارات؛ ثم بناء adapted-source parity منفصل إذا نجح المرشح، مع تبديل primitive النشر فقط ومقارنة semantics دون الادعاء أن ذلك يختبر private source الأصلي. بعدها يلزم إغلاق OS lock/fencing/revalidation/recovery، ثم preview-confirm-commit وتكامل PluginCall واختبارات الاستعادة، وبناء وتوقيع الإصدار والتحقق من التحديث. لا يوجد موعد نشر موثوق قبل إغلاق هذه البوابات.


## 193 تشخيص فشل تشغيل API35 الأول ومعالجة جاهزية محاكي CI (15 ديسمبر 2026)

### 193.1 نتيجة Run 49556187282
- [Run 49556187282 — exclusive-create candidate API35](https://github.com/yasser3381/mukhbiri-build/actions/runs/49556187282): **completed / failure**.
- مرحلة إعداد Java/Gradle وAndroid API35، ثم خطوة Compile focused candidate test نجحت؛ لا يوجد خطأ compile في المرشح.
- فشل التشغيل في خطوة تثبيت APK قبل بدء instrumentation. سجل ADB أظهر:
  - cmd: Failure calling service activity: Broken pipe (32) أثناء broadcast متعلق بالمحاكي.
  - ثم adb install app-debug.apk فشل برسالة cmd: Failure calling service package: Broken pipe (32).
- لم يظهر OK (3 tests) ولا EXCLUSIVE_CREATE_API35_TESTS=PASS؛ لذلك هذا التشغيل لا يثبت نجاح أو فشل منطق exclusive-create candidate على API35. التصنيف الصحيح: تعطل/عدم استقرار خدمة Package Manager في المحاكي قبل الاختبارات، وليس assertion أو خطأ بروتوكول.
- لا نعيد تشغيل run نفسه على حاله ولا نكرر API24 الذي ثبت نجاحه. المطلوب معالجة readiness/retry في workflow ثم تشغيل focused API35 فقط.

### 193.2 تعديل CI محدود
- تم تحديث .github/workflows/android-migration-backup-exclusive-create-api35.yml فقط، في harness العام، commit 031b280dca165385002dff712375d2e58c77507f.
- قبل تثبيت APK أصبح workflow ينتظر adb wait-for-device ثم يفحص جاهزية Package Manager عبر adb shell pm list packages مع مهلة محددة. أضيفت إعادة محاولة محدودة لتثبيت كل APK، مع انتظار الجهاز بين المحاولات.
- لم يتغير Java candidate أو JNI/native code أو الاختبارات أو source snapshot أو أي ملف في المستودع الخاص. هذا تعديل لاستقرار بيئة CI فقط، ولا يغير دلالة البروتوكول.
- التشغيل التلقائي الجديد: [Run 49559000158 — exclusive-create candidate API35 retry](https://github.com/yasser3381/mukhbiri-build/actions/runs/49559000158). الحالة عند تحديث المذكرة: in_progress. ننتظر التثبيت ثم instrumentation؛ معيار النجاح هو OK (3 tests) وEXCLUSIVE_CREATE_API35_TESTS=PASS.

### 193.3 نقطة الاستئناف والحدود
1. افحص Run 49559000158 أولاً، وراجع job logs والنتائج الفعلية، لا الحالة العامة فقط.
2. إذا اكتملت API35 بنجاح، تكون صلاحية candidate مثبتة بثلاثة اختبارات focused على API24 وAPI35 فقط؛ لا يعني ذلك أنه إصلاح لـ Os.link EACCES في exact private source ولا يثبت crash recovery أو تكافؤ atomicity.
3. إذا فشل تثبيت APK مجدداً، افصل فشل emulator/ADB عن instrumentation ولا تكرر اختبار البروتوكول دون وصوله إلى runner.
4. بعد نجاح API35، الخطوة التالية مراجعة تصميم adapted-source parity لتغيير primitive النشر فقط مع الحفاظ على envelope/auth/read/verify، ثم اختبارات crash/recovery وOS lock/fencing/revalidation. لا تنقل التغيير إلى private repo.
- لا تغيير في yasser3381/mukhbiri أو التطبيق الإنتاجي؛ integrationEnabled=false، ولا migration أو merge أو release. الإصدار المعروف 2.0.39. لا يوجد موعد نشر موثوق؛ لا يزال يتبقى حسم primitive API24+، adapted-source parity، lock/fencing/recovery، مسار preview ثم user confirmation/commit وإعادة التحقق من generation، ثم تكامل واختبارات نهائية وتوقيع ونشر بموافقة صريحة.


## 194 تشخيص فشل API35 الثاني وإصلاح shell في خطوة المحاكي (15 ديسمبر 2026)

### 194.1 نتيجة Run 49559000158
- [Run 49559000158 — exclusive-create candidate API35 retry](https://github.com/yasser3381/mukhbiri-build/actions/runs/49559000158): **completed / failure**.
- نجحت إعدادات Java/Gradle وAndroid API35، ونجح Compile focused candidate test؛ إذن compilation لم يكن سبب الفشل.
- نجح إقلاع المحاكي هذه المرة، ووصل السجل إلى خطوة تنفيذ script، ثم فشل فوراً قبل readiness check أو تثبيت APK بسبب:
  `/usr/bin/sh: 1: set: Illegal option -o pipefail`.
- السبب: خاصية `script` في reactivecircus/android-emulator-runner نُفذت بواسطة `/usr/bin/sh` وليس Bash؛ لذلك خيار `pipefail` غير مدعوم. لا يوجد أي instrumentation result ولا حكم على candidate.
- هذا خطأ في workflow نفسه، وليس مشكلة Package Manager أو بروتوكول التخزين. لا نعيد تشغيل هذا run كما هو.

### 194.2 تصحيح shell
- تم تحديث workflow API35 وحده في commit `2158fd1fe1bffb7274da90268f049d43bf5bb8c6`.
- استبدلنا `set -euo pipefail` بـ `set -eu` المتوافق مع POSIX shell، وأزلنا استخدام `local` داخل الدالة، واستبدلنا pipeline `adb ... | tee` بتسجيل stdout/stderr إلى ملف ثم عرض السجل وفحص نتيجة الأمر وعلامة الاختبار. هذا يحافظ على فشل الخطوة عند فشل instrumentation دون الاعتماد على pipefail.
- لم يتغير كود Java candidate أو JNI/native أو الاختبارات أو private source. تعديل workflow فقط.
- التشغيل التلقائي الجديد: [Run 49564940370 — API35 POSIX-shell corrected](https://github.com/yasser3381/mukhbiri-build/actions/runs/49564940370). الحالة عند تحديث المذكرة: `in_progress`. ننتظر compilation ثم إقلاع emulator والتثبيت ونتيجة `OK (3 tests)` و`EXCLUSIVE_CREATE_API35_TESTS=PASS`.

### 194.3 نقطة الاستئناف
1. افحص Run 49564940370 أولاً، وخاصة آخر خطوة emulator script وسجل instrumentation.
2. لا تكرر API24/API28 أو source parity المحسومة؛ هذا workflow مستهدف لـ API35 فقط.
3. إذا نجحت API35، تظل النتيجة إثباتاً محدوداً لثلاثة اختبارات candidate على API24 وAPI35، ولا تثبت crash recovery أو lock/fencing أو إصلاح exact-source `Os.link EACCES`.
4. بعد حسمها، ابدأ مراجعة adapted-source parity بشكل مستقل، مع الحفاظ على envelope والتشفير والتحقق والقراءة، وتبديل primitive النشر فقط في harness. لا تنقل إلى private repo.

- المستودع الخاص والتطبيق الإنتاجي لم يتغيرا؛ `integrationEnabled=false`، ولا migration أو merge أو release. الإصدار المعروف `2.0.39`. لا يوجد موعد نشر موثوق. المتبقي للنشر كما سبق: primitive متوافق وآمن API24+، adapted-source parity، OS lock/fencing/revalidation/recovery، preview ثم user confirmation/commit، اختبارات التكامل والاستعادة، build/sign/update verification وموافقة الإصدار.

## 195 تصحيح طريقة تشغيل سكربت API35 وتوثيق فشل Run 49564940370 (15 ديسمبر 2026)

### 195.1 نتيجة التشغيل السابق
- [Run 49564940370 — API35 exclusive-create candidate](https://github.com/yasser3381/mukhbiri-build/actions/runs/49564940370): انتهى **completed / failure** على commit `2158fd1fe1bffb7274da90268f049d43bf5bb8c6`.
- إعداد Java/Gradle وAndroid API35 وتجميع APKs نجح، كما أقلع المحاكي.
- فشل التنفيذ قبل جاهزية Package Manager وتثبيت APK وقبل Android instrumentation. سجل المحاكي أظهر أن `reactivecircus/android-emulator-runner` مرّر أسطر `script` المتعددة كاستدعاءات منفصلة إلى `/usr/bin/sh -c`؛ وعندما وصل إلى رأس حلقة `for` دون بقية جسمها ظهر `Syntax error: end of file unexpected (expecting "done")`.
- لا توجد نتيجة candidate على API35 في هذا التشغيل. لا نعده فشل assertion ولا نجاحاً للاختبارات.

### 195.2 إصلاح workflow
- أُضيف سكربت مستقل `validation/android-migration-backup-source-parity/run-exclusive-create-api35.sh` في commit `ed75d56e5f91942d1dfaedbe252581e05e5ddefb`.
- السكربت يستخدم Bash صراحةً، ويحتوي readiness loop وإعادة محاولة تثبيت APK وتشغيل اختبار `ExclusiveCreatePublisherCandidateTest`، ويتطلب `OK (3 tests)` و`EXCLUSIVE_CREATE_API35_TESTS=PASS`.
- عُدّل workflow `.github/workflows/android-migration-backup-exclusive-create-api35.yml` في commit `26cdfc0f1e1105982ab9fadceebacd5e4c81021b` ليُمرّر إلى emulator-runner أمراً واحداً فقط: `bash "$GITHUB_WORKSPACE/validation/android-migration-backup-source-parity/run-exclusive-create-api35.sh"`. هذا يتجنب تقسيم الحلقة متعددة الأسطر بواسطة المشغّل.
- لم يتغير Java candidate أو JNI/native implementation أو الاختبارات أو exact private-source snapshot. التغيير في سكربت CI فقط، داخل مستودع التحقق العام.
- بعد فحص commit عبر GitHub Actions لم يظهر حتى الآن workflow run مرتبط بـ commit `26cdfc0...`؛ لذلك لا يوجد رابط تشغيل جديد ولا ندعي أن الإصلاح قد اختُبر. رابط آخر تشغيل فعلي ما زال [49564940370](https://github.com/yasser3381/mukhbiri-build/actions/runs/49564940370)، وهو فشل قبل instrumentation.

### 195.3 نقطة الاستئناف والبوابات
1. الخطوة التالية هي تشغيل workflow المحدّث على HEAD `26cdfc0...` والتحقق من وصوله إلى APK install ثم ظهور `OK (3 tests)` و`EXCLUSIVE_CREATE_API35_TESTS=PASS`. لا نعيد تشغيل Run 49564940370 القديم.
2. لا نعيد focused API24 أو API24/API28 compatibility الناجحة على commitsها السابقة.
3. حتى نجاح API35، يظل إثبات exclusive-create candidate محصوراً في نتائج API24 السابقة؛ ولا يثبت إصلاح `Os.link EACCES` في المصدر الأصلي أو تكافؤ النشر الذري أو crash recovery.
4. بعد حسم API35، تظل الخطوة الهندسية التالية adapted-source parity منفصلة مع الحفاظ على envelope والتشفير والقراءة والتحقق، ثم OS lock/fencing/generation revalidation/recovery، ثم مسار preview وموافقة المستخدم وcommit واختبارات PluginCall والاستعادة.

- لم يتغير المستودع الخاص `yasser3381/mukhbiri` أو التطبيق الإنتاجي؛ `integrationEnabled=false` باقٍ، ولم تُفعّل migration أو يحصل merge/release، ولم تُمس بيانات المستخدم أو Keystore/alias. الإصدار المعروف `2.0.39`، ولا يوجد تحديث جديد منشور. المتبقي للنشر هو إغلاق بوابات primitive والتوافق والتكامل والقفل والاستعادة والتأكيد، ثم build/sign/update verification وموافقة إصدار صريحة. لا يوجد موعد نشر موثوق.


## 196 نتيجة فشل API35 بسبب انهيار عملية instrumentation وإضافة جمع logcat (15 ديسمبر 2026)

### 196.1 نتيجة Run 49568474622
- [Run 49568474622 — exclusive-create candidate API35](https://github.com/yasser3381/mukhbiri-build/actions/runs/49568474622): انتهى **completed / failure** على commit `26cdfc0f1e1105982ab9fadceebacd5e4c81021b`.
- إعداد Java/Gradle وAndroid API35، وتجميع focused candidate test، وإقلاع المحاكي، وتثبيت APK التطبيق وAPK الاختبارات نجحت.
- فشلت خطوة instrumentation برسالة `INSTRUMENTATION_RESULT: shortMsg=Process crashed.` ثم `INSTRUMENTATION_CODE: 0`، بينما خرج السكربت برمز 1 لعدم وجود `OK (3 tests)`.
- هذا يثبت انهيار العملية أثناء instrumentation، لكنه لا يحدد السبب الجذري. سجل الخطوة لم يحفظ logcat عند الفشل، لذلك لا يمكن تصنيفه الآن على أنه OOM أو Java exception أو native signal. ولا توجد نتيجة اختبار candidate صالحة.

### 196.2 تشخيص موجه بدلاً من إعادة تشغيل غير مفيدة
- تم تعديل `validation/android-migration-backup-source-parity/run-exclusive-create-api35.sh` في commit `5837dc26efa68fa63f2f320327860bb1d571a126` ليحفظ logcat بحد أقصى 12000 سطر عند فشل instrumentation، ويطبع مقاطع حول `FATAL EXCEPTION` و`Fatal signal` و`am_crash` و`lmkd` و`OutOfMemoryError`، مع tail احتياطي.
- تم تعديل path filter في `.github/workflows/android-migration-backup-exclusive-create-api35.yml` في commit `3ee5de2d3a5142f805150d2cc7018b212068dec7` بحيث يؤدي تغيير سكربت التشخيص إلى تشغيل API35 focused workflow.
- لم يتغير Java candidate أو JNI/native code أو الاختبارات، ولم يُعد تشغيل API24/API28 أو source parity. التعديل تشخيص CI فقط.
- التشغيل التلقائي الناتج: [Run 49598434779 — API35 logcat diagnostics](https://github.com/yasser3381/mukhbiri-build/actions/runs/49598434779). عند تدوين هذا القسم كانت الحالة `queued`؛ لا توجد نتيجة أو logs نهائية بعد.

### 196.3 نقطة الاستئناف
1. افحص Run 49598434779 أولاً. إذا فشل instrumentation، استخرج logcat المطبوع وحدد أول FATAL EXCEPTION أو native signal أو OOM قبل تغيير أي كود.
2. إذا لم يظهر crash marker واضح، احتفظ بالسجل كاملاً ولا تفترض أن السبب من candidate؛ افحص هل المحاكي/النظام أنهى العملية.
3. لا تعاود تشغيل نفس الاختبار دون تغيير يستهدف السبب المثبت. لا تكرر API24 أو API28 الناجحين سابقاً.
4. معيار نجاح candidate على API35 يظل `OK (3 tests)` و`EXCLUSIVE_CREATE_API35_TESTS=PASS`. نجاحه لا يحل exact-source `Os.link EACCES` ولا يثبت crash recovery أو OS lock/fencing/revalidation.

- المستودع الخاص والتطبيق الإنتاجي لم يتغيرا؛ `integrationEnabled=false`، ولم تُفعّل migration أو merge أو release، ولم تُمس بيانات المستخدم أو Keystore/alias. الإصدار المعروف `2.0.39`. المتبقي للنشر: حسم primitive متوافق وآمن API24+، adapted-source parity، OS lock/fencing/generation revalidation/recovery، preview ثم تأكيد المستخدم وcommit، اختبارات التكامل والاستعادة، build/sign/update verification وموافقة إصدار صريحة. لا يوجد موعد نشر موثوق.


## 197 توضيح نتيجة Run 49598434779 وتصحيح شرط جمع logcat (15 ديسمبر 2026)

### 197.1 ما كشفه السجل الكامل
- [Run 49598434779 — API35 logcat diagnostics](https://github.com/yasser3381/mukhbiri-build/actions/runs/49598434779): انتهى **completed / failure** على commit `3ee5de2d3a5142f805150d2cc7018b212068dec7`.
- إعداد Android API35 وGradle وتجميع APKs نجح. أقلع المحاكي بعد انتظار طويل، ونجح تثبيت APK التطبيق. فشل تثبيت APK الاختبارات أول مرة برسالة `INSTALL_FAILED_VERIFICATION_FAILURE: Integrity verification timed out`، ثم نجحت إعادة المحاولة.
- أداة `adb shell am instrument` أعادت exit code صفراً رغم أن stdout احتوى فقط `INSTRUMENTATION_RESULT: shortMsg=Process crashed.` و`INSTRUMENTATION_CODE: 0`. لذلك لم يدخل السكربت فرع الفشل القديم، ولم يجمع logcat. ثم فشل شرط `OK (3 tests)`.
- هذا خطأ في شرط التشخيص: exit code الخاص بـ adb لا يكفي، ويجب فحص وجود JUnit success marker نفسه. لا يزال السبب الجذري لانهيار عملية الاختبار غير معلوم؛ لا دليل حتى الآن على OOM أو Java exception أو native signal.

### 197.2 التصحيح التالي
- تم تعديل سكربت API35 في commit `83f27dc1cefd8cabc56c0f00e07c323d575f0eef`: أصبح يحفظ status الأمر، ويعتبر غياب `OK (3 tests)` فشلاً حتى لو أعاد adb رمز صفر، ثم يجمع logcat ويطبع crash markers أو آخر 500 سطر.
- لم يتغير candidate أو JNI/native أو الاختبارات أو source snapshot. هذا تصحيح تشخيصي فقط.
- فُحصت check-runs للـ commit `83f27dc...` ولم يظهر run جديد عند وقت الفحص؛ لذلك لا يوجد تشغيل جديد مؤكد ولا رابط Actions جديد بعد. آخر تشغيل فعلي يظل [49598434779](https://github.com/yasser3381/mukhbiri-build/actions/runs/49598434779) وفشل قبل إظهار سبب الانهيار.

### 197.3 نقطة الاستئناف
1. تحقق من ظهور workflow API35 على commit `83f27dc...` قبل ادعاء أنه بدأ. إذا لم يظهر، افحص path filter/trigger ولا تنشئ تشغيلًا مكررًا بلا داعٍ.
2. في التشغيل التالي، تحقق من `OK (3 tests)`؛ وإذا غاب، اقرأ logcat الذي سيجمعه السكربت الآن لتحديد السبب قبل أي تعديل آخر.
3. لا تعاود API24/API28 أو source parity المحسومة، ولا تغيّر candidate قبل ظهور دليل يربط الفشل به.

- المستودع الخاص والتطبيق الإنتاجي لم يتغيرا؛ `integrationEnabled=false`، ولا migration أو merge أو release. الإصدار المعروف `2.0.39`. المتبقي للنشر كما في القسم 196؛ لا يوجد موعد موثوق.


## 198 اكتشاف التشغيلات التلقائية الخمسة على commit 83f27dc (15 ديسمبر 2026)

- بعد التحقق الصحيح باستخدام GitHub commit workflow runs على حدث push، ظهر أن commit `83f27dc1cefd8cabc56c0f00e07c323d575f0eef` أطلق خمسة Workflows، وليس API35 وحده. كانت نتيجة check-runs الفارغة التي فُحصت سابقاً لا تعني عدم وجود تشغيلات؛ كان ذلك استعلاماً غير كافٍ.
- التشغيلات الخمسة:
  - [Run 49610299336 — exclusive-create API35](https://github.com/yasser3381/mukhbiri-build/actions/runs/49610299336)
  - [Run 49610299323 — exclusive-create API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49610299323)
  - [Run 49610299325 — renameat2 API24](https://github.com/yasser3381/mukhbiri-build/actions/runs/49610299325)
  - [Run 49610299345 — renameat2 API28](https://github.com/yasser3381/mukhbiri-build/actions/runs/49610299345)
  - [Run 49610299350 — private-source parity](https://github.com/yasser3381/mukhbiri-build/actions/runs/49610299350)
- في آخر فحص كانت جميعها `in_progress`. وصلت الأربعة focused API24/API28/API35 إلى مرحلة `Compile focused ... test`، أما source parity فوصل إلى `Compile exact private plugin in Debug and Release` بعد نجاح source snapshot verification. لم تظهر نتائج اختبار أو نجاح/فشل نهائي بعد.
- هذا fan-out سببه path filters واسعة في workflows تستجيب لتغييرات ضمن مجلد validation نفسه، وليس دليلاً على حاجة إعادة الاختبارات الناجحة. لا تبدأ أي تشغيل إضافي حتى تُجمع نتائج التشغيلات الخمسة الحالية.
- الإجراء التصحيحي القادم بعد اكتمالها: تضييق path filters لكل workflow إلى ملفاته ومصادره الخاصة فعلاً، أو استخدام workflow_dispatch/inputs موجهة، ثم اختبار عدم تشغيل الجيران على تغيير سكربت API35 فقط. لا تُعدّل filters الآن بينما هذه التشغيلات تعمل حتى لا تنشأ موجة أخرى.
- لم يُعدّل المرشح أو JNI/native بسبب هذه التشغيلات. لم يتغير المستودع الخاص أو التطبيق الإنتاجي، ولا تزال `integrationEnabled=false`. معيار API35 يظل `OK (3 tests)` مع marker، ونتيجة source parity تظل منفصلة عن نتيجة المرشح.
- نقطة الاستئناف: استعلم عن jobs الخمسة نفسها حتى تنتهي، واجمع logs لكل job فاشل أو markers لكل job ناجح. بعد ذلك وثّق النتائج الفعلية، ثم أصلح fan-out في commit مستقل دون إطلاق مصطنع لباقي workflows. المتبقي للنشر كما في القسم 196؛ لا موعد موثوق.
