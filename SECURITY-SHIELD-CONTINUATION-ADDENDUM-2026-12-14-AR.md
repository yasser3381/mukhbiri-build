# مذكرة استكمال مواصلة العمل — نتيجة APK/ELF وخطة الدمج التالية

**التاريخ:** 14 ديسمبر 2026  
**المستودع:** `yasser3381/mukhbiri-build`  
**فرع التحقق:** `validation/daily-report-ledger-2026-12-11`  
**آخر commit كود/Workflow تم التحقق منه:** `24d372c2c7fa3378a41a06b6b173292fe8cea8e5`  
**المذكرة الأساسية:** [SECURITY-SHIELD-CONTINUATION-2026-12-13-AR.md](https://github.com/yasser3381/mukhbiri-build/blob/validation/daily-report-ledger-2026-12-11/SECURITY-SHIELD-CONTINUATION-2026-12-13-AR.md)

## 74. إغلاق APK packaging وفحص ELF لجميع ABIs — 14 ديسمبر 2026

### 74.1 النتيجة النهائية المثبتة
- Workflow run: [49240709758](https://github.com/yasser3381/mukhbiri-build/actions/runs/49240709758).
- Job: `151486278321` — `compile-android-plugin` — completed / success.
- commit المختبر: `24d372c2c7fa3378a41a06b6b173292fe8cea8e5`.
- اكتملت خطوات Java/native compilation وassembleDebug وAPK/ELF verification وAndroid filesystem instrumentation.
- سجل الفحص أكد وجود `libmigration_noreplace_probe.so` داخل APK لكل ABI، مع ELF class وMachine الصحيحين، ووجود JNI exports المطلوبة:
  - `arm64-v8a`: ELF64 / AArch64.
  - `armeabi-v7a`: ELF32 / ARM.
  - `x86`: ELF32 / Intel 80386.
  - `x86_64`: ELF64 / Advanced Micro Devices X86-64.
- السجل أنهى الفحص بالعبارة: `APK packaging and native ELF verification passed for all four ABIs.`
- Android instrumentation: `Starting 75 tests` ثم `Finished 75 tests`، ثم `BUILD SUCCESSFUL`.
- لا توجد إعادة تشغيل للاختبارات الناجحة نفسها مطلوبة على هذا commit.

### 74.2 ما الذي ثبت وما الذي لم يثبت
- ثبت أن harness العام يبني APK debug ويضمّن مكتبة JNI للمعماريات الأربع المطلوبة، وأن بنية ELF وأسماء JNI exports مطابقة لما يتحقق منه السكربت.
- ثبت نجاح 75 اختبار Instrumentation على محاكي Android API 35 بمعمارية x86_64.
- لم يُختبر تشغيل المكتبة على هاتف ARM فعلي أو على كل إصدارات Android/kernel المستهدفة.
- هذا APK ناتج عن مختبر التحقق العام، وليس APK التطبيق الإنتاجي؛ لا يُوزع للمستخدمين ولا يمثل تحديثاً قابلاً للتثبيت على تطبيقهم.
- لا يثبت هذا الاختبار وحده صحة تكامل Capacitor Plugin الفعلي أو دورة write/read الكاملة من PluginCall داخل مصدر التطبيق الخاص.

### 74.3 حدود المستودعات والإصدار
- جميع التغييرات والاختبارات في `yasser3381/mukhbiri-build` وعلى فرع التحقق العام.
- لم يتغير مستودع التطبيق الخاص `yasser3381/mukhbiri` ولا فرع التطوير الأمني `feature/daily-report-backup-gate-contract-2026-12-13`.
- لم يتغير `main)، ولم يدمج PR، ولم يتغير release workflow أو manifest أو Keystore أو alias الإنتاجي.
- لم يتم تفعيل migration، ولم تُمس بيانات المستخدم أو النسخ الاحتياطية.
- الإصدار المنشور الموثق ما زال `2.0.39`؛ لم يُنشأ إصدار جديد ولم يحدث signing أو نشر.

### 74.4 الخطوة التالية — نقل مدروس إلى مصدر التطبيق الخاص
1. إعادة قراءة الملفات ذات الصلة في المصدر الخاص عند HEAD الموثق، وعدم افتراض أن harness يطابق إعدادات التطبيق الإنتاجي.
2. تحديد نقطة إدخال CMake/NDK الصحيحة في مشروع Capacitor/Electron Android بعد `cap sync`، وفحص `build.gradle` وملفات إعداد المشروع وعمليات post-sync قبل أي تعديل.
3. إعداد خطة دمج تربط `NativeDirectoryOps` بالمكتبة الأصلية، مع التحقق من اسم المكتبة وABI التي ينتجها APK النهائي، دون نسخ ملف Java وحده أو ترك `System.loadLibrary` بلا native artifact.
4. تصميم اختبارات PluginCall حقيقية تغطي `write()` ثم `read()`، وحالة BACKUP_NOT_FOUND مقابل RECOVERY_REQUIRED، وفشل Keystore، والملف التالف، مع إبقاء `integrationEnabled=false`.
5. الحفاظ على alias الإنتاجي `mukhbiri.daily-report.migration-backup.v1` وعدم تدوير أو استبدال مفاتيح Keystore أو تعديل تنسيق التخزين.
6. بعد نجاح اختبارات المصدر الخاص فقط، مراجعة مصدر build/release لأن workflow الإصدار الموثق كان يشير إلى فرع أقدم لا يحتوي كل تغييرات فرع التطوير الأمني. لا تعديل لمسار الإصدار أو تشغيل نشر قبل موافقة صريحة.

### 74.5 نقطة الاستئناف
ابدأ بفحص مصدر التطبيق الخاص وإعدادات Android/Capacitor/Gradle وpost-sync، ثم وثّق خطة الدمج والفجوات قبل كتابة أي كود. لا تعد تشغيل Run 49240709758 أو اختبارات OOM الـ75 على commits نفسها. لا تفعّل الترحيل، ولا تغيّر مفاتيح أو بيانات، ولا تدمج أو تنشر.

**حالة النشر:** لا يوجد تحديث جاهز للنشر حالياً. اكتمل اختبار الحزمة في harness فقط؛ ما زال نقل التنفيذ إلى مصدر التطبيق الخاص، واختبارات التكامل، ثم build/signing واختبار التحديث ومراجعة مسار الإصدار.  



## 75. فحص نقطة دمج JNI في مصدر التطبيق الخاص — اكتشاف عائق ربط قبل أي تعديل

### 75.1 النطاق ورأس المصدر
- تمت قراءة شجرة Git الكاملة لفرع `feature/daily-report-backup-gate-contract-2026-12-13` في المستودع الخاص.
- رأس الفرع الذي أعادته الشجرة: `26f05499fe51442a06b8baf4178504dadbd80792`.
- لم يتم تعديل أي ملف في المستودع الخاص خلال هذه المراجعة.

### 75.2 ما يفعله post-sync حالياً
- الملف `post-sync.js`، blob `3e094086028b122baf2b786d9ea2f69f8c68d038`، ينسخ `MukhbiriMigrationBackupPlugin.java` إلى مجلد حزمة Android المولّد بعد Capacitor sync، ويسجل `MukhbiriMigrationBackupPlugin.class` في `MainActivity`.
- يضيف الملف كذلك إعدادات Android Instrumentation واعتماديات الاختبار وملفات الاختبارات/المتجهات.
- لم يظهر في مسار post-sync الحالي نسخ ملفات C/C++ أو إنشاء `CMakeLists.txt` أو ربط `externalNativeBuild` أو تعريف `ndk`/ABI لهذا المكوّن.
- الملف `gradle-patch.js`، blob `e9256e65f82e6a757fd091c3030eb24310819a67`، يعالج إعدادات توقيع Release وترتيب `signingConfigs` وحارس التوقيع؛ لا يربط مكتبة JNI.

### 75.3 غياب مصدر JNI في شجرة التطبيق
- شجرة الفرع الخاص لا تحتوي `NativeDirectoryOps.java` أو `CMakeLists.txt` أو `Android.mk` أو ملفات C/C++ للمكوّن.
- لذلك لا يمكن نقل `NativeDirectoryOps.java` وحده أو إضافة `System.loadLibrary` دون توفير مكتبة native فعلية وبناءها داخل APK.
- هذا يثبت فجوة ربط/بناء محددة بين harness العام ومصدر التطبيق الخاص، وليس مجرد نقص اختبار.

### 75.4 تنفيذ Plugin الحالي الذي يجب عدم استبداله عشوائياً
- `MukhbiriMigrationBackupPlugin.java`، blob `bec2ff14de2f1e9b45d3ba1e60b174f94743c683`، ما زال يستخدم `File` وعمليات مسارات مطلقة في إنشاء المجلد والملفات والقراءة والنشر.
- الكتابة تستخدم ملفاً مؤقتاً حصرياً، وكتابة/‏fsync، ثم `Os.link(temporaryAbsolutePath, targetAbsolutePath)` للنشر دون استبدال، ثم قراءة راجعة ومقارنة bytes. يجب الحفاظ على هذه خصائص العقد عند تصميم النقل.
- القراءة تتحقق من symlink عبر `lstat` ثم `exists/isFile` وتقرأ عبر `FileInputStream`؛ هذه سلسلة فحوص ومسارات قابلة لنافذة TOCTOU مقارنةً بنموذج directory-FD المثبت في harness.
- فك UTF-8 يستخدم `new String(plain, UTF_8)` في مساري القراءة والتحقق الراجع؛ يلزم الحفاظ على سياسة الرفض الصارم التي اختُبرت في harness وعدم إدخال replacement decoding.
- alias الحالي هو `mukhbiri.daily-report.migration-backup.v1`. لا تدوير أو حذف أو إعادة إنشاء للمفتاح، ولا تغيير لتنسيق التخزين أو AAD.
- `status()` ما زال يعيد `integrationEnabled=false`. يبقى كذلك حتى اكتمال المراجعة وموافقة صريحة مستقلة.

### 75.5 القرار الفني قبل كتابة الكود
1. لا يكفي إضافة JNI wrapper: يلزم تحديد API native نهائي ثابت، ومعالجة errno/Throwable/FD ownership، وربط كل عمليات الملف child-relative إلى trusted directory descriptor.
2. يجب إضافة مصدر C/C++ وCMake إلى ملفات المصدر التي يديرها post-sync بطريقة idempotent، مع حماية الملفات الموجودة من الاستبدال إذا كانت مخصصة، كما يفعل `writeGeneratedFile` حالياً.
3. يجب تعديل Gradle المولّد بأقل تغيير ممكن لإضافة externalNativeBuild/CMake، دون كسر إعدادات توقيع Release أو اعتماديات Capacitor.
4. يجب أن يثبت اختبار post-sync أن ملفات native نُسخت وأن Gradle wiring أضيف مرة واحدة، وأن إعادة تشغيل post-sync لا تكرر أو تفسد التعديلات.
5. يجب أن يبني CI APK من مصدر التطبيق الخاص نفسه، ويفحص المكتبة والـ JNI exports لكل ABI فعلياً؛ نجاح harness العام وحده لا يكفي.
6. يجب بناء اختبار PluginCall end-to-end يمر عبر plugin المسجل فعلياً: write ثم read ثم مقارنة النص والبصمات، مع حالات الملف المفقود/التالف/المفتاح المفقود ورفض symlink.
7. لا يُفعّل الترحيل ولا يتغير alias أو البيانات أو تنسيق التخزين. لا تغيير لفرع الإصدار أو workflow نشر في هذه المرحلة.

### 75.6 نقطة الاستئناف
الخطوة التالية هي تصميم API الربط وملفات native/post-sync/Gradle والاختبارات أولاً، ثم مراجعة التصميم مقابل العقد الحالي ومصفوفة الأخطاء قبل أي تعديل. لا تبدأ نقل الملفات أو استبدال عمليات التخزين حتى تتحدد واجهة JNI وسلوك الأخطاء والتنظيف بوضوح.



## 76. تثبيت عقد الربط المقترح بين Plugin وNativeDirectoryOps

### 76.1 ما توفره طبقة harness فعلياً
- `NativeDirectoryOps` في harness يوفر DirectoryHandle وFileHandle مع إغلاق متزامن آمن، وعمليات child-relative: openChild وcreateFile وreadFile وunlinkFile وmkdir وrenameNoReplace وentryExists وfsync.
- JNI يوفر `openat` و`mkdirat` و`fstatat(AT_SYMLINK_NOFOLLOW)` و`unlinkat` و`renameat2(RENAME_NOREPLACE)` وقراءة/كتابة عبر descriptors.
- المكتبة تُحمّل باسم `migration_noreplace_probe` في harness؛ هذا الاسم تجريبي ويجب تغييره إلى اسم إنتاجي واضح عند الدمج، مع تطابق CMake و`System.loadLibrary` وفحص APK.
- الـ harness يترجم ENOENT من فتح ملف النسخة إلى FileNotFoundException، لكنه يميّز ذلك حالياً بمقارنة نص رسالة IOException حرفياً: `openat read failed; errno=2`. لا ينبغي اعتماد مقارنة نصية كهذه كعقد إنتاجي.

### 76.2 عقد JNI/Java المطلوب قبل النقل
- إنشاء استثناء Java مخصص يحمل `operation` و`errno` كحقول مستقلة؛ لا تستنتج errno من نص رسالة مترجم أو من نص محلي.
- يظل ENOENT من `openat` لملف operationId المحدد وحده هو `BACKUP_NOT_FOUND`. أخطاء فتح المجلد، وEACCES، وELOOP/symlink، وfstat، والقراءة، وclose، وفشل Keystore أو AES-GCM أو envelope تبقى `RECOVERY_REQUIRED` أو فشل تشغيل مناسب، ولا تتحول إلى missing.
- فتح مجلد التطبيق الموثوق يبدأ من `getFilesDir()` كمرساة موثوقة، ثم إنشاء مجلد النسخ وفتحه نسبةً إلى descriptor الأب؛ كل اسم child يجب أن يخضع لقيود اسم ثابتة/متحقق منها، ولا تُعاد عمليات المسار المطلق بعد تثبيت المرساة.
- الكتابة: إنشاء temp حصرياً بـ `openat(O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC)`، كتابة كاملة مع EINTR/partial-write handling، fsync للملف، إغلاق مرة واحدة، نشر no-replace بـ `renameat2(RENAME_NOREPLACE)`، fsync للمجلد، قراءة راجعة descriptor-relative ومقارنة bytes، ثم إزالة temp وتنفيذ fsync للمجلد.
- القراءة: `openat(O_RDONLY|O_NOFOLLOW|O_CLOEXEC|O_NONBLOCK)`، ثم fstat للتحقق من regular file وحد الحجم، قراءة bounded، إغلاق descriptor مع إظهار close failure، وبعدها decrypt/validate strict UTF-8/envelope.
- إذا لم يدعم kernel `renameat2(RENAME_NOREPLACE)` أو ABI لا توفر syscall المطلوبة، يفشل المسار مغلقاً؛ لا fallback إلى rename قابل للاستبدال ولا إلى مسار absolute/Java File.
- إدارة descriptors يجب أن تكون ownership واضحة: handle واحد يملك fd، وclose لا يعاد بعد استدعائه، وأي خطأ ثانوي في cleanup لا يستبدل الخطأ الأساسي أو OOM الأصلي.

### 76.3 نقاط اختبار التكامل التي يجب أن تمر من PluginCall
- نجاح write ثم read لنفس operationId ومطابقة البيانات والبصمات byte-for-byte.
- عدم وجود الملف: BACKUP_NOT_FOUND فقط عند ENOENT لملف النسخة المحدد.
- symlink عادي وdangling symlink وFIFO وdirectory مكان الملف: رفض آمن دون حجب/اتباع الرابط أو إتلاف الهدف.
- وجود ملف مشفر تالف، operationId mismatch، GCM tag mismatch، key alias مفقود/غير صالح، envelope غير قانوني أو UTF-8 غير صالح: RECOVERY_REQUIRED وعدم الكتابة فوق الملف.
- تصادم الكتابة لنفس operationId: فائز واحد فقط، والعملية الأخرى لا تستبدل الملف الموجود.
- أخطاء الكتابة الجزئية وfsync وclose وrename/unlink، مع التحقق من errno، عدم تسرب descriptors، وعدم ترك temp أو ملفاً نصف منشور.
- كل اختبارات fault injection تكون محصورة في test source set ولا يمكن تفعيلها من واجهة التطبيق أو في Release.

### 76.4 قرار الحفظ الحالي
هذا عقد تصميمي للمراجعة وليس تنفيذاً بعد. لم يُنسخ NativeDirectoryOps إلى المصدر الخاص، ولم يُعدّل Plugin أو post-sync أو Gradle، ولم يتغير أي إعداد توقيع أو مفتاح أو ملف بيانات. لا تبدأ البرمجة حتى تُراجع الواجهة المقترحة مع متطلبات توافق البيانات القديمة وسلوك Android kernel/ABI، ثم تُكتب اختبارات PluginCall التي تثبت العقد.



## 77. تدقيق تفاصيل JNI وملاءمتها للإنتاج — بوابات يجب حسمها قبل النقل

### 77.1 فصل وظائف الاختبار عن مكتبة Release
- ملف `renameat2_probe.c` في harness ليس ملف إنتاج جاهزاً للنسخ كما هو: يحتوي fault-injection globals ودوال JNI لاختبار write/fsync/close/rename/create/read/OOM، إضافةً إلى عدادات descriptors ومحاكاة EINTR.
- يجب ألا تنتقل مفاتيح fault injection أو وظائف التحكم بها إلى مكتبة Release. المطلوب فصل primitives الإنتاجية عن طبقة الاختبار، أو بناء مصدر/هدف test-only مستقل بوضوح؛ لا يكفي إخفاء أزرار الاختبار في Java.
- يجب أن تبقى اختبارات Instrumentation قادرة على اختبار الأخطاء بصورة حتمية في Debug/test، بينما يكون Release خالياً من وظائف الحقن والعدادات الاختبارية.

### 77.2 تصحيح عقد الأخطاء قبل ربط Plugin
- `NativeDirectoryOps.readFileAt()` في harness يحوّل ENOENT إلى `FileNotFoundException` بمقارنة نص رسالة IOException حرفياً. هذا غير مناسب كواجهة إنتاج؛ المطلوب exception type أو errno field من JNI حتى لا تعتمد الدلالة على النص.
- واجهات JNI الحالية تستخدم صيغ إرجاع متعددة: `-errno` في open، و`errno` الموجب في mkdir/rename/fsync/close، واستثناء Java في القراءة وبعض أخطاء الإنشاء. يلزم توحيدها في API واحد موثق، مع الاحتفاظ بقيمة errno الأصلية دون فقد.
- يجب التأكد من معالجة فشل JNI string conversion عندما يكون هناك pending Java exception، وعدم استبدال الاستثناء الأصلي باستثناء تشخيصي جديد.
- أسماء ملفات النسخ والـ temp يجب أن تبقى ASCII ومكوّناً واحداً فقط؛ لا تمرر مساراً كاملاً إلى openat أو renameat2.

### 77.3 المرساة الموثوقة وسلوك المجلد
- مرساة الإنتاج يجب أن تكون `Context.getFilesDir()` (مجلد التطبيق الخاص الذي يوفره Android)، لا مساراً يختاره JavaScript ولا مساراً عاماً مثل Downloads.
- افتح المرساة بـ `O_DIRECTORY|O_NOFOLLOW|O_CLOEXEC`، ثم أنشئ `mukhbiri-migration-backups` بـ `mkdirat`، وتعامل مع `EEXIST` عبر `openat(O_DIRECTORY|O_NOFOLLOW)` والتحقق من النوع؛ لا تعتمد على `exists()/isDirectory()` أو فحص symlink منفصل.
- أنشئ ملف temp داخل descriptor المجلد نفسه حصرياً، ثم انشره بـ `renameat2(RENAME_NOREPLACE)` في المجلد نفسه. لا تستخدم absolute paths في أي خطوة بعد تثبيت المرساة.
- يجب أن تكون سياسة الملفات المؤقتة القديمة واضحة: لا تحذف ملفات مجهولة أو غير مطابقة للنمط، ولا تعتبر وجود symlink دليلاً على غياب النسخة أو سبباً لتوليد مفتاح بديل.

### 77.4 توافق التخزين والحدود
- يجب أن يظل مسار المجلد `mukhbiri-migration-backups`، واسم الملف `<operationId>.mgbak`، وMAGIC/version/header/AAD وAES-GCM وKeystore alias كما هي تماماً لضمان قراءة أي نسخة سبق إنشاؤها.
- يلزم أن تبقى حدود الحجم كما هي: plaintext بحد أقصى 27 MiB، وstored بحد أقصى 27 MiB + 1024 bytes، مع حد القراءة الفعلي والتحقق من regular file.
- فك UTF-8 يجب أن يكون strict (CharsetDecoder مع CodingErrorAction.REPORT) قبل JSON/envelope validation؛ لا تستخدم `new String(bytes, UTF_8)` في مسار الاستعادة.
- فشل المفتاح أو GCM tag أو envelope أو UTF-8 لا يبرر إنشاء مفتاح جديد أو حذف الملف؛ تبقى النتيجة RECOVERY_REQUIRED.

### 77.5 قرار التنفيذ
هذه المراجعة تكشف أن نسخ C/Java من harness مباشرةً سيجلب أدوات اختبار ويترك اختلافات عقد الأخطاء. لذلك لم يتم نسخها أو تعديل Plugin/post-sync/Gradle في هذه الخطوة. الخطوة الآمنة التالية هي إعداد طبقة native إنتاجية منفصلة عن fault injection، وواجهة errno/exception موحدة، ثم ربطها باختبارات PluginCall. لم يتغير المصدر الخاص أو بياناته أو مفاتيح Keystore أو مسار الإصدار.

## 78. مراجعة مباشرة لمصدر JNI وطبقة Java في harness — نتائج إضافية قبل الفصل

### 78.1 إثبات اختلاط كود الإنتاج والاختبار في البناء الحالي
- تمت قراءة الملف الكامل `validation/android-migration-backup-compile/app/src/main/cpp/renameat2_probe.c`، blob SHA: `b47291c492192024652db6632cb42bfe07612bbb`.
- يضم الملف نفسه عمليات JNI الفعلية وحقن الأعطال. من أمثلة الحالة الاختبارية: `next_write_errno` و`next_file_sync_errno` و`next_read_malloc_oom` و`next_create_fstat_errno` و`next_renameat_errno`، إضافةً إلى دوال JNI المسماة `*ForTest`.
- ملف CMake الحالي، blob SHA: `080c53de8ac51b27b36f08ab063f9fbfa51cad53`، ينشئ هدفاً واحداً فقط: `migration_noreplace_probe` من الملف المختلط. لا توجد حالياً مكتبة production منفصلة عن probe.
- فئة `NativeDirectoryOps.java` موجودة تحت `app/src/main/java` لا تحت source set اختباري، وتحمل `System.loadLibrary("migration_noreplace_probe")` وتعلن واجهات التحكم الاختبارية. كون بعض wrappers package-private لا يخرجها من APK ولا يحقق فصل Release.
- النتيجة: نجاح APK/ELF السابق يثبت بناء مكتبة المختبر المختلطة، ولا يثبت وجود artifact إنتاجي نظيف من fault injection.

### 78.2 مصفوفة عدم اتساق أخطاء JNI المرصودة
- `nativeOpenTrustedDirectory` و`nativeOpenChild` يعيدان descriptor عند النجاح و`-errno` عند الفشل.
- `nativeMkdirAt` و`nativeRenameNoReplaceAt` و`nativeFsyncDirectory` و`nativeCloseDirectory` تعيد errno موجباً.
- `nativeEntryExistsAt` يعيد 1/0 للوجود/الغياب و`-errno` للأخطاء.
- `nativeCreateFileAt` يعيد descriptor أو قيمة سالبة في بعض الأخطاء، لكنه يرمي IOException مباشرة في مسار فشل fstat/النوع بعد الإنشاء.
- `nativeReadFileAt` يرمي IOException، ويضمّن errno في نص الرسالة؛ وتحوّل Java ENOENT إلى FileNotFoundException عبر مقارنة النص حرفياً.
- هذا التباين يجعل استدعاء JNI سهلاً للخطأ عند الدمج، ويمنع التعامل مع errno بوصفه عقداً typed موحداً. يلزم تصميم نتائج موحدة قبل نقل أي ملف.

### 78.3 ملاحظات تدفق إضافية يجب عدم إغفالها
- فشل تحويل Java String إلى UTF في بعض الدوال يعيد errno، وفي دوال أخرى يرمي IOException؛ يجب الحفاظ على أي pending JNI exception وعدم الكتابة فوقه.
- `nativeReadFileAt` يفتح مع `O_NONBLOCK|O_NOFOLLOW` ثم يتحقق من regular file وحد الحجم عبر fstat، وهي خاصية حماية مهمة يجب الحفاظ عليها.
- `nativeCreateFileAt` يستخدم `O_CREAT|O_EXCL|O_NOFOLLOW|O_CLOEXEC` ويتحقق من regular file بعد الإنشاء، ويحاول إغلاق fd ثم إزالة الاسم عند فشل التحقق؛ ينبغي تحويل هذا السلوك إلى primitive إنتاجي مع عقد cleanup واضح، لا نسخه مع حقن الأعطال.
- `nativeWriteFully` يعالج EINTR والكتابة الجزئية والصفرية، و`nativeReadFileAt` يعالج EINTR ويجري قراءة إضافية لكشف تجاوز الحجم أثناء القراءة. يجب الحفاظ على هذه الخصائص في إعادة الهيكلة.
- عدادات descriptors وعدادات المحاكاة الحالية جزء من instrumentation وليست واجهة تشغيل إنتاجية؛ لا ينبغي تصديرها أو الاعتماد عليها في Release.

### 78.4 خطة الفصل المحددة — دون تنفيذ نقل حتى الآن
1. استخراج primitives الأصلية إلى ملف/مكتبة production لا يحتوي أي atomic fault state أو setter أو فرع حقن أو JNI test export.
2. وضع fault injection في طبقة اختبار مستقلة، مع ضمان أن Gradle Release لا يربطها ولا يضمّنها في APK النهائي. يجب أن يبقى اختبار Debug/Instrumentation قادراً على تشغيل الحالات الحتمية دون كشف hooks في Release.
3. نقل `NativeDirectoryOps` وواجهات setters/عدادات الاختبار إلى test source set أو استبدالها بواجهة اختبار مستقلة؛ لا تترك test methods في `src/main/java`.
4. اعتماد عقد موحد: إما نتيجة JNI ثابتة مع errno منفصل، أو استثناء Java مخصص يحمل operation وerrno؛ لا تمزج descriptor السالب وerrno الموجب والنصوص كقنوات متوازية.
5. جعل ENOENT typed ومحصوراً في open للملف المطلوب، مع اختبارات تثبت أن EACCES/ELOOP/EIO/close failures لا تتحول إلى BACKUP_NOT_FOUND.
6. إضافة فحوص build صريحة تثبت غياب أسماء ودوال fault injection من مكتبة Release ومن APK Release، مع استمرار اختبارات fault injection في Debug/test.
7. بعد نجاح فصل harness، يُراجع التصميم مرة أخرى قبل أي نقل إلى المستودع الخاص؛ لا تعديل حالياً على التطبيق أو post-sync أو Gradle الخاص.

### 78.5 حالة التغيير
- هذه خطوة قراءة وتحليل وتوثيق فقط. لم يتغير كود C أو Java أو CMake أو الاختبارات.
- لم يتغير المستودع الخاص أو فرعه أو HEAD، ولم تتغير بيانات النسخ أو alias/Keystore أو إعدادات التوقيع.
- لم يُشغّل CI جديد؛ لا حاجة لإعادة Run 49240709758 أو اختبارات 75 الناجحة على نفس commit.
- أضيف هذا القسم إلى مذكرة الاستكمال لتثبيت نتائج المراجعة ومنع إعادة الفحص نفسه في جلسة لاحقة.

## 79. تدقيق بوابة Gradle/CI — لا يوجد تحقق Release حالياً

### 79.1 ما يبنيه workflow فعلياً
- تمت قراءة `validation/android-migration-backup-compile/app/build.gradle`، blob SHA: `76cc5d1898963c7d62b11091e6ee6aa955d85118`.
- تمت قراءة `.github/workflows/android-migration-backup-compile.yml`، blob SHA: `20b1dcb33731495df461fdbca8da565d451d2368`.
- الـ workflow ينفذ `:app:externalNativeBuildDebug` و`:app:compileDebugJavaWithJavac` ثم `:app:assembleDebug` فقط، ويشغّل Instrumentation على Debug APK.
- لم يظهر في هذا workflow بناء `assembleRelease` أو `externalNativeBuildRelease` أو فحص APK Release. كما لا يعرّف ملف Gradle حالياً سياسة فصل واضحة بين مصادر/مكتبات Debug وRelease.
- لذلك لا توجد نتيجة CI سابقة تثبت أن Release يستبعد fault-injection JNI أو test wrappers.

### 79.2 حدود فاحص APK الحالي
- ملف `verify-apk-native-libraries.sh`، blob SHA: `82ed7d8c86acb43a414bb19a679498de5358eb86`، يقرأ المسار الثابت `app/build/outputs/apk/debug/app-debug.apk`.
- يتحقق من ABI الأربعة وELF class/machine، ويفحص وجود ثلاثة JNI exports مطلوبة فقط.
- لا يفحص APK Release، ولا يبحث عن رموز ممنوعة مثل `nativeSet*ForTest` أو fault-injection setters، ولا يثبت غيابها من جدول الرموز أو من محتوى المكتبة.
- نتيجة Run 49240709758 تظل صحيحة ضمن نطاقها: Debug packaging + ELF + 75 instrumentation tests. لا يجوز توسيع تفسيرها إلى Release cleanliness.

### 79.3 بوابة CI المطلوبة بعد إعادة الهيكلة
1. إبقاء Debug/Instrumentation build الحالي لتغطية fault injection، مع تحديد source set أو target اختبار مستقل.
2. إضافة Release native/APK build مستقل بعد فصل المصادر فعلياً.
3. إضافة فاحص Release يقرأ APK Release نفسه، ويتحقق من ABI والـ ELF exports المطلوبة، ويرفض أي test-only JNI exports أو fault-injection symbols أو test class wrappers.
4. إثبات أن مكتبة Release لا تحتوي setters ولا atomic fault-injection state، وأن مكتبة/مسار الاختبار وحده يحمل أدوات الحقن.
5. لا تضف الفاحص الآن بوصفه نجاحاً شكلياً قبل فصل الكود؛ الفحص الحالي سيكشف وجود hooks لأن المصدر ما زال مختلطاً. أضف gate مع commit الفصل بحيث يكون الاختبار ذا معنى.
6. احتفظ بفحص Debug الحالي ولا تعِد تشغيله على commit نفسه؛ شغّل CI بعد تغيير حقيقي في المصدر/Gradle/الفاحص.

### 79.4 حالة التغيير
- هذه مراجعة ملفات Gradle وworkflow وفاحص APK فقط؛ لم تتغير أي ملفات كود أو إعدادات بناء.
- لا يوجد Release APK تم بناؤه أو فحصه حتى الآن.
- لم يتغير المستودع الخاص أو فرع التطبيق أو توقيع/Keystore أو الإصدار المنشور.

## 80. فحص جسر rename القديم — منع إدخاله في مسار الإنتاج

### 80.1 الملف والواجهة
- تمت قراءة `validation/android-migration-backup-compile/app/src/main/java/dz/mukhbiri/app/NativeRenameNoReplace.java`.
- الفئة موجودة تحت `src/main/java)، وهي `public final)، وتحمّل المكتبة التجريبية نفسها `migration_noreplace_probe`.
- تعرض `public static native int renameNoReplace(String source, String target)` لمسارين نصيين مطلقين، وتعرض أيضاً `failNextRenameWithErrno(int errno)` كواجهة عامة لحقن الخطأ.
- يقابلها في C الدالتان `Java_dz_mukhbiri_app_NativeRenameNoReplace_renameNoReplace` و`..._failNextRenameWithErrno`. الدالة القديمة تستخدم `AT_FDCWD) ومسارات المصدر/الهدف، وليست child-relative إلى directory descriptor.

### 80.2 القرار
- هذا الجسر جزء من مختبر التحقق فقط، ولا يصلح كواجهة تخزين للتطبيق أو كبديل عن `NativeDirectoryOps.renameNoReplace`.
- يجب إخراجه من main source set أو حذفه من harness بعد نقل تغطيته إلى اختبار descriptor-relative؛ لا ينبغي أن تبقى واجهة عامة تسمح بتمرير absolute paths أو حقن errno.
- يجب أن تكون اختبارات no-replace النهائية على dirfd واحد واسمي child متحقق منهما، مع إثبات عدم استبدال الهدف عند التصادم.
- يجب أن يرفض فاحص Release كلاً من رمز rename القديم ورمز حقن الخطأ، إضافةً إلى كل رموز الاختبار الأخرى.

### 80.3 حدود التنفيذ في هذه الخطوة
- تمت قراءة الملف فقط؛ لم يُحذف أو يُنقل ولم يتغير CMake أو Java أو الاختبارات.
- لا يُعد وجود هذه الفئة دليلاً على عيب في التطبيق الخاص؛ إنها في harness العام، لكن يجب ألا تنتقل إلى إنتاج التطبيق.
- أضيف هذا القسم لتثبيت نطاق الفصل ومنع إسقاط واجهة المسارات المطلقة عند إعادة الهيكلة.


## القسم 81 — تثبيت حدّ الفصل بين كود الإنتاج وأدوات الاختبار (14 ديسمبر 2026)

### فحص إضافي مباشر
- أُعيد جلب شجرة Git الكاملة للفرع `validation/daily-report-ledger-2026-12-11`، وأكدت أن شجرة harness تتضمن:
  - `app/src/main/java/dz/mukhbiri/app/NativeDirectoryOps.java`
  - `app/src/main/java/dz/mukhbiri/app/NativeRenameNoReplace.java`
  - `app/src/main/cpp/renameat2_probe.c`
  - `app/src/main/cpp/CMakeLists.txt`
  - اختبارات Android ضمن `app/src/androidTest/java/dz/mukhbiri/app/`.
- CMake الحالي يبني هدفاً واحداً فقط باسم `migration_noreplace_probe` من ملف C واحد، ولا يوجد فصل بين مكتبة التشغيل وكود الاختبار.
- `NativeRenameNoReplace.java` ما زال في source set الخاص بـ `main`، ويحمّل المكتبة المشتركة نفسها، ويعرض واجهة JNI لمسارات مطلقة إضافة إلى fault injection.
- `NativeDirectoryOps.java` أيضاً في `main` ويحتوي واجهات fault injection الخاصة بالاختبارات. لذلك لا يكفي نقل ملف `NativeRenameNoReplace.java` وحده؛ ستبقى واجهات الاختبار ومتحولات fault injection مضمّنة في المكتبة.
- Gradle يربط CMake على مستوى التطبيق دون إعداد target منفصل للاختبارات. بناء Release الحالي غير مثبت، ولا توجد بعد نتيجة APK Release مع فحص رموز JNI للتأكد من غياب واجهات الاختبار.

### قرار التنفيذ الآمن
- لم تُجرَ أي كتابة على ملفات الكود في هذا القسم؛ تجنبت تغييراً جزئياً قد ينقل wrapper دون عزل رموز JNI ومتحولات fault injection، أو يكسر اختبارات instrumentation.
- الخطوة البرمجية التالية يجب أن تكون فصلاً متكاملاً في commit واحد قابل للمراجعة:
  1. مكتبة Native إنتاجية مستقلة لا تتضمن fault injection أو absolute-path legacy bridge.
  2. مكتبة Native اختبارية مستقلة تُحمّل حصراً من `androidTest` وتحتوي hooks المطلوبة للاختبارات.
  3. إبقاء واجهات الإنتاج فقط في source set الإنتاج، ونقل bridge والواجهات الاختبارية إلى source set الاختبار.
  4. تحديث CMake/Gradle واسماء JNI بصورة متطابقة، مع عدم تغيير عقد التخزين أو مفاتيح التشفير أو أسماء الملفات.
  5. إضافة بناء Debug للاختبارات وبناء Release مستقل، ثم فحص APK Release للتأكد من عدم وجود رموز fault injection أو absolute-path legacy JNI.
- لا يُعدّ نجاح Debug السابق دليلاً على سلامة Release. ولا يُعاد تشغيل CI السابق على نفس commit؛ التشغيل التالي يكون بعد تنفيذ الفصل ويجب أن يشمل Debug instrumentation وRelease APK scan.

### الحالة بعد القسم 81
- المستودع العام فقط: `yasser3381/mukhbiri-build`.
- الفرع: `validation/daily-report-ledger-2026-12-11`.
- لا تغيير في مصدر التطبيق الخاص أو فروعه.
- لا تغيير في workflow النشر أو manifest أو إصدار التطبيق.
- لا اختبارات أو CI جديدة في هذا القسم.
- لا نشر ولا دمج.



## القسم 82 — خريطة الاعتماد الفعلية قبل فصل JNI (14 ديسمبر 2026)

### ما أثبته فحص الاختبارات
- جرى فحص ملفات Android instrumentation الخمسة ذات الصلة، وليس الاكتفاء بنتيجة بحث نصي قد لا تغطي الفرع:
  - `MigrationBackupDirectoryProbeTest.java` يستدعي `NativeRenameNoReplace.renameNoReplace` في اختبارات التصادم والنشر والتسابق.
  - `MigrationBackupFaultInjectionTest.java` يستدعي `NativeRenameNoReplace.failNextRenameWithErrno` لاختبار فشل النشر، كما يستدعي واجهات حقن الأعطال في `NativeDirectoryOps`.
  - `MigrationBackupFileOpsProbeTest.java` يعتمد على واجهات حقن الأعطال لاختبارات short-write وEINTR وfsync وclose وOOM.
  - `MigrationBackupFilesystemInstrumentedTest.java` و`MigrationBackupPluginReadClassificationTest.java` يستخدمان مسارات عمليات الملفات وواجهات العدّ/الاختبار.
- لذلك فإن حذف `NativeRenameNoReplace.java` أو نقلها منفردة سيكسر اختبارات قائمة، كما أن إزالة رموزها من C دون تحويل الاستدعاءات ستترك فجوة اختبارية في تغطية no-replace.
- واجهة المسارات المطلقة القديمة ليست مجرد ملف غير مستخدم؛ إنها جزء من إثبات no-replace الحالي. ينبغي استبدالها باختبار JNI جديد يستعمل directory fd واسمَي child، ثم إزالة الواجهة القديمة من الإنتاج والاختبارات معاً.

### تصنيف JNI المستخرج من المصدر
- عمليات تشغيلية مطلوبة: فتح anchor وchild، mkdirat، renameat2 no-replace، فحص entry، fsync/close للمجلد، إنشاء ملف حصري، كتابة كاملة، fsync/close للملف، unlinkat، وقراءة محدودة.
- واجهات اختبار صريحة يجب عزلها: حقن أخطاء rename، directory sync/close، create fstat/close/non-regular، write chunk/error/EINTR، file sync/close، unlink، read close/allocation OOM، وعدّادات handles.
- الحالة الحالية تجمع الصنفين في `renameat2_probe.c` و`NativeDirectoryOps.java` ضمن `main`. عزل Java وحده غير كافٍ؛ يجب أن تختفي دوال JNI ومتحولات atomic الخاصة بالاختبار من ملف/مكتبة الإنتاج أيضاً.

### مشكلة عقد الأخطاء التي يجب ألا تضيع أثناء النقل
- بعض عمليات JNI ترجع `-errno`، وبعضها `errno` موجب، و`nativeReadFileAt` يرمي IOException برسالة نصية.
- `NativeDirectoryOps.readFileAt` يصنف ENOENT بمقارنة حرفية مع `"openat read failed; errno=2"`. هذا اقتران هش بين منطق الاستعادة ونص الرسالة، ويجب استبداله بعقد خطأ typed يحمل errno/operation، أو استثناء فرعي واضح لغياب الملف.
- لا يجوز تحويل أخطاء permission أو symlink أو fstat أو read إلى حالة BACKUP_NOT_FOUND؛ فقط ENOENT الصادر من openat للملف المحدد يمكن تصنيفه كغياب النسخة.

### ترتيب التنفيذ المحكوم بهذه الاعتماديات
1. إبقاء العمليات التشغيلية في NativeDirectoryOps الإنتاجية مع عقد errno موحد.
2. إنشاء NativeDirectoryOpsTestBridge في androidTest ومكتبة اختبار منفصلة، ونقل hooks والعدادات إليها.
3. تحويل اختبار no-replace القديم إلى dirfd-relative test، ثم حذف JNI المطلق وواجهة NativeRenameNoReplace.
4. فحص جميع اختبارات instrumentation الخمسة وتحديثها بحسب الواجهات الجديدة.
5. بناء Debug + instrumentation، ثم Release APK وفحص الرموز والاعتمادات لإثبات عدم تضمين hooks أو legacy JNI.

### حدود هذه الخطوة
- هذه خطوة فحص واعتماد فقط؛ لم تتغير ملفات Java/C/CMake/Gradle أو workflows.
- لا تغيير في المستودع الخاص، أو مفاتيح Keystore، أو عقد ملف النسخة الاحتياطية، أو مسار النشر.


## القسم 83 — تدقيق تفاصيل حدود JNI قبل تقسيم الهدفين (14 ديسمبر 2026)

### نتائج قراءة تنفيذ C الفعلي
- أُعيدت قراءة ملف `renameat2_probe.c` كاملاً (692 سطراً)، مع مراجعة مواضع تنفيذ إنشاء الملفات والقراءة والكتابة وإغلاق الواصفات.
- ثبت أن خلط الاختبار ليس محصوراً في أسماء الدوال: حالة الاختبار الذرية نفسها موجودة في الملف المشترك، ومنها متغيرات حقن أخطاء rename وdirectory sync/close وcreate-fstat/close/non-regular وwrite/EINTR وfile-sync/close وunlink وread-close وOOM، إضافةً إلى عدادات الواصفات.
- توجد دوال JNI الخاصة بحقن الأعطال مرتبطة مباشرةً باسم الصنف `NativeDirectoryOps`. نقل ملفات Java دون نقل/إعادة تسمية هذه الرموز وإزالة الحالة الذرية من مكتبة الإنتاج لن يحقق الفصل المطلوب.
- دالة القراءة `nativeReadFileAt` تنشئ IOException نصياً في مسار ENOENT، وفي مسارات الرفض الأخرى أيضاً. لذلك لا يمكن الاكتفاء بتغيير المقارنة في Java؛ يلزم عقد typed يميز errno والعملية، مع المحافظة على السبب الأصلي وأخطاء الإغلاق الثانوية.
- دالة `nativeCreateFileAt` تجمع errno الأساسي مع close_errno وcleanup_errno في نص الاستثناء. يجب ألا تضيع هذه المعلومات عند توحيد العقد؛ يجب أن تكون الأخطاء الثانوية قابلة للفحص دون الاعتماد على parsing للنص.
- دوال JNI الحالية تستخدم أكثر من convention: فتح الواصف يرجع `-errno`، وبعض العمليات ترجع errno موجباً، والقراءة/إنشاء الملف قد ترمي IOException. ينبغي اعتماد convention واحد موثق لكل native entry point قبل نقل الواجهات.

### قرار التنفيذ المرحلي
- لا نبدأ بنقل `NativeRenameNoReplace` وحدها ولا بإخفاء hooks خلف `NDEBUG`: ذلك لا يضمن غياب الرموز والحالة الاختبارية من Release.
- التقسيم الصحيح يتطلب ملف C تشغيلياً خالياً من متغيرات fault injection، وملف/هدف C اختباري مستقل، مع ربط كل JNI wrapper بالهدف المقصود فقط.
- يجب أن تُحمّل مكتبة الاختبار من instrumentation حصراً، وألا يظهر اسمها أو تحميلها أو wrappers الخاصة بها في source set الإنتاجي.
- قبل تعديل CMake، يجب إعداد قائمة JNI التشغيلية وقائمة JNI الاختبارية ومراجعة كل استدعاء Java في ملفات instrumentation الخمسة؛ ثم يكون النقل في تغييرات صغيرة متتابعة مع بقاء كل commit قابلاً للبناء.

### حدود هذه الخطوة
- تمت قراءة الملف الكامل ومقارنة عقد الدوال، لكن لم يتغير أي ملف Java أو C أو CMake أو Gradle أو اختبار.
- لم يُشغّل CI جديد؛ آخر نتيجة Debug الناجحة ما زالت محصورة في commitها السابق ولا تثبت Release.
- لم يتغير المستودع الخاص أو مصدر التطبيق أو الإصدار المنشور أو إعدادات التوقيع والنسخ الاحتياطية.


## القسم 84 — استبدال تصنيف ENOENT النصي بعقد خطأ typed (14 ديسمبر 2026)

### التغيير البرمجي المنفذ على فرع التحقق العام
- أُضيف الصنف `NativeErrnoException` لتمثيل خطأ JNI مع حقلين مستقلين: اسم العملية ورقم errno، مع الإبقاء على رسالة مقروءة للتشخيص.
- عُدّل مسار `nativeReadFileAt` في `renameat2_probe.c` بحيث يرمي `NativeErrnoException("openat read", errno)` عند فشل `openat`، بدلاً من إنشاء IOException عادي ثم مطالبة Java بتحليل نص الرسالة.
- عُدّل `NativeDirectoryOps.readFileAt` ليصنّف الملف المفقود فقط عندما يكون الاستثناء من النوع typed، والعملية `openat read`، ورقم errno يساوي ENOENT (2). تبقى أخطاء symlink وfstat والقراءة والإغلاق أخطاء استعادة، ولا تتحول إلى BACKUP_NOT_FOUND.
- أضيف اختبار Instrumentation مباشر يتحقق من أن غياب الملف ينتج FileNotFoundException مع cause من نوع NativeErrnoException ويحمل العملية والرقم الصحيحين.

### commits الناتجة
- `95577946fccbd54dc993bab292d5f35e3271d595` — تحديث Java classifier.
- `5499c9f27475e2ef5c5cda1c1879f5e20de6d1e9` — تحديث JNI لمسار openat failure.
- `62b97d1b06c406b1fe6914e954518c61580d5a3a` — إضافة اختبار typed errno.
- `104f1d1f503dd80f1c27e44ea19228e8f1f73dc5` — إضافة صنف NativeErrnoException.

### حدود التحقق
- التغييرات الأربع موجودة على فرع التحقق العام فقط. لم يتغير مصدر التطبيق الخاص أو إعدادات النشر أو Keystore أو تنسيق النسخ الاحتياطية.
- لم يُشغّل CI بعد هذه التغييرات؛ لذلك لا أصف الاختبار الجديد أو التغيير بأنه ناجح تنفيذياً حتى يظهر build وInstrumentation أخضرين.
- هذا يعالج نقطة ENOENT المحددة فقط، ولا يوحّد بعد جميع JNI return conventions ولا يعزل fault injection عن مكتبة الإنتاج.
- يجب في الخطوة التالية التحقق من أن الملفات الأربعة على الفرع تحتوي التغييرات المتطابقة، ثم تشغيل workflow التحقق مرة واحدة على HEAD الجديد وفحص النتيجة. لا تُعاد اختبارات Run 49240709758 على commitها القديم.


## القسم 85 — تشغيل التحقق بعد إصلاح typed ENOENT (14 ديسمبر 2026)

### التشغيل الفعلي
- التغييرات البرمجية الأربع حُفظت في commits منفصلة على فرع التحقق، وكل commit كود فعّل workflow عبر push.
- التشغيل الأحدث على commit إضافة `NativeErrnoException` هو Run `49246431258`، workflow: Android migration backup native compile and instrumentation، job `151505420423`.
- عند الفحص، كانت خطوات checkout وتهيئة Java وGradle وتثبيت اعتماد Capacitor مكتملة بنجاح، وكانت خطوة تثبيت Android API 35 لا تزال قيد التنفيذ؛ لم يبدأ compile بعد في ذلك الفحص.
- نتجت أيضاً تشغيلات متزامنة من commits البرمجية السابقة: `49246399667` و`49246407117` و`49246411744`، إضافة إلى تشغيل directory filesystem probe على أول commitين. هذه تشغيلات push متتابعة وليست اختبارات يدوية مكررة؛ نعتمد التشغيل الأحدث للـ HEAD النهائي عند تقرير النتيجة.
- لا توجد نتيجة نجاح أو فشل نهائية حتى لحظة كتابة هذا القسم. لا يجوز اعتبار وجود Run أو اكتمال checkout دليلاً على نجاح Java/JNI أو Instrumentation.

### الحالة
- تم التحقق من إعادة جلب الملفات الأربعة: صنف الاستثناء، Java classifier، C JNI throw، واختبار Instrumentation، وكلها تحتوي التغييرات المطلوبة.
- تم تحديث المذكرة بهذا الوضع. لم يتغير مصدر التطبيق الخاص أو إعدادات النشر أو Keystore أو تنسيق النسخة الاحتياطية.
- الخطوة التالية: انتظار اكتمال Run `49246431258` وفحص job/logs، ثم إصلاح أي فشل جديد على HEAD دون إعادة تشغيل الاختبارات القديمة على commits سابقة.

### حدود النطاق
- الإصلاح الحالي يزيل parsing النصي في تصنيف ENOENT فقط.
- لم يتم بعد فصل test hooks عن مكتبة الإنتاج، ولم يُبنَ Release APK ولم يُفحص غياب رموز الاختبار.
- لا دمج ولا نشر.


## القسم 86 — نجاح typed errno وإعادة تدقيق حدود مكتبة JNI (14 ديسمبر 2026)

### نتيجة CI النهائية
- اكتمل Run **49246431258** على commit `104f1d1f503dd80f1c27e44ea19228e8f1f73dc5` بحالة `completed / success`.
- Job: `151505420423` (`compile-android-plugin`).
- نجحت الخطوات جميعها: إعداد Java وGradle، تثبيت Android API 35، تجميع Java وnative، بناء Debug APK، فحص المكتبات الأصلية ومعماريات ELF الأربع، تهيئة KVM، واختبارات Android Instrumentation.
- هذه نتيجة موثقة لفرع التحقق العام وAPK Debug الخاص بالـ harness فقط. لا تثبت بناء Release أو سلامة APK الإنتاجي أو توافق التطبيق الخاص أو اختبار جهاز فعلي.

### إعادة الفحص بعد نجاح التشغيل
- أُعيد جلب الملفات من الفرع نفسه، وتأكدت البصمات:
  - `renameat2_probe.c`: `2df028a8961dccb14b2284df1e2ce4abbcbee0e8`
  - `NativeDirectoryOps.java`: `bdf7bc7b3355dd7f69efa848a38facd25b35eda5`
  - `NativeErrnoException.java`: `94579492c34f58bdafe58d92792a0ea7e91e5b29`
  - `MigrationBackupFileOpsProbeTest.java`: `18ec0a5f5f13ae0bbdec114559de0220c50f8772`
- ملف C أصبح 713 سطراً بعد إضافة typed errno. المراجعة النصية أكدت استمرار وجود JNI القديم `NativeRenameNoReplace` لمسارات مطلقة، وواجهات حقن الأعطال والعدادات في `NativeDirectoryOps`، وحالة atomic fault injection في الملف المشترك.
- `NativeDirectoryOps.java` ما زال يحتوي واجهات `ForTest` في main source set. وCMake ما زال يبني هدفاً واحداً `migration_noreplace_probe` من `renameat2_probe.c`. لذلك لم يتحقق فصل الإنتاج والاختبار بعد.
- نجاح Debug الحالي لا يزيل هذه الفجوة؛ بل يؤكد أن الشيفرة المختلطة الحالية قابلة للبناء والاختبار فقط.

### القرار والخطوة التالية
- لا نحذف `NativeRenameNoReplace` منفرداً؛ اختبارات التصادم والنشر وحقن الفشل تعتمد عليه حالياً.
- المرحلة التالية هي إعداد فصل متكامل في harness: مكتبة تشغيلية بلا fault injection أو absolute-path legacy JNI، ومكتبة/bridge اختبارية لا تُحمّل إلا من instrumentation. يجب نقل استدعاءات الاختبارات أولاً إلى واجهة dirfd-relative، ثم حذف الجسر القديم والرموز المرتبطة به.
- ينبغي توحيد عقود إرجاع JNI إلى errno typed بصورة متسقة قبل اعتماد الواجهة التشغيلية، مع الحفاظ على تنظيف الواصفات والأخطاء الثانوية.
- بعد الفصل: تشغيل Debug + instrumentation، ثم بناء Release APK وفحصه للتأكد من غياب test hooks والرموز القديمة. لا نكرر Run 49246431258 على commit نفسه.

### حدود النطاق
- أُضيف هذا القسم إلى مذكرة التحقق العامة فقط. لا تغيير في مصدر التطبيق الخاص أو فرعه، ولا في Keystore أو alias أو تنسيق/مسارات النسخ الاحتياطية أو workflow النشر أو manifest.
- لا دمج ولا إصدار جديد ولا نشر.


## القسم 87 — إعادة حصر اعتماديات اختبارات Android قبل فصل test hooks (14 ديسمبر 2026)

### الملفات التي فُحصت مباشرة
- أُعيد تعداد ملفات `androidTest` في الحزمة، وظهرت ستة اختبارات:
  1. `MigrationBackupDirectoryProbeTest.java`
  2. `MigrationBackupEnvelopeValidationInstrumentedTest.java`
  3. `MigrationBackupFaultInjectionTest.java`
  4. `MigrationBackupFileOpsProbeTest.java`
  5. `MigrationBackupFilesystemInstrumentedTest.java`
  6. `MigrationBackupPluginReadClassificationTest.java`
- فحصت الاستدعاءات المباشرة لـ `NativeDirectoryOps` و`NativeRenameNoReplace` في الملفات الأربعة ذات الاعتماديات، وأكدت:
  - اختبارات DirectoryProbe ما زالت تستعمل واجهة rename القديمة المطلقة في حالات التصادم والنشر والتسابق.
  - FaultInjectionTest تعتمد على hooks متعددة للمجلد والملف، وعلى حقن فشل rename القديم.
  - FileOpsProbeTest تعتمد على fault hooks لحقن OOM/EINTR/short-write/close/fstat.
  - FilesystemInstrumentedTest تستخدم واجهة العمليات التشغيلية descriptor-relative.
  - اختبارا envelope/read-classification لا يحتويان استدعاءات مباشرة إلى هاتين الفئتين في فحص الاستدعاءات.

### نتيجة الاعتماد
- فصل الجسر القديم يحتاج أولاً استبدال أربع حالات rename في DirectoryProbe وFaultInjection باختبار dirfd-relative، وليس حذف wrapper فقط.
- نقل fault hooks إلى bridge اختباري يحتاج الحفاظ على قابلية الاختبارات الستة للترجمة، مع التأكد أن test bridge لا يدخل في APK Release.
- يجب ألا تعتمد اختبارات الإنتاج على نصوص رسائل الأخطاء؛ وتظل نتيجة typed errno الخضراء من Run 49246431258 هي خط الأساس قبل هذا النقل.

### حدود الخطوة
- هذه مراجعة اعتماديات فقط؛ لم تتغير ملفات Java أو C أو CMake أو Gradle أو workflow.
- لا CI جديد ولا إعادة تشغيل للـ Run الناجح.
- لم يتغير المصدر الخاص أو إعدادات التوقيع أو الإصدار المنشور.


## القسم 88 — توحيد errno في عمليات NativeDirectoryOps (14 ديسمبر 2026)

### التغيير على فرع التحقق العام
- أُعيد تنظيم عقد الإرجاع لعمليات `NativeDirectoryOps` التشغيلية في JNI:
  - عمليات إرجاع واصف الملف/المجلد: قيمة موجبة للواصف، وقيمة سالبة لـ errno عند الفشل.
  - عمليات الحالة: صفر عند النجاح، وقيمة سالبة لـ errno عند الفشل.
  - فحص وجود المدخل: `1` موجود، `0` غير موجود، وقيمة سالبة لـ errno عند الخطأ.
  - القراءة: تستمر بإلقاء `NativeErrnoException` مع العملية وerrno typed.
- عُدلت طبقة Java لتفك القيمة السالبة مرة واحدة عند إنشاء الاستثناء، وأصبح helper `error(operation, errno)` ينشئ `NativeErrnoException` بدلاً من IOException نصي.
- شمل التعديل عمليات mkdirat وrenameat2(dirfd) وfsync/close للمجلد والملف والكتابة وunlinkat. كما تم تصحيح مساري تحويل الاسم في JNI rename اللذين كشفهما فحص ما بعد الكتابة؛ كلاهما يعيد الآن errno سالباً.
- بقي جسر `NativeRenameNoReplace` القديم خارج هذا العقد عمداً لأنه واجهة اختبار قديمة قيد الإزالة، وسيتم تحويل استدعاءاته إلى dirfd-relative قبل حذفها.

### commits
- `4abade489ae48afc6e9965a1c7cf9b90f4984c1c` — توحيد معظم إرجاعات errno التشغيلية وربط Java بالاستثناء typed.
- `5761d6f06cd44ca257013e5a1a65726c5ee164ea` — تصحيح فرعي validation في JNI rename بعد كشفهما في الفحص اللاحق.
- تم تحديث الفرع fast-forward دون force push، وأعيد جلب الملفات للتأكد من البصمات ومخرجات الإرجاع.

### التحقق الجاري
- أحدث CI على HEAD الحالي هو Run `49248061572` (run number 169)، وRun filesystem probe `49248061639` (run number 38).
- في آخر فحص، كان job تجميع Android في Run 169 قيد التنفيذ أثناء تثبيت Android API 35؛ لم يبدأ compile أو instrumentation بعد.
- Run `49248001839` وRun `49248001695` نتجا عن commit السابق قبل تصحيح فرعي rename؛ لا نعتمد نتيجتهما بدلاً من تشغيل HEAD الحالي.
- لا توجد نتيجة نجاح أو فشل نهائية حتى كتابة هذا القسم.

### حدود التغيير
- التعديل في harness العام فقط. لم يتغير مصدر التطبيق الخاص أو فروعه أو Keystore أو alias أو تنسيق/مسارات النسخ الاحتياطية أو workflow النشر أو manifest.
- لم يتم بعد فصل test hooks عن المكتبة المشتركة، ولم يُبنَ Release APK ولم يُفحص غياب رموز الاختبار.
- لا دمج ولا نشر.



## القسم 89 — نجاح توحيد errno على HEAD وفحص سجل Instrumentation (14 ديسمبر 2026)

### النتيجة النهائية على HEAD
- HEAD الذي تم التحقق منه: `5761d6f06cd44ca257013e5a1a65726c5ee164ea`.
- اكتمل Run **49248061572** (workflow: Android migration backup native compile and instrumentation) بحالة `completed / success`.
- Job: `151510891305` (`compile-android-plugin`).
- نجحت خطوات تجميع Java وJNI، وإنشاء Debug APK، وفحص المكتبات الأصلية ومعماريات ELF الأربع، وتشغيل Android Instrumentation.
- تمت قراءة سجل Gradle مباشرة: بدأ المحاكي الاختبارات، وأكمل **76 اختباراً**، ثم أعلن `BUILD SUCCESSFUL`.
- اكتمل Run **49248061639** (directory filesystem probe)، Job `151510891006`، بحالة `completed / success`.

### ما تثبته النتيجة وما لا تثبته
- تؤكد النتائج أن عقد errno الموحد في `NativeDirectoryOps` وتصحيح مسارات JNI في commit `5761d6f` قابلان للتجميع والتنفيذ على harness Android الحالي.
- تؤكد 76 اختباراً ناجحاً في تشغيل Instrumentation الحالي؛ ولا نعيد هذه الاختبارات على commit نفسه.
- لا تثبت النتائج فصل test hooks، أو خلو Release APK من رموز الاختبار، أو بناء APK إنتاجي من المصدر الخاص، أو التوافق مع Keystore الإنتاجي، أو اختبار جهاز فعلي.

### إعادة تحديد الخطوة التالية
- لا يزال CMake يبني مكتبة مشتركة واحدة من `renameat2_probe.c`، وما زالت واجهات حقن الأعطال والعدادات موجودة في `NativeDirectoryOps.java` ضمن main source set.
- ما زال `NativeRenameNoReplace.java` يعرّف واجهة JNI قديمة لمسارات مطلقة؛ ولا يزال `renameat2_probe.c` يحتوي exports الخاصة بها.
- لذلك تكون الخطوة التالية تحويل حالات الاختبار التي تستخدم الجسر القديم إلى واجهة dirfd-relative، ثم تقسيم المصدر/الأهداف بحيث لا تدخل hooks أو legacy JNI في مكتبة Release. لا حذف انتقائي قبل إثبات عدم وجود استدعاءات متبقية.
- بعد الفصل يلزم Debug + Instrumentation، ثم Release build وفحص DEX/ELF للتأكد من غياب واجهات وsymbols الاختبار والواجهة القديمة.

### حدود النطاق
- لا تغيير في مصدر التطبيق الخاص أو فرعه، ولا في Keystore أو alias أو تنسيق/مسارات النسخ الاحتياطية أو workflow النشر أو manifest.
- لا دمج ولا إصدار ولا نشر. فرع التحقق العام وحده هو نطاق العمل الحالي.



## القسم 90 — تدقيق كامل لاعتماديات الاختبار قبل فصل الجسر القديم (14 ديسمبر 2026)

### نتيجة فحص ملفات Instrumentation الستة
- أُعيد جلب ملفات الاختبارات الستة وفحص استدعاءاتها الفعلية، وليس الاكتفاء بأسماء الملفات.
- `MigrationBackupDirectoryProbeTest` يحتوي أربع استدعاءات للجسر `NativeRenameNoReplace` (حالة EEXIST، النشر عند غياب الهدف، ومتنافسان مستقلان). هذه الحالات يمكن تحويلها إلى `DirectoryHandle.renameNoReplace(sourceName, targetName)`؛ وفي اختبار التسابق يجب فتح handle مستقل لكل متنافس حتى لا يحول قفل Java على handle واحد الاختبار إلى تسلسل مصطنع.
- `MigrationBackupFaultInjectionTest` يستعمل الجسر القديم لحقن EIO ثم لاختبار الاستدعاء التالي. لكن هذا الاختبار يستدعي أيضاً `MukhbiriMigrationBackupPlugin.writeExclusiveDurable`، وهي طريقة قديمة مستقلة تعتمد على File paths و`TestFaults` و`NativeRenameNoReplace`. لا يكفي تبديل الجسر في الاختبار وحده.
- `MigrationBackupFilesystemInstrumentedTest` يستعمل `MukhbiriMigrationBackupPlugin.writeExclusiveDurable` و`syncDirectory` و`TestFaults` في اختبارات النشر والتصادم وفشل fsync/close.
- `MigrationBackupFileOpsProbeTest` يعتمد على واجهات fault hooks في `NativeDirectoryOps` لاختبارات short-write وEINTR وclose وfstat وOOM.
- `MigrationBackupEnvelopeValidationInstrumentedTest` لا يحتوي استدعاءات مباشرة إلى الجسرين أو hooks التي جرى البحث عنها.
- `MigrationBackupPluginReadClassificationTest` لا يحتوي استدعاءات إلى الجسرين أو hooks؛ يحتوي helpers محلية للاختبار فقط.

### اكتشاف إضافي يمنع الحذف المبكر
- بجانب المسار الجديد `writeExclusiveDurableAndReadBack` المعتمد على dirfd، ما زالت نسخة قديمة `writeExclusiveDurable` موجودة في ملف Plugin داخل main source set.
- النسخة القديمة تفتح temp والهدف بمسارات مطلقة عبر `Os.open` و`File`، وتستخدم `NativeRenameNoReplace` للنشر، ثم `syncDirectory` وقراءة path-based.
- يوجد أيضاً صنف داخلي `TestFaults` في Plugin الرئيسي، مع عدادات descriptors وحقن fsync/close/short-write، وhook لتبديل مسار المجلد بعد فتحه.
- لذلك فصل JNI وحده لن يحقق الهدف؛ يجب أولاً نقل تغطية اختبارات هذه الطريقة القديمة إلى `writeExclusiveDurableAndReadBack` أو إلى helpers اختبارية مبنية على NativeDirectoryOps، ثم إزالة الطريقة القديمة و`TestFaults` و`syncDirectory` path-based بعد إثبات عدم وجود مراجع.

### قرار التنفيذ الآمن
1. الإبقاء على كل الجسور الحالية إلى أن تنتهي عملية نقل الاختبارات.
2. نقل اختبارات النشر/التصادم/التسابق إلى عمليات dirfd-relative مع الحفاظ على فحص EEXIST وبقاء المصدر والهدف والبايتات.
3. إعادة بناء اختبارات fault injection حول واجهة اختبار صريحة لا تكون جزءاً من NativeDirectoryOps التشغيلية أو من Release.
4. فصل Java test bridge وC test symbols عن Release target، ثم إضافة فحص آلي يرفض وجود أسماء JNI القديمة أو رموز fault hooks في APK/ELF Release.
5. بعد كل تغيير، فحص جميع المراجع على الفرع، ثم تشغيل CI مرة واحدة على commit النهائي وعدم تكرار تشغيلات commits السابقة.

### حدود هذه المراجعة
- هذه مراجعة اعتماديات وتصميم نقل فقط؛ لم تتغير ملفات Java/C/CMake/Gradle أو سلوك التخزين في هذا القسم.
- لا تغيير في المصدر الخاص أو Keystore أو alias أو تنسيق النسخ الاحتياطي أو manifest أو مسار النشر.
- لا حذف للجسر القديم، ولا دمج، ولا نشر.


## القسم 91 — نقل أول اختبارات rename إلى dirfd (14 ديسمبر 2026)

### التغييرات
- commit `8828999008e86c66f027a23a8359ad2f5cfd02d9`: حُوّلت حالات الاختبار الأربع في `MigrationBackupDirectoryProbeTest` من `NativeRenameNoReplace` ذي المسارات المطلقة إلى `NativeDirectoryOps.DirectoryHandle.renameNoReplace`.
- أضيف helper يفتح trusted directory handle جديداً لكل عملية rename، ويحوّل `NativeErrnoException` إلى errno موجب لأغراض Assertions القديمة.
- في اختبار السباق، كل متنافس يفتح handle مستقلاً؛ وهذا يحافظ على تزامن syscall ولا يضع المتنافسين خلف synchronized lock واحد.
- commit `b3e4ea3dceec25d005eee3b91362a43d7a8163ce`: حُوّل اختبار حقن EIO في `MigrationBackupFaultInjectionTest` إلى `setDirectoryFaultsForTest` ثم استدعاء `writeExclusiveDurableAndReadBack`. ويتحقق الاختبار من حفظ errno، تنظيف الملف المؤقت، ثم نجاح عملية نشر تالية بعد استهلاك الحقن لمرة واحدة.

### فحص الاعتماديات بعد النقل
- لم تعد `MigrationBackupDirectoryProbeTest` تحتوي أي مرجع إلى `NativeRenameNoReplace`.
- لم يعد اختبار حقن rename المحدد في `MigrationBackupFaultInjectionTest` يستخدم الجسر القديم.
- لا يزال الجسر القديم موجوداً عمداً في main source set وC، ولا يزال `MigrationBackupFaultInjectionTest` و`MigrationBackupFilesystemInstrumentedTest` يحتويان حالات أخرى تعتمد على `writeExclusiveDurable` القديمة و`TestFaults`. لذلك لم يحن وقت حذف الجسر أو hooks.

### CI
- أحدث تشغيل على commit الاختبارين: Run **49253224106**، workflow Android migration backup native compile and instrumentation، run number **171**.
- Job **151528279022** كان جارياً عند توثيق هذا القسم؛ خطوة تثبيت Android API 35 قيد التنفيذ، ولم تكن نتيجة تجميع/Instrumentation النهائية متاحة بعد.
- لا نعتبر هذا التغيير ناجحاً حتى تنتهي خطوات assembleDebug وELF verification وAndroid Instrumentation بنجاح.

### الحدود
- التغيير على فرع التحقق العام فقط.
- لا تغيير في التطبيق الخاص أو Keystore أو تنسيق/مفاتيح النسخ الاحتياطية أو مسار الإصدار أو manifest.
- لا حذف للجسر القديم، ولا دمج، ولا نشر.


## القسم 92 — توسيع نقل اختبارات النشر إلى المسار descriptor-relative (14 ديسمبر 2026)

### التغيير الجديد
- commit: `6144b743246312d54aac84b522a329e707ea7a81`.
- في `MigrationBackupFilesystemInstrumentedTest` نُقلت تغطية النشر الكامل المتزامن لمتنافسين، والنشر العادي، ورفض تكرار operationId من `writeExclusiveDurable` القديمة إلى `writeExclusiveDurableAndReadBack`.
- اختبار التسابق يبقي عمليتي النشر مستقلتين، ويختبر read-back لكل متنافس ناجح مع تصفير مصفوفة القراءة بعد استعمالها.
- اختبار التكرار أصبح يتحقق صراحة من `NativeErrnoException.errno == EEXIST`، ومن بقاء الملف الأصلي كما هو، ومن تنظيف temp بعد الفشل.
- بقيت اختبارات short-write وfsync وclose وdirectory-fsync وread-back وdirectory replacement في المسار القديم؛ لم يتم حذف `TestFaults` أو `writeExclusiveDurable`.

### وضع التحقق
- Run **49253224106** (run number 171) أُطلق على commit السابق `b3e4ea3`، وليس على commit `6144b74` الذي أضاف تحويل اختبارات النشر الكاملة.
- عند إعادة الفحص بقي Job **151528279022** في حالة `in_progress` عند خطوة تجميع Java/native؛ لم تظهر نتيجة assembleDebug أو ELF أو Instrumentation. محاولة جلب log الخاص بالـ job أعادت 404، لذلك لا نستنتج منها فشلاً أو نجاحاً.
- الاستعلام عن push workflow runs للـ commit `6144b74` لم يعرض تشغيلًا جديداً في لحظة الفحص. لذلك لا توجد حتى الآن نتيجة CI تغطي أحدث تغيير، ويجب عدم احتساب Run 171 كتحقق له.
- لا نكرر تشغيلات commits السابقة؛ يلزم التأكد من وصول أحدث HEAD إلى workflow أو استخدام مسار تشغيل مسموح متاح في المستودع قبل قبول الاختبارات.

### النطاق والقيود
- لم تتغير ملفات التطبيق الخاص، ولا Keystore أو alias أو تنسيق النسخ الاحتياطية أو manifest أو مسار النشر.
- لم يُحذف الجسر القديم أو رموز fault injection.
- لا دمج ولا إصدار ولا نشر.


## القسم 93 — تصحيح نوع استثناء سباق النشر وإعادة التحقق (14 ديسمبر 2026)

### نتيجة Run 172
- Run **49253573358** على commit `6144b743246312d54aac84b522a329e707ea7a81` انتهى بالفشل في Android Instrumentation فقط.
- نجحت قبله خطوات تجميع Java/native، وإنشاء Debug APK، وفحص المكتبات الأصلية ومعماريات ABI الأربع، وتهيئة المحاكي.
- سجل الاختبار أظهر فشل `concurrentFullPublicationForSameOperationHasOneWinner` بسبب `NativeErrnoException` مع `errno=17` (EEXIST). هذا هو رفض التصادم المتوقع من renameat2، لكن فرعي الاختبار كانا لا يزالان يمسكان `android.system.ErrnoException` القديمة؛ لذلك سُجل التصادم المتوقع كخطأ غير متوقع.
- لا يوجد في هذا السجل دليل على أن عملية النشر استبدلت الملف أو أن syscall أعادت errno غير متوقع.

### الإصلاح
- commit: `d1efab8030b762f95f7485477d4e7bb3d288d370`.
- في كلا المتنافسين داخل الاختبار، استُبدل catch القديم بـ `NativeErrnoException`، وأصبح فحص `EEXIST` عبر `errno()`.
- لم تتغير آلية النشر أو كود الإنتاج أو شروط السباق؛ التعديل يطابق نوع الاستثناء الفعلي للواجهة descriptor-relative.

### التحقق الجديد
- Run **49257262576**، رقم **173**، مرتبط مباشرةً بـ commit `d1efab8`.
- عند تدوين هذا القسم كان Job `compile-android-plugin` لا يزال `in_progress` في إعداد Gradle؛ لم تبدأ بعد خطوات التجميع أو Instrumentation.
- النتيجة النهائية غير متاحة بعد، ولا يجوز اعتبار تصحيح الاختبار ناجحاً قبل اكتمال Android Instrumentation.

### العمل المتبقي
- لم يتم بعد نقل اختبارات FaultInjection التي تعتمد على `MukhbiriMigrationBackupPlugin.TestFaults` و`writeExclusiveDurable` القديمة.
- لا تزال واجهات JNI القديمة وhooks الاختبار في main source set، ولم يحدث فصل CMake/Java إلى production وtest-only.
- لا Release build ولا DEX/ELF scan خاص بـ Release حتى الآن.
- لا تعديل للمصدر الخاص أو مفاتيح Keystore أو manifest أو إصدار التطبيق، ولا دمج أو نشر.


## القسم 94 — نجاح اختبار السباق وتحويل حقن فشل القراءة إلى dirfd (14 ديسمبر 2026)

### نتيجة Run 173
- Run **49257262576** على commit `d1efab8030b762f95f7485477d4e7bb3d288d370` اكتمل بنجاح.
- كل الخطوات نجحت: إعداد Java/Gradle، تثبيت Android API 35، تجميع Java وnative، Debug APK، فحص ELF/ABI الأربع، تهيئة KVM، وAndroid filesystem instrumentation.
- هذا يؤكد إصلاح catch `NativeErrnoException` في اختبار التنافس على commit `d1efab8`؛ لا نعيد الاختبارات على هذا commit.

### تعديل الاختبارات التالي
- commit: `81a44ae8bcffc1fe79c2ebed68e77ba280b476ca`.
- في `MigrationBackupFaultInjectionTest` استُبدل حقن `TestFaults.Point.READ_BACK` في اختبارَي فشل read-back وفشل read-back مع directory-close بفشل إغلاق واصف القراءة من خلال `NativeDirectoryOps.setReadCloseErrnoForTest(EIO)`.
- تم تحديث assertion للخطأ الأساسي ليطابق `close read fd failed`، مع الحفاظ على اختبار أن فشل إغلاق المجلد يظهر كـ suppressed error ولا يحجب خطأ القراءة الأساسي.
- أضيف تصفير hooks الخاصة بإغلاق القراءة وتخصيص الذاكرة في setUp/tearDown حتى لا تتسرب حالة fault بين الاختبارات.
- هذا نقل جزئي لحقن القراءة إلى NativeDirectoryOps؛ لم تتم إزالة `TestFaults` بعد، لأن اختبارات تهيئة مجلد النسخ الاحتياطية ومسار النشر القديم لا تزال تعتمد عليه.

### CI لهذا التعديل
- Run **49258737169**، رقم **174**، مرتبط مباشرةً بـ commit `81a44ae`.
- عند تحديث هذه المذكرة كان التشغيل `in_progress`؛ لم يتم اعتماد التغيير بعد حتى تنجح جميع خطوات Instrumentation.

### النطاق المتبقي
- ما زالت اختبارات `syncDirectory` و`ensureBackupDirectory` في FilesystemInstrumentedTest تستخدم `TestFaults` القديم.
- ما زالت اختبارات النشر القديمة في FaultInjectionTest وطرق `writeExclusiveDurable` و`syncDirectory` وJNI `NativeRenameNoReplace` في main source set.
- ما زالت hooks الاختبارية في `NativeDirectoryOps` وC ضمن المكتبة الحالية؛ فصل production/test-only وRelease scan لم ينفذا.
- لم يتغير المستودع الخاص أو الإصدار أو Keystore أو manifest، ولا يوجد دمج أو نشر.


## القسم 95 — اعتماد Run 174 وجرد الاعتماديات القديمة (14 ديسمبر 2026)

### نتيجة التحقق
- Run **49258737169**، رقم **174**، مرتبط مباشرةً بـ commit `81a44ae8bcffc1fe79c2ebed68e77ba280b476ca`.
- أُعيد فحص Jobs بعد اكتمال التشغيل: Job `compile-android-plugin` انتهى `completed / success`.
- نجحت جميع الخطوات، بما فيها Java/Gradle وAndroid API 35 وتجميع Java/native وDebug APK وفحص ELF والمعماريات الأربع وتهيئة KVM وAndroid filesystem instrumentation.
- لا نعيد تشغيل هذا commit؛ نتيجة Run 174 تغطي تعديل نقل حقن read-close fault إلى NativeDirectoryOps.

### الجرد الفعلي بعد نجاح التشغيل
- في `MigrationBackupFaultInjectionTest` بقيت حالات النشر القديمة التالية مرتبطة بـ `MukhbiriMigrationBackupPlugin.writeExclusiveDurable` و`TestFaults`: حقن FILE_FSYNC وFILE_CLOSE وDIRECTORY_FSYNC، والكتابة الجزئية short-write، وzero-progress write، ورفض استبدال الهدف. حالات READ_BACK المنقولة في commit `81a44ae` تستخدم NativeDirectoryOps.
- في `MigrationBackupFilesystemInstrumentedTest` بقيت اختبارات `syncDirectorySurfacesDirectoryFsyncFailure` و`syncDirectorySurfacesDirectoryCloseFailure` و`syncDirectoryKeepsFsyncFailurePrimaryWhenCloseAlsoFails` مرتبطة بالمسار القديم. كما بقيت نقاط حقن DIRECTORY_FSYNC داخل حالات ensureBackupDirectory.
- واجهة `NativeDirectoryOps` في main source ما زالت تعرض دوال اختبارية مثل `setReadCloseErrnoForTest` و`setFileFaultsForTest` و`setDirectoryFaultsForTest` وعدادات handles؛ هذه ليست معزولة عن Release بعد.
- `MukhbiriMigrationBackupPlugin` ما زال يحتوي `TestFaults` و`writeExclusiveDurable` و`syncDirectory` path-based، إضافة إلى hook تبديل مسار المجلد. لا يجوز حذفها قبل نقل كل الاختبارات والمراجع.
- `NativeRenameNoReplace.java` وJNI exports الخاصة به ما زالت موجودة في main/C، رغم أن `MigrationBackupDirectoryProbeTest` لم يعد يعتمد عليها. يجب حذفها فقط بعد إثبات انعدام المراجع المتبقية.
- `CMakeLists.txt` ما زال يبني `renameat2_probe.c` كـ shared library واحدة؛ لم يتم بعد فصل رموز الإنتاج عن test hooks.

### قرار الخطوة التالية
1. استكمال نقل اختبارات النشر القديمة إلى `writeExclusiveDurableAndReadBack` مع حقن أعطال descriptor-relative صريح، أو حذف اختبار قديم فقط إذا ثبت أنه مكرر ومغطى باختبار أقوى.
2. نقل اختبارات directory-fsync/close وensureBackupDirectory إلى DirectoryHandle مع المحافظة على اختبار primary/suppressed failure وعدّادات إغلاق handles.
3. إعادة جرد كل المراجع بعد النقل، ثم فصل Java test bridge وC test symbols عن production Release target.
4. إضافة Release build وفحص DEX/ELF للتأكد من غياب الجسر القديم ورموز fault injection من المنتج النهائي.

### الحدود
- هذا القسم يوثق نتيجة Run 174 والجرد فقط؛ لم تُعدّل ملفات Java أو C أو CMake في هذه الخطوة.
- التغيير محصور في فرع التحقق العام `validation/daily-report-ledger-2026-12-11`.
- لا تغيير في المستودع الخاص أو Keystore/alias أو تنسيق النسخ الاحتياطي أو manifest أو مسار النشر. لا دمج ولا إصدار ولا نشر.


## القسم 96 — نقل اختبارات النشر ومزامنة المجلد إلى dirfd (14 ديسمبر 2026)

### التغييرات على فرع التحقق
- commit `932f1df61b0d445838c8f28a44e5374c4f15ab45`: نُقلت اختبارات النشر الفعلية التي كانت تستخدم `writeExclusiveDurable` و`TestFaults` إلى `writeExclusiveDurableAndReadBack` وحقن الأعطال في `NativeDirectoryOps`.
- يشمل النقل فشل file fsync، وفشل file close، وفشل directory fsync بعد النشر، والكتابة الجزئية، وفشل الكتابة قبل النشر، ورفض استبدال هدف موجود مع إثبات `EEXIST` وبقاء المحتوى الأصلي. أُبقي اختبار read-back على حقن إغلاق واصف القراءة الذي سبق نقله في commit `81a44ae`.
- commit `a7f30d2a378d5fe10c875db1af68e49a136ea0e6`: عُدلت `syncDirectory(File)` لتفتح `NativeDirectoryOps.DirectoryHandle` وتنفذ fsync/close على descriptor مثبت، مع دلالات try-with-resources لحفظ الخطأ الأساسي وإلحاق خطأ الإغلاق كـ suppressed.
- commit `2bda956461484bd623b5b21ade8ef0768fe57872`: نُقلت اختبارات fsync/close/combined-failure في `MigrationBackupFilesystemInstrumentedTest` إلى hooks NativeDirectoryOps وعدادات directory handles. كما نُقلت محاولتا فشل fsync في اختبار إعادة محاولة `ensureBackupDirectory` إلى حقن native one-shot. أضيف تصفير hooks في setUp/tearDown.

### فحص المراجع بعد التغيير
- لا توجد في `MigrationBackupFaultInjectionTest` استدعاءات إلى `writeExclusiveDurable(` القديمة، ولا استخدامات فعلية لعدادات/حقن `TestFaults` الخاصة بمسار النشر.
- في `MigrationBackupFilesystemInstrumentedTest` بقيت استدعاءات `syncDirectory` الثلاثة عمداً لأنها تختبر الآن التنفيذ الجديد المعتمد على dirfd؛ لا توجد فيها بعد حالات حقن directory-fsync القديمة.
- بقيت `writeExclusiveDurable` القديمة في Plugin main source، لكن لم تعد اختبارات النشر الحالية تستدعيها حسب فحص الملف. لم تُحذف بعد؛ يلزم فحص كل مراجع المشروع والجسر القديم قبل الإزالة.
- ما زالت `TestFaults` ونداء `beforeReadBack` موجودة في Plugin، كما بقي hook تبديل مسار المجلد في main source. لم يتم بعد عزلها إلى test-only.

### CI — حالة غير نهائية عند تدوين القسم
- Run **49263612114**، رقم **175**، يغطي commit `932f1df`: إعداد Java/Gradle وAndroid API 35 وتجميع Java/native نجحت؛ assembleDebug كان جارياً. لم تكن نتيجة ELF/ABI أو Instrumentation النهائية متاحة بعد.
- Run **49263766793**، رقم **176**، يغطي commit `a7f30d2`: كان التجميع جارياً بعد نجاح إعداد Java/Gradle وCapacitor.
- Run **49263828505**، رقم **177**، يغطي أحدث commit `2bda956` وجميع تغييرات هذه المجموعة: كان تثبيت Android API 35 compile platform جارياً؛ لم تبدأ بعد خطوات التجميع أو Instrumentation.
- التشغيل المرجعي لقبول هذه المجموعة هو Run 177 لأنه مربوط بأحدث HEAD ويحتوي التغييرات الثلاثة. لا تُعد تشغيلات commits الوسيطة مرة أخرى، ولا يُعلن نجاح المجموعة قبل نجاح assembleDebug وELF/ABI وAndroid filesystem instrumentation.

### الخطوة التالية
1. متابعة Run 177 إلى نتيجة نهائية، وقراءة سجل الخطوة الأولى الفاشلة إن ظهرت.
2. إذا نجح، جرد كل مراجع `writeExclusiveDurable` و`TestFaults` و`NativeRenameNoReplace` وJNI exports وdirectory path hooks على الفرع، ثم إزالة القديم فقط بعد إثبات عدم وجود مستهلكين.
3. فصل Java test bridge وC test symbols عن production target، وإضافة Release build وفحص DEX/ELF لغياب hooks والجسر القديم.

### الحدود
- جميع التغييرات في مستودع التحقق العام `yasser3381/mukhbiri-build` وعلى الفرع `validation/daily-report-ledger-2026-12-11` فقط.
- لا تعديل في المستودع الخاص أو Keystore/alias أو تنسيق النسخ الاحتياطي أو manifest أو إصدار التطبيق. لا دمج ولا إصدار ولا نشر.


## القسم 97 — إصلاح تكرار تعريف اختبارات Android بعد Run 177 (14 ديسمبر 2026)

### نتيجة Run 177
- Run **49263828505**، رقم **177**، على commit `2bda956461484bd623b5b21ade8ef0768fe57872` انتهى بالفشل.
- نجحت خطوات إعداد Java/Gradle وCapacitor وAndroid API 35، وتجميع Java/native الأساسي، وبناء Debug APK، وفحص ELF/ABI للمكتبات الأربع، وتهيئة KVM.
- فشل compile لاختبارات Android قبل تشغيل الاختبارات فعلياً، بسبب تعريفين مكررين في `MigrationBackupFaultInjectionTest.java`:
  - `integratedFileFsyncFailureCleansTempAndClosesDescriptors()` عند السطر 376، وكان تعريف سابق موجوداً عند السطر 125.
  - `integratedPublicationNeverReplacesExistingTarget()` عند السطر 451، وكان تعريف سابق موجوداً عند السطر 239.
- لم يكن هذا فشل assertion أو خللاً مثبتاً في منطق النسخ الاحتياطي؛ كانت المشكلة compile-time duplicate method definitions.

### الإصلاح المنفذ
- أزيل التعريف الثاني فقط لكل من الدالتين من ملف الاختبار، مع الإبقاء على التعريفين الأولين.
- احتُفظ بنسخة اختبار عدم الاستبدال الأقوى التي تتحقق صراحة من `NativeErrnoException` وerrno `EEXIST` ومن بقاء bytes الهدف الأصلي.
- تم التحقق برمجياً قبل الحفظ من وجود تعريف واحد فقط لكل دالة ومن بقاء تحقق EEXIST.
- commit الإصلاح: `329511765b3a35af2fd9ae85edd05905e06f89a0`.
- content SHA بعد التحديث: `53e8eebf09e0fc6a3d07f2d027dfd45d499c9fbd`.

### حالة CI بعد الإصلاح
- فحص تشغيلات push المرتبطة بالـ commit الجديد أعاد قائمة فارغة وقت التحقق؛ لا يوجد Run جديد موثق بعد.
- لذلك الإصلاح محفوظ على فرع التحقق، لكنه **غير متحقق عبر CI بعد**. لا يُعاد تشغيل Run 177، ولا يُعلن نجاح المجموعة حتى ينجح compile والـ instrumentation في تشغيل مرتبط بالـ commit الجديد.

### الخطوة التالية
1. التحقق من ظهور CI جديد على commit `3295117`؛ إن لم يظهر تلقائياً، مراجعة إعدادات trigger المتاحة دون تعديل workflow أو إطلاق نشر.
2. بعد ظهور التشغيل، متابعة كل الخطوات حتى نتيجة Android filesystem instrumentation النهائية.
3. عند النجاح، متابعة جرد المراجع القديمة وفصل test hooks عن Release كما هو محدد في القسم 96.

### المتبقي حتى النشر
- لا يزال العمل في مرحلة التحقق المعزول على المستودع العام. لم تبدأ مطابقة التغييرات مع المصدر الخاص، ولا بناء إصدار إنتاجي أو اختبار تحديث 2.0.39، ولا إعداد/تنفيذ نشر.
- الإصدار المثبت المعروف ما زال **2.0.39** وفق آخر manifest موثق. لا يوجد حالياً إصدار أحدث جاهز للتثبيت.
- لا دمج، لا تغيير في `main`، لا تعديل في Keystore/alias أو تنسيق النسخ الاحتياطي أو manifest أو release workflow.


## القسم 98 — بدء التحقق بعد إصلاح التكرار (14 ديسمبر 2026)

- بعد commit إصلاح الاختبار `329511765b3a35af2fd9ae85edd05905e06f89a0` ظهر تشغيل CI جديد تلقائياً: Run **49265762012**، رقم **178**، Workflow: Android migration backup native compile and instrumentation.
- عند آخر فحص: Job `compile-android-plugin` قيد التنفيذ؛ إعداد Java وGradle وCapacitor اكتمل، وتثبيت Android API 35 كان جارياً. لم يبدأ compile بعد، وبقية build/ELF/ABI/KVM/instrumentation كانت pending.
- أُعيد جلب ملف الاختبار من الفرع وتأكد وجود تعريف واحد فقط لكل من الدالتين المكررتين، مع بقاء تحقق `EEXIST` الصريح.
- القسم 97 يصف الحالة السابقة لظهور Run 178؛ هذا القسم هو التحديث الزمني الأحدث. لا يُعلن نجاح الإصلاح حتى يكتمل Run 178، وبالأخص Android filesystem instrumentation.
- المتبقي حتى النشر لم يتغير: لا تزال مطابقة المصدر الخاص، Release build، فحوص المنتج النهائي، اختبار التحديث من 2.0.39، ومراحل الإصدار والنشر غير منجزة. لا دمج أو نشر.


## القسم 99 — نجاح Run 178 وإزالة مسار النشر القديم (14 ديسمبر 2026)

### نتيجة Run 178
- Run **49265762012**، رقم **178**، على commit `329511765b3a35af2fd9ae85edd05905e06f89a0`: **نجاح كامل**.
- نجح تجميع Java/native، و`assembleDebug`، وفحص المكتبات الأصلية وELF للمعماريات الأربع:
  - arm64-v8a / AArch64
  - armeabi-v7a / ARM
  - x86
  - x86_64
- Android filesystem instrumentation: **73 اختباراً بدأت وانتهت بنجاح**، ثم `BUILD SUCCESSFUL`.
- هذا يثبت إصلاح تكرار الاختبارات على commit 3295117 في Debug harness؛ ولا يثبت بعد فصل رموز الاختبار من Release.

### جرد المراجع وإزالة القديم
- فُحصت ملفات Plugin وNativeDirectoryOps وNativeRenameNoReplace وC وCMake وملفات Android instrumentation المعنية على فرع التحقق.
- تبيّن أن `writeExclusiveDurable(File,...)` القديمة لا يستدعيها مسار النشر الحالي أو الاختبارات بعد النقل؛ كانت محصورة في تعريفها الداخلي.
- تبيّن أن `NativeRenameNoReplace` وJNI exports التابعة له لم تعد لها مستهلكات بعد اعتماد `NativeDirectoryOps.DirectoryHandle.renameNoReplace`.
- تبيّن أن `TestFaults` القديمة لم تعد مستخدمة في الاختبارات إلا عبر clear قديم في setup/teardown، وأن مسار القراءة الجديد يحقن فشل read-close عبر NativeDirectoryOps.
- في commit واحد على فرع التحقق فقط، أزيل:
  - صنف `TestFaults` القديم ونداء `beforeReadBack` المرتبط به.
  - المسار القديم `writeExclusiveDurable` path-based.
  - ملف `NativeRenameNoReplace.java`.
  - JNI exports path-based القديمة وatomic state الخاص بها من C.
  - استدعاءات `TestFaults.clear()` المتبقية من اختبار filesystem.
- commit: `72944507cd457d38e798e785b12a9273136b6eb8`.
- أُعيد جلب الملفات بعد الحفظ وتأكد غياب المراجع القديمة من Plugin وC واختبار filesystem، وتأكد أن ملف NativeRenameNoReplace غير موجود.

### CI بعد التغيير
- Run **49270086770**، رقم **179**: Android native compile/instrumentation، قيد التنفيذ عند التوثيق.
- Run **49270086778**، رقم **40**: directory filesystem probe، قيد التنفيذ عند التوثيق.
- لم تُعلن إزالة المسار القديم مقبولة بعد؛ يجب انتظار نجاح التشغيلين، وخاصة Instrumentation وdirectory probe.

### ما لا يزال قائماً
- `NativeDirectoryOps` ما زال يحتوي test hooks وJNI setters في main source.
- `directoryOpenedHookForTest` ما زال في Plugin main source.
- `CMakeLists.txt` ما زال يبني C source واحداً في shared library واحدة، ولم يُفصل production عن test-only target.
- لم يُبنَ Release بعد، ولم يُفحص DEX/ELF لغياب test hooks.
- لم تبدأ مطابقة source الخاص أو إعداد إصدار إنتاجي.

### المتبقي حتى النشر
- الإصدار المعروف ما زال **2.0.39**؛ لا يوجد إصدار أحدث جاهز للتثبيت.
- ما زالت خطوات عزل test hooks، فصل CMake targets، Release build وفحص DEX/ELF، مطابقة المصدر الخاص، اختبار التحديث، ثم تجهيز الإصدار والنشر غير منجزة.
- لا تعديل في المستودع الخاص أو `main` أو Keystore/alias أو format أو manifest أو release workflow. لا دمج ولا نشر.

## القسم 100 — تصحيح بقايا التنظيف والتحقق بعد فشل Run 179 وRun 40 (14 ديسمبر 2026)

### نتائج التشغيلين على commit 72944507

- Run **49270086770**، رقم **179**، فشل قبل بناء APK أو تشغيل Android instrumentation.
- سبب الفشل مثبت في سجل Clang: الملف `renameat2_probe.c` احتوى بعد حذف JNI القديم على سطرين يتيمين `JNIEXPORT void JNICALL` و`JNIEXPORT jint JNICALL` بلا تعريف دالة، ما أدى إلى أخطاء C عند السطر 30.
- Run **49270086778**، رقم **40**، وصل إلى compile لاختبارات Android ثم فشل في `MigrationBackupFaultInjectionTest.java` بسبب استدعاءين متبقيين لـ `MukhbiriMigrationBackupPlugin.TestFaults.clear()` في setup وteardown بعد حذف الصنف.
- لذلك لا يُصنف الفشلان كخلل في منطق النسخ الاحتياطي أو كفشل assertions؛ هما بقايا compile-time نتجت عن إزالة المسار القديم دون تنظيف كل المراجع.

### الإصلاحات المحفوظة

1. commit `d8cd17fefb49aef2f14c30a74a70fbadba37bc4e`:
   - أزيلت فقط بقايا التصريحات JNI اليتيمة من C، مع الإبقاء على الدوال الأصلية التابعة لـ `NativeDirectoryOps`.
   - commit هذا التغيير أطلق تلقائياً Run **49271520738** رقم **180** وRun **49271520591** رقم **41**.
2. commit `9fce7755fbf4c5b18464917bc55315903b930505`:
   - أزيل استدعاءا `TestFaults.clear()` من `MigrationBackupFaultInjectionTest`؛ تبقى إعادة ضبط جميع hooks الفعلية الموجودة في `NativeDirectoryOps`.
   - هذا commit أطلق Run **49271530209** رقم **181**.

### جرد المراجع بعد الإصلاح

- أُعيد جلب شجرة commit `9fce7755` وفُحصت الملفات المصدرية الـ12 ضمن harness الخاص بـ Android migration backup (Java وC وملفات البناء).
- لم تظهر أي مراجع متبقية إلى:
  - `TestFaults`
  - `NativeRenameNoReplace`
  - `writeExclusiveDurable(` القديمة
  - `beforeReadBack`
- ما زال `directoryOpenedHookForTest` موجوداً في Plugin main source، وما زالت test hooks وJNI setters في `NativeDirectoryOps` وC ضمن main source؛ هذه ليست بقايا المسار القديم، بل فجوة العزل التالية التي لم تُعالج بعد.

### حالة CI عند آخر فحص

- Run **49271520738** رقم **180**: compile Android قيد التنفيذ.
- Run **49271520591** رقم **41**: directory filesystem probe قيد التنفيذ.
- Run **49271530209** رقم **181**: compile Android قيد التنفيذ على commit الأحدث `9fce7755`.
- لم تُسجل نتيجة نهائية لأي من هذه التشغيلات عند آخر فحص؛ لا يُعلن نجاح التنظيف ولا تُكرر الاختبارات على commit نفسه. يلزم انتظار Run 180 و41 للتحقق من تعديل C، وRun 181 للتحقق من إزالة مراجع الاختبار.

### الخطوة التالية

1. متابعة Runs 180 و41 و181 حتى نتائجها النهائية.
2. عند أي فشل، قراءة سجل الخطوة الفاشلة وتحديد السبب قبل تعديل أي ملف؛ لا إعادة تشغيل عمياء.
3. بعد نجاحها، بدء عزل hooks في test-only source/target، بما يشمل `directoryOpenedHookForTest`، ثم فصل CMake production/test targets.
4. بناء Release وفحص DEX/ELF لإثبات غياب test hooks من المنتج النهائي.

### المتبقي حتى النشر

- لا يزال العمل في التحقق المعزول العام. لم تبدأ مطابقة التغييرات مع المستودع الخاص، ولم يُبنَ Release، ولم يُجرَ فحص DEX/ELF النهائي، ولم يُختبر التحديث من 2.0.39، ولم يُجهز إصدار أو نشر.
- الإصدار المعروف ما زال **2.0.39**؛ لا يوجد إصدار أحدث مثبت وجاهز للتثبيت.
- لا تغيير في المستودع الخاص أو `main` أو Keystore/alias أو تنسيق النسخ الاحتياطي أو manifest أو release workflow. لا دمج ولا نشر.

## القسم 101 — نجاح Android Run 181 وإصلاح trigger لاختبار الدليل المستقل (14 ديسمبر 2026)

### نتيجة Run 181

- Run **49271530209**، رقم **181**، على commit `9fce7755fbf4c5b18464917bc55315903b930505`: **نجاح كامل**.
- نجحت جميع الخطوات: Java/Gradle/Capacitor/Android API 35، تجميع Java وC، بناء Debug APK، فحص ELF والمكتبات الأصلية للـ ABIs الأربع، KVM، وتشغيل Android filesystem instrumentation.
- الاختبارات: **73 بدأت و73 انتهت بنجاح**، ونتيجة Gradle النهائية `BUILD SUCCESSFUL`.
- هذا يؤكد أن إزالة التصريحات JNI اليتيمة وحذف استدعاءي `TestFaults.clear()` أصلحا compile، وأن مجموعة Android instrumentation نجحت على commit 9fce775.
- Run 180 وRun 41 مرتبطان بالـ commit الأسبق `d8cd17f`، أي قبل commit حذف استدعاءي TestFaults؛ وفشلهما في compile الاختبارات لا ينقض نجاح Run 181 على commit الأحدث.

### إصلاح trigger لاختبار Directory Probe

- مراجعة workflow `.github/workflows/android-migration-backup-directory-probe.yml` أظهرت أن `paths` لم تتضمن `MigrationBackupFaultInjectionTest.java`، مع أن Gradle يجمع ملفات androidTest المشتركة عند تنفيذ directory probe.
- أضيف مسار ملف الاختبار المشترك إلى قائمة triggers كي يُعاد تشغيل probe عند أي تعديل عليه، ولا يتكرر فشل compile بسبب ملف اختبار مشترك غير محدث.
- commit: `f6d641ef99b8afa3fb9a3504b04e2c0e2663df4e`.
- أُعيد جلب workflow بعد الحفظ وتأكد وجود المسار الجديد.
- التعديل أطلق تلقائياً Run **49273420386**، رقم **42**، لاختبار Directory filesystem probe على commit f6d641e.

### الحالة عند كتابة هذا القسم

- Run 181: نجاح نهائي موثق، 73/73.
- Run 42: بدأ بعد تعديل trigger، ولم تظهر نتيجته النهائية بعد.
- لا يُعاد Run 181 على commit نفسه، ولا تُعلن نتيجة Directory probe حتى ينتهي Run 42.

### المتبقي حتى النشر

- لا يزال يلزم نجاح Directory probe على أحدث التغييرات، ثم فصل test hooks من `NativeDirectoryOps` وPlugin وC إلى test-only sources/targets، وفصل CMake production/test targets.
- بعد ذلك يلزم Release build وفحص DEX/ELF لإثبات غياب test hooks، ثم مطابقة التغييرات مع المستودع الخاص، واختبار تحديث فعلي انطلاقاً من 2.0.39، ثم تجهيز إصدار ونشر بموافقة صريحة.
- الإصدار المعروف ما زال **2.0.39**؛ لا يوجد إصدار أحدث جاهز للتثبيت.
- لا تعديل في المستودع الخاص أو `main` أو Keystore/alias أو تنسيق النسخ الاحتياطي أو manifest أو release workflow. لا دمج ولا نشر.

## القسم 102 — جرد واجهات الاختبار وخطوة Directory Probe (14 ديسمبر 2026)

### حالة Run 42

- Run **49273420386**، رقم **42**، على commit `f6d641ef99b8afa3fb9a3504b04e2c0e2663df4e`.
- اكتملت بنجاح خطوات checkout وJava وGradle وCapacitor وتثبيت Android API 35 وإعداد KVM.
- خطوة `Run only the isolated directory filesystem probe` ما زالت `in_progress` عند آخر فحص؛ لم تصل نتيجة نهائية ولم يتوفر سجل مكتمل للخطوة.
- لا تُسجل نتيجة نجاح للـ probe حتى يكتمل Android emulator والاختبار.

### جرد واجهات الاختبار قبل فصلها

تمت مراجعة ملفات Java/C/CMake وملفات instrumentation ذات الصلة. اتضح أن فصل hooks ليس حذفاً بسيطاً من main source؛ الاختبارات الحالية تعتمد مباشرة على الواجهات التالية:

- `NativeDirectoryOps`: setters لإدخال أخطاء الكتابة وfsync والإغلاق والقراءة والتخصيص، وعدادات file/directory descriptors، وواجهات JNI المقابلة.
- `MukhbiriMigrationBackupPlugin`: hook `directoryOpenedHookForTest` المستخدم لاختبار تبديل مسار المجلد بعد تثبيت directory descriptor.
- `renameat2_probe.c`: دوال JNI الاختبارية وatomic fault state مدمجة مع عمليات descriptor-relative الأساسية.
- `MigrationBackupDirectoryProbeTest` و`MigrationBackupFilesystemInstrumentedTest` و`MigrationBackupFaultInjectionTest` تستدعي هذه الواجهات مباشرة.

### قرار التنفيذ لتجنب كسر التحقق

- لم تُحذف hooks من main source بعد؛ لأن نقلها دون إنشاء test-only bridge وربط native library منفصلة سيكسر الاختبارات أو يترك JNI symbols غير متطابقة.
- لا يجوز الاكتفاء بإخفاء setters مع إبقاء fault state وJNI exports في مكتبة الإنتاج؛ المطلوب إثبات غيابها فعلياً من Release ELF وDEX.
- الخطوة الهندسية التالية يجب أن تكون فصلاً متزامناً: test-only Java bridge داخل androidTest، ومصدر C خاص للاختبار، وCMake target منفصل لا يُربط في production variant، ثم تحويل الاختبارات إلى bridge الجديد.
- يجب أن تبقى وظائف الإنتاج الأساسية (فتح المجلد والقراءة والكتابة والـ fsync والـ rename no-replace والإغلاق) في المكتبة الإنتاجية بلا fault injection أو test counters.

### المتبقي حتى النشر

- انتظار Run 42 حتى النتيجة النهائية.
- تنفيذ فصل hooks وCMake targets مع المحافظة على تغطية الاختبارات، ثم إعادة Android instrumentation وDirectory Probe على commits جديدة.
- بناء Release وفحص DEX/ELF للتأكد من خلو artifact من test hooks وlegacy JNI.
- مطابقة التغييرات مع المستودع الخاص، واختبار التحديث من 2.0.39، ثم تجهيز إصدار ونشر بعد موافقة صريحة.
- لا إصدار أحدث جاهز حالياً، ولم يتم تعديل المستودع الخاص أو `main` أو Keystore/alias أو manifest أو release workflow، ولا دمج أو نشر.

## القسم 103 — إغلاق Run 42 بنجاح (14 ديسمبر 2026)

- اكتمل Run **49273420386**، رقم **42**، على commit `f6d641ef99b8afa3fb9a3504b04e2c0e2663df4e`، بنتيجة **success**.
- اكتملت خطوات الإعداد وKVM وتشغيل Directory Probe. سجل التشغيل أكد:
  - Android instrumentation: **6/6** اختبارات انتهت.
  - `BUILD SUCCESSFUL`.
  - `PROBE_PASS`: إنشاء المجلد الحصري، سباق الإنشاء (فائز واحد)، file fsync، rename، مزامنة مجلدي السجل والجذر، ورفض الرابط الرمزي المعلّق.
  - `PROBE_EXTENDED_PASS`: رفض الحالات غير المكتملة، رفض المدخل غير المتوقع، حماية مكونات المسار من الروابط الرمزية، no-replace، وحالات الانقطاع المنطقية.
  - `DIR_FSYNC_EINTR_PASS`: إعادة المحاولة بعد EINTR وتحرير descriptor.
  - اجتاز اختبار رفض symlink/regular-file child وإغلاق directory handles مرة واحدة.
- ظهر تعثر ADB عابر في السجل قبل بدء الاختبارات، لكن إعادة تشغيل الاختبارات على المحاكي اكتملت بنجاح؛ لم يمنع النتيجة النهائية.
- هذا النجاح يثبت workflow Directory Probe المحدد فقط، ولا يثبت بعد فصل test hooks عن مكتبة الإنتاج أو نجاح Release scan.

### قرار العزل — لا تغييرات مصدرية قبل حسم نموذج الربط

المراجعة تبين أن fault injection الحالي يشارك atomic state داخل JNI المكتبة نفسها التي تنفذ عمليات الإنتاج. نقل JNI hooks إلى مكتبة مستقلة مع إبقاء state في نسخة C منفصلة لن يتحكم في state الذي تقرؤه مكتبة الإنتاج. لذلك يجب ألا ننفذ فصلاً شكلياً يترك الاختبارات خضراء دون أن تحقن الأعطال فعلياً.

قبل تعديل المصدر، يجب تحديد تصميم يحقق الشرطين معاً:
1. عمليات الإنتاج تُبنى في native target خالٍ من setters وfault counters وtest hooks.
2. اختبارات الأعطال تؤثر فعلياً في نقاط التنفيذ التي تختبرها، دون إعادة إدخال واجهات الاختبار في Release artifact.

الخيارات التي يلزم تقييمها في harness:
- استخدام build variant مخصص للاختبار يضم fault hooks، مع إثبات أن Release variant يستبعدها بالكامل؛ أو
- إدخال طبقة عمليات قابلة للاستبدال في Java test seam، بحيث تستخدم اختبارات protocol نموذجاً حتمياً، وتقتصر اختبارات native الفعلية على السلوك الحقيقي بلا ادعاء حقن أعطال داخل مكتبة الإنتاج.

لا يُختار أي خيار قبل فحص إعداد Gradle/AGP وملفات workflow وطريقة تحميل native library في Android instrumentation، ثم بناء تجربة صغيرة قابلة للإثبات. لا تُخفّض تغطية الاختبارات ولا تسمِّ اختبار النموذج اختباراً أصلياً.

### المتبقي حتى النشر

- Run 42 ناجح، لكن عزل hooks لم يبدأ بعد.
- حسم نموذج الفصل ثم تطبيقه في harness وإعادة الاختبارات المتأثرة.
- بناء Release وفحص DEX/ELF، ثم مطابقة المصدر الخاص واختبار التحديث من 2.0.39.
- تجهيز الإصدار والنشر بعد موافقة صريحة فقط؛ لا دمج ولا نشر حالياً.

## القسم 104 — توسيع مراقبة تغييرات harness وإعادة التحقق (14 ديسمبر 2026)

- بعد نجاح Run 42، راجعت trigger الخاص بـ Directory Probe واكتشفت أن paths كان يراقب بعض الملفات المحددة فقط؛ تغييرات Plugin أو CMake أو بقية ملفات instrumentation قد لا تطلق هذا الفحص.
- تم توسيع paths في `.github/workflows/android-migration-backup-directory-probe.yml` لتشمل:
  - جميع ملفات `app/src/androidTest/java/dz/mukhbiri/app/**`.
  - جميع ملفات `app/src/main/java/dz/mukhbiri/app/**`.
  - جميع ملفات `app/src/main/cpp/**`.
  - `app/build.gradle` وملفات Gradle الجذرية و`run-directory-probe.sh`.
  - ملف workflow نفسه.
- التغيير محفوظ على commit `ebed87bf6ba44e9d9cd577b828e0f9c87d8070a6`.
- بدأ تلقائياً Run **49274552001**، رقم **43**، على هذا commit للتحقق من workflow بعد توسيع trigger.
- عند آخر فحص: checkout وJava نجحا، Gradle setup جارٍ، وبقية الخطوات لم تبدأ بعد. لا توجد نتيجة نهائية لـ Run 43 حتى الآن.
- لا يغيّر هذا التعديل منطق التطبيق أو Native implementation؛ إنه يحسن ضمان إطلاق الفحص عند تغيير أي dependency داخل harness.

### الخطوة التالية

انتظار Run 43. إذا نجح، ننتقل إلى تجربة فصل معزولة صغيرة لتحديد طريقة صحيحة لعزل fault injection من Release دون فقد الاختبارات التي تتحقق من الأعطال الفعلية. لا تُجرى إعادة تصميم JNI/Gradle واسعة قبل إثبات طريقة الربط.

### المتبقي حتى النشر

Run 43، ثم فصل test hooks، وإعادة اختبارات instrumentation، وبناء Release وفحص DEX/ELF، ومطابقة المصدر الخاص، واختبار التحديث من 2.0.39، ثم الإصدار والنشر بعد الموافقة. لا يوجد نشر أو دمج حالياً.

## القسم 105 — إغلاق Run 43 ومراجعة مسار عزل الاختبارات (14 ديسمبر 2026)

- اكتمل Run **49274552001**، رقم **43**، على commit `ebed87bf6ba44e9d9cd577b828e0f9c87d8070a6` بنتيجة **success**.
- جميع خطوات المهمة اكتملت: checkout، Java، Gradle، تثبيت Capacitor Android، Android API 35، إعداد المحاكي، وتشغيل Directory Probe المعزول.
- هذا يؤكد أن توسيع `paths` في workflow لم يكسر تشغيل Directory Probe. لا يعني ذلك أن مجموعة fault-injection الكاملة شُغّلت في Run 43؛ أمر التشغيل يستهدف `MigrationBackupDirectoryProbeTest` فقط.

### نتائج فحص بنية Gradle وJNI واستهلاك الاختبارات

- إعداد harness يستخدم Android Gradle Plugin **8.6.1** وGradle **8.7**، وتطبيق Android واحداً دون تعريف buildTypes أو productFlavors مخصصين حالياً.
- `app/build.gradle` يربط CMake مباشرة بملف `app/src/main/cpp/CMakeLists.txt`، وCMake يبني مكتبة واحدة `migration_noreplace_probe` من `renameat2_probe.c`.
- `NativeDirectoryOps.java` موجود في `src/main` ويحمل المكتبة عبر `System.loadLibrary("migration_noreplace_probe")`. كما يحتوي في main source على setters وعدادات الاختبار التي تستدعي JNI.
- اختبارات instrumentation لا تستخدم واجهة اختبار منفصلة حالياً؛ عدة ملفات تستدعي هذه setters مباشرة، خصوصاً FaultInjectionTest وFileOpsProbeTest وFilesystemInstrumentedTest وDirectoryProbeTest.
- `MukhbiriMigrationBackupPlugin.java` يحتوي أيضاً على `directoryOpenedHookForTest` في main source، ويستهلكه اختبار fault injection.
- في C، لا تقتصر المشكلة على وجود JNI setter symbols؛ atomic fault state نفسه يُقرأ داخل مسارات عمليات الإنتاج في المكتبة نفسها. لذلك إنشاء مكتبة ثانية مستقلة للـ setters وحدها لن يحقن الأعطال في المكتبة الأصلية.
- فحص ملفات الاختبار يؤكد أن فصل الواجهات يتطلب تحديث مستهلكي الاختبارات مع الحفاظ على اختبارات native التي تختبر السلوك الحقيقي، وعدم تحويلها بصمت إلى اختبارات mock.

### القرار الهندسي الحالي

لم يُجرَ أي تعديل مصدري في هذه الخطوة. الخيار الذي يستحق تجربة محدودة أولاً هو build variant مخصص للاختبار مع ربط CMake صريح حسب variant، بحيث تبقى fault hooks في Debug/test artifact وتُستبعد من Release native وDEX. لكن هذا لم يُثبت بعد: يلزم التأكد عملياً من قيمة build configuration التي يمررها AGP إلى CMake، ومن أن الاختبارات تستمر في استدعاء نفس atomic state داخل مكتبة Debug التي تنفذ العمليات. يجب أن يثبت Release build غياب setters والـ counters والـ test hook، لا مجرد عدم استخدامها.

قبل اعتماد ذلك، يجب كذلك حسم طريقة إخراج `directoryOpenedHookForTest` من Plugin main source دون كسر الاختبار الذي يختبر فشل الإغلاق. لا تعديل على المستودع الخاص أو main أو release workflow، ولا دمج أو نشر.

### المتبقي حتى النشر

- Run 43 ناجح؛ لا حاجة لإعادته على commit نفسه.
- تنفيذ تجربة variant صغيرة قابلة للفحص، ثم إثبات أن Debug instrumentation يحقن الأعطال فعلياً وأن Release يستبعدها من Java/DEX وELF.
- إعادة الاختبارات المتأثرة على commit جديد، ثم بناء Release وفحص DEX/ELF.
- بعد نجاح التحقق العام: مطابقة التغييرات مع فرع المستودع الخاص، ثم اختبار التحديث من 2.0.39 وتجهيز الإصدار. النشر والدمج يتطلبان موافقة صريحة.
- لا يوجد إصدار أحدث جاهز أو موعد نشر يمكن إثباته حالياً.

## القسم 106 — تجربة إعداد build variant لعزل hooks (14 ديسمبر 2026)

- بعد فحص AGP **8.6.1** وGradle **8.7** وCMake **3.22.1**، أُجريت تجربة محدودة في harness فقط، دون تعديل المستودع الخاص.
- أُضيف إعداد صريح في `app/build.gradle`:
  - Debug يمرر `MIGRATION_BACKUP_TEST_HOOKS=ON`.
  - Release يمرر `MIGRATION_BACKUP_TEST_HOOKS=OFF`.
- أُضيفت حواجز configure في CMake ترفض غياب المتغير أو عدم تطابقه مع `CMAKE_BUILD_TYPE`، وتطبع نوع البناء وقيمة المتغير. الغرض اختبار أن AGP يمرر إعداداً مختلفاً فعلياً لكل variant قبل نقل أي JNI أو Java hooks.
- أُضيفت خطوة `assembleRelease` إلى workflow الحالي قبل تشغيل Directory Probe، حتى نتحقق من مسار Release إلى جانب اختبار Debug الحالي.
- حُفظت التغييرات في commit **`8bd2f6a9509bedaa163ccc908264af977d661077`** على فرع `validation/daily-report-ledger-2026-12-11`.
- بعد تأخر قصير في ظهور النتائج، بدأت GitHub Actions تشغيلين على commit نفسه: Run **49275886217** (Directory Probe) وRun **49275886291** (Native compile/instrumentation). كلاهما كان قيد التنفيذ عند آخر فحص؛ في Run 49275886217 اكتملت خطوات الإعداد وبدأ تثبيت Android API 35، وفي Run 49275886291 اكتملت checkout وJava وGradle وكان تثبيت Capacitor جارياً. لم تظهر بعد نتيجة CMake أو assembleRelease.
- لم تتغير ملفات Java أو C أو JNI في هذه التجربة، ولم تُنقل hooks بعد. كما أن وجود إعداد ON/OFF وحده لا يثبت أن Release خالٍ من test symbols؛ هذا يتطلب خطوة فصل مشروطة في المصدر ثم فحص ELF وDEX.
- لم يتم تعديل `main` أو المستودع الخاص أو Keystore أو manifest أو release workflow، ولم يحدث دمج أو نشر.

### الخطوة التالية

- التحقق من ظهور workflow للـ commit أعلاه. إذا لم يبدأ تلقائياً، فافحص سبب عدم إطلاقه قبل أي commit إضافي.
- إذا بدأ: فحص سجل CMake لـ Debug وRelease، ونتيجة `assembleRelease`، ثم نتيجة Directory Probe.
- بعد إثبات تمرير المتغيرين، تنفيذ فصل فعلي مشروط للـ JNI fault hooks وJava test bridge، مع إبقاء atomic state داخل مكتبة Debug نفسها التي تنفذ الاختبارات، وإثبات غيابها من Release عبر DEX/ELF.
- لا يُعد هذا commit إصلاحاً نهائياً ولا تغييراً في سلوك التطبيق؛ إنه تجربة إعداد build فقط.

### المتبقي حتى النشر

- نتيجة تجربة variant الحالية غير محسومة؛ التشغيلان **49275886217** و**49275886291** ما زالا قيد التنفيذ عند آخر فحص.
- بعد حسمها: فصل hooks، إعادة الاختبارات المتأثرة، Release build وفحص DEX/ELF، ثم مطابقة المصدر الخاص واختبار التحديث من 2.0.39.
- لا يوجد إصدار أحدث جاهز، ولا موعد نشر مثبت. لا دمج أو نشر دون موافقة صريحة.

## القسم 107 — تحليل فشل تجربة variant وتصحيح عقد CMake (14 ديسمبر 2026)

### نتائج التشغيلين على commit 8bd2f6a

- Run **49275886217** — Directory filesystem probe — انتهى **failure**.
- فشل قبل تشغيل Directory Probe في خطوة assembleRelease.
- سجل CMake أثبت أن Gradle مرّر MIGRATION_BACKUP_TEST_HOOKS=OFF، لكن قيمة CMAKE_BUILD_TYPE كانت RelWithDebInfo، بينما الحارس السابق كان يقبل Release فقط. سبب الفشل هو رفض اسم build configuration الذي يستخدمه Android Gradle Plugin، وليس رفض قيمة OFF أو فشل اختبار ملفات النظام.
- Run **49275886291** — Native compile and instrumentation — انتهى **failure** قبل Java/native compilation.
- سبب الفشل الموثق هو HTTP 429 Too Many Requests من Maven Central أثناء تنزيل dependencies، واستمر بعد أربع محاولات. لم يبدأ APK assembly أو ELF scan أو Android instrumentation؛ لا تُسجل هذه الاختبارات على أنها فاشلة بسبب كود المشروع أو ناجحة.

### تصحيح التجربة — commit 3f76c313e856481e71fed137c0194123c4e8f350

- راجعت ملفي app/build.gradle وCMakeLists.txt الفعليين وسجل Gradle.
- استبدلت الاعتماد على CMAKE_BUILD_TYPE بتعريف صريح مستقل عن إعداد CMake الداخلي:
  - Gradle Debug يمرر MIGRATION_BACKUP_VARIANT=DEBUG وMIGRATION_BACKUP_TEST_HOOKS=ON.
  - Gradle Release يمرر MIGRATION_BACKUP_VARIANT=RELEASE وMIGRATION_BACKUP_TEST_HOOKS=OFF.
- CMake الآن يرفض غياب أي من المتغيرين، ويرفض أي تركيبة لا تطابق variant المعلن، ويطبع variant وhook setting وCMAKE_BUILD_TYPE للتدقيق.
- حُفظ التصحيح في المستودع العام وفرع التحقق فقط، commit **3f76c313e856481e71fed137c0194123c4e8f350**.
- هذا تصحيح لحاجز إعداد البناء فقط؛ لم تُنقل Java/JNI/C hooks بعد، ولم يثبت بعد خلو Release من test symbols.
- بعد دفع commit، لم تُظهر استعلامات GitHub Actions الفورية أي workflow run مرتبطاً به حتى وقت كتابة هذا القسم. يلزم التحقق من إطلاق CI قبل اعتبار التصحيح مختبراً.

### الخطوة التالية

1. التأكد من ظهور Directory Probe وNative compile/instrumentation على commit 3f76c313e856481e71fed137c0194123c4e8f350.
2. إذا بدأا، فحص سجل CMake للتأكد من DEBUG/ON وRELEASE/OFF كلٌّ في variant الصحيح، ثم انتظار النتائج الكاملة.
3. إذا لم يبدأ CI، تحديد سبب trigger من إعدادات workflow قبل أي تعديل إضافي.
4. بعد نجاح تجربة الإعداد فقط، نبدأ فصل hooks فعلياً مع إبقاء atomic fault state داخل مكتبة Debug نفسها، ثم نتحقق من غيابها من Release DEX/ELF.
5. لا يُعاد تشغيل الاختبارات الناجحة على commits سابقة، ولا يُدمج أو يُنشر أي تغيير.

### المتبقي حتى النشر

- تصحيح variant محفوظ، لكن نتيجته لم تُثبت بعد.
- ما زال فصل test hooks، واختبارات Debug instrumentation وDirectory Probe، وبناء Release وفحص DEX/ELF، ثم مطابقة المصدر الخاص واختبارات PluginCall end-to-end مطلوبة.
- بعد ذلك فقط: اختبار تحديث من الإصدار المنشور **2.0.39**، ومراجعة مسار build/signing والإصدار، ثم النشر بموافقة صريحة.
- لا يوجد إصدار أحدث جاهز للنشر أو موعد نشر يمكن إثباته حالياً. المستودع الخاص وmain وKeystore وalias وبيانات المستخدم وrelease workflow لم تُعدّل.
### تحديث حالة CI بعد ظهور التشغيلين على commit التصحيح

- ظهر لاحقاً أن استعلام Actions الأول سبق إنشاء سجلي التشغيل؛ لذلك تُصحح حالة القسم 107: بدأ التشغيلان فعلياً على commit **3f76c313e856481e71fed137c0194123c4e8f350**.
- Run **49279757407**، رقم **183**، Native compile and instrumentation: قيد التنفيذ. checkout وJava وGradle وCapacitor اكتملت، وتثبيت Android API 35 جارٍ؛ لم تبدأ خطوة compile بعد.
- Run **49279757255**، رقم **45**، Directory filesystem probe: قيد التنفيذ. خطوات checkout وJava وGradle وCapacitor اكتملت، وتثبيت Android API 35 جارٍ؛ خطوة assembleRelease لم تبدأ بعد.
- لم تظهر حتى الآن نتيجة CMake للمتغيرات الصريحة، ولا نتائج التجميع أو instrumentation. لا تُعلن التجربة ناجحة قبل اكتمال التشغيلين.
### تصحيح تشخيص Run 45 بعد فحص سجل الوظيفة كاملاً

- رغم أن خطوة workflow المسماة Build Release انتهت بالفشل، فإن سجل Gradle يبين أن الفشل الفعلي حدث أثناء تهيئة project capacitor-android بسبب HTTP **429 Too Many Requests** من Maven Central عند جلب Kotlin/ASM/JDOM وغيرها من الاعتمادات.
- لا يحتوي السجل المستخرج على CMake configure failure أو رسالة رفض من حارس MIGRATION_BACKUP_VARIANT. لذلك لا يصح نسبة فشل Run 45 إلى شرط CMake؛ نتيجة Release variant **غير محسومة** بسبب تعذر تنزيل dependencies.
- Directory Probe لم يبدأ لأنه تابع لخطوة البناء الفاشلة. يلزم تشغيل لاحق بعد انحسار throttling أو تحسين مسار تنزيل الاعتمادات، دون تغيير إعدادات CMake استناداً إلى هذا الفشل.

### آخر حالة Run 183

- عند آخر استعلام، ما زال Run **49279757407** قيد التنفيذ في Android filesystem instrumentation. خطوات Java/native compile وDebug APK وELF architecture scan اكتملت بنجاح؛ لا توجد نتيجة نهائية للاختبارات بعد.
- لا نعتبر اختبار instrumentation ناجحاً قبل ظهور نتيجة الخطوة 11 واكتمال الوظيفة.