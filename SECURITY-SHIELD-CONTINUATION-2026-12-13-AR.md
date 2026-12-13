# مذكرة مواصلة العمل — درع المخبري والتحقق من سجل ترحيل التقارير

**تاريخ التحديث:** 13 ديسمبر 2026  
**المستودع الجاري:** `yasser3381/mukhbiri-build`  
**فرع التحقق:** `validation/daily-report-ledger-2026-12-11`  
**رأس الفرع عند التحديث:** `37e43909438d373bae702c003ccf3fad21b597e0`  
**مستودع التطبيق الإنتاجي:** `yasser3381/mukhbiri` — لم يُعدّل في هذه الدفعة.

## 1. الغرض وحدود العمل

هذه متابعة معزولة لاختبار عقد غلاف النسخ الاحتياطي لترحيل سجل التقارير اليومية، مع فحص تكافؤ مدقق Android مع JavaScript. جميع التغييرات المذكورة أدناه في مستودع التحقق `mukhbiri-build` وعلى فرع التحقق المحدد فقط.

الضوابط المستمرة:
- عدم تعديل مستودع التطبيق الإنتاجي.
- عدم دمج PR أو نشر إصدار أو تغيير الإصدار المستقر.
- عدم تفعيل تكامل النسخ الاحتياطي/الترحيل؛ ما زال خارج نطاق هذه الدفعة.
- عدم حذف بيانات أو نسخ احتياطية أو مفاتيح أو ملفات توقيع.
- عدم إعادة اختبارات سابقة ناجحة لمجرد التكرار؛ شغّل فقط ما يلزم للتحقق من التغيير الجديد أو لمعالجة فشل موثق.
- لا تعتبر نجاح التجميع وحده نجاحاً للاختبارات؛ راجع سجلات Instrumentation ونتيجة Gradle النهائية.

## 2. ملخص العمل المثبت

### 2.1 تدقيق عقد JSON في Android
أُضيفت تغطية لرفض:
- الحقول الزائدة والحقول الإلزامية المفقودة.
- الأنواع غير الصحيحة لـ `version` و`sourceBytes`، بما فيها النصوص والكسور والقيم المنطقية و`null`.
- مفاتيح JSON المكررة قبل الاعتماد على `JSONObject` لتجنب سياسة آخر قيمة.
- المفاتيح المكررة التي تستخدم Unicode escape مثل `\\u0061pp` لمضاهاة `app`.
- الصيغ غير القياسية ذات المسافات/التنسيق الموسع.
- اختلافات تهريب Unicode والشرطة المائلة في اختبارات التمثيل القانوني.

### 2.2 محاذاة تمثيل Android مع JavaScript
ظهر أن `JSONObject.toString()` على Android قد يهرب الشرطة المائلة الأمامية إلى `\\/`، بينما `JSON.stringify` يبقيها `/`. عُدّل مسار التحقق وحساب `envelopeSha256` لاستخدام تمثيل مساعد يزيل تهريب الشرطة المائلة الناتج من Android، حتى تكون المقارنة والبصمة متوافقتين مع تمثيل JavaScript المقصود.

### 2.3 العينة الذهبية
أُضيف اختبار عينة ثابتة تمثل خرج JavaScript، وتحتوي Unicode وشرطة مائلة وعلامة اقتباس وسطر جديد مهروب. الاختبار يقبل العينة القانونية ويرفض صيغاً غير قانونية محددة. هذه خطوة مهمة، لكنها لا تعني وحدها إثبات تكافؤ شامل لكل قيم JSON الممكنة؛ يجب متابعة حالات الحواف الأخرى دون تعميم زائد.

## 3. سجل commits ذات الصلة

- `1b6a2df4fad997a066051ca3baa97caf2f7ba165` — نقل رفض المفاتيح المكررة قبل تحليل JSONObject.
- `acac5e6730b7f55f4dbeef18379d95dc9f441148` — فرض الصيغة القانونية على Android.
- `0a7cf30a7c81dd33e0de20ab9b86af5a1f5e0cca` — اختبارات رفض المسافات والتنسيق غير القياسي.
- `3525a694d4a2542ec87dd393dbfd5cbb49962e54` — إضافة عينة JavaScript الذهبية واختبار قبولها ورفض Unicode escape البديل.
- `b2bea9d5e85aff9f64ed07746e595271a83f7383` — محاذاة تهريب الشرطة المائلة في التمثيل القانوني وحساب البصمة.
- `64cb79992787913a0453c2373fb69109a77a39e1` — اختبار رفض الشرطة المائلة المهروبة غير القياسية.
- `800935f0fd2f9ec5a234d3ee44a52541e2bf0ed7` — اختبار رفض المفتاح المكرر عند كتابة الاسم الثاني بصيغة Unicode escape.
- `37e43909438d373bae702c003ccf3fad21b597e0` — تصحيح اختبار الشرطة المائلة ليختبر تمثيل `\\/` المفرد المقصود.

## 4. نتائج CI المثبتة

### Run 99
- التشغيل: [49091814008](https://github.com/yasser3381/mukhbiri-build/actions/runs/49091814008)
- commit: `1b6a2df4fad997a066051ca3baa97caf2f7ba165`
- نجح تجميع الإضافة واكتملت 50 اختبارات Instrumentation.

### Run 101
- التشغيل: [49092276076](https://github.com/yasser3381/mukhbiri-build/actions/runs/49092276076)
- المحاولة الأولى واجهت HTTP 429 من Maven Central أثناء تنزيل تبعيات؛ لم يكن ذلك فشل اختبار.
- أُعيد تشغيل الوظيفة الفاشلة وحدها.
- بعد الإعادة اكتمل التجميع والاختبارات الـ51 بنجاح.

### Run 103
- التشغيل: [49095301211](https://github.com/yasser3381/mukhbiri-build/actions/runs/49095301211)
- كشف اختبار العينة الذهبية الأولي فشلاً واحداً من 53 بسبب اختلاف تهريب الشرطة المائلة في JSONObject مقابل JSON.stringify. استُخدم هذا الفشل لتحديد فجوة التمثيل، لا كفشل عشوائي في CI.

### Run 105
- التشغيل: [49095988015](https://github.com/yasser3381/mukhbiri-build/actions/runs/49095988015)
- commit المختبر: `64cb79992787913a0453c2373fb69109a77a39e1`
- نجح التجميع واكتملت 54 اختبارات Instrumentation.

### Run 106
- التشغيل: [49099630520](https://github.com/yasser3381/mukhbiri-build/actions/runs/49099630520)
- commit المختبر: `800935f0fd2f9ec5a234d3ee44a52541e2bf0ed7`
- نجح التجميع واكتملت 55 اختبارات Instrumentation، بما فيها اختبار المفتاح المكرر بصيغة Unicode escape.

## 5. الحالة الحالية — Run 107

- رابط التشغيل: [Run 107](https://github.com/yasser3381/mukhbiri-build/actions/runs/49100056074)
- commit: `37e43909438d373bae702c003ccf3fad21b597e0`
- الحالة عند تحديث هذه المذكرة: `in_progress`، ولم تظهر نتيجة نهائية بعد.
- سبب التعديل: مراجعة اختبار رفض الشرطة المائلة كشفت أن الاستبدال السابق كان ينتج عدداً زائداً من backslashes، وبالتالي لا يعزل حالة `\\/` المفردة المطلوبة. تم تصحيح الاختبار فقط.
- لا تسجل نجاحاً نهائياً حتى تتأكد من عدد الاختبارات التي بدأت وانتهت ومن `BUILD SUCCESSFUL` ومن نجاح الوظيفة.

## 6. الخطوات التالية — بالترتيب

1. متابعة Run 107 وانتظار نتيجته النهائية. إذا فشل، اقرأ سجل الاختبار المحدد أولاً ولا تعِد تشغيل كل الوظائف إلا عند الحاجة.
2. عند النجاح، تحقق من أن اختبار رفض الشرطة المائلة المهروبة يفشل فعلاً إذا قبل المدقق `\\/`، وأن العينة القانونية ذات `/` العادي ما زالت مقبولة.
3. راجع ماسح المفاتيح المكررة: تأكد أنه يفك أسماء المفاتيح المهروبة قبل المقارنة، ويتعامل مع backslash داخل السلاسل، والاقتباسات، والأقواس المتداخلة، والمسافات، دون false positives.
4. وسّع عينة التكافؤ إلى قيم نصية وحدود أرقام مدعومة بالعقد فقط؛ لا تفترض أن `JSONObject.toString()` يطابق `JSON.stringify` في جميع أنواع JSON دون اختبارات.
5. افحص صياغة حساب `sourceBytes` و`sourceSha256` و`envelopeSha256` مقابل المصدر JavaScript: الترميز UTF-8، عدد البايتات لا عدد المحارف، وترتيب الحقول، وقواعد escaping.
6. بعد تثبيت الاختبارات، حدّث مذكرة المواصلة بالنتيجة الفعلية ورأس الفرع الجديد. لا تفعّل التكامل؛ انتظر مراجعة منفصلة وموافقة صريحة.

## 7. ما لم يُنجز / لا يجوز ادعاؤه

- لم يُثبت بعد تكافؤ شامل لكل مدخلات JSON بين JavaScript وAndroid.
- لم يُفعّل تكامل النسخ الاحتياطي مع عملية الترحيل.
- لم تُجرَ اختبارات على بيانات مستخدم حقيقية أو على تطبيق إنتاجي.
- لا يوجد إصدار جديد أو نشر ناتج عن هذه الدفعة.
- Run 107 غير محسوم وقت كتابة هذه المذكرة.

## 8. نقطة الاستئناف

ابدأ من فرع `validation/daily-report-ledger-2026-12-11` عند HEAD `37e43909438d373bae702c003ccf3fad21b597e0`. افحص Run 107 أولاً، ثم أكمل فقط الخطوة التالية غير المنجزة. لا تكرر نتائج Runs 99 و101 و105 و106 ولا تعِد اختبارات الـ55 السابقة بلا سبب تقني واضح.


## 9. تحديث متابعة 13 ديسمبر — Run 107 وRun 102

### 9.1 إغلاق Run 107
- رابط التشغيل: https://github.com/yasser3381/mukhbiri-build/actions/runs/49100056074
- المحاولة الأولى فشلت في compile-android-plugin بسبب HTTP 429 من Maven Central أثناء تنزيل التبعيات، وليس بسبب خطأ في المصدر أو الاختبارات.
- أُعيد تشغيل الوظيفة الفاشلة وحدها؛ Job ID للمحاولة الثانية: 151040890504.
- انتهت الوظيفة بنجاح، بما في ذلك خطوة تجميع الإضافة وخطوة Run Android filesystem instrumentation tests.
- هذه النتيجة تغلق حالة Run 107 التي كانت غير محسومة في القسم 5 أعلاه.

### 9.2 سد فجوة اختبار JavaScript للمفاتيح المكررة
- أُضيف اختبار مستقل إلى validation/daily-report-ledger/daily-report-migration-backup.test.cjs.
- الاختبار يرفض مفتاح envelope مكرراً بصيغته الحرفية، ويرفض كذلك المفتاح نفسه عندما يكتب الاسم الثاني بصيغة Unicode escape (\\u0061pp).
- الغرض هو مطابقة سلوك JavaScript مع تغطية Android الموجودة مسبقاً، وليس تكرار اختبار Android.
- commit التغيير: 3cc2870ddc93bab22a94e5bf5584590ab5778d39.
- رابط الملف: https://github.com/yasser3381/mukhbiri-build/blob/validation/daily-report-ledger-2026-12-11/validation/daily-report-ledger/daily-report-migration-backup.test.cjs

### 9.3 نتيجة التحقق من التغيير
- Run 102: https://github.com/yasser3381/mukhbiri-build/actions/runs/49102138344
- Windows Job: 151042480314 — success.
- Ubuntu Job: 151042480481 — success.
- في كلا السجلين ظهر الاختبار الجديد: migration backup rejects duplicate envelope keys like the Android parser — ok 44.
- في كلا النظامين: # tests 159، # pass 159، # fail 0.
- جميع خطوات فحص الصياغة واختبارات ledger/migration/journal/adapters/conflict-batch اكتملت بنجاح.

### 9.4 نقطة الاستئناف الجديدة
- الفرع: validation/daily-report-ledger-2026-12-11.
- آخر commit موثق: 3cc2870ddc93bab22a94e5bf5584590ab5778d39.
- لا تعد تشغيل Run 102 أو Run 107؛ نتيجتاهما مثبتتان أعلاه.
- الخطوة التالية: مواصلة مراجعة التكافؤ الدقيق بين JavaScript وAndroid في حدود تمثيل JSON القانوني وحساب البايتات والبصمات، والبحث عن فجوة محددة قابلة للاختبار قبل إضافة أي اختبار جديد.
- لا تغيّر مستودع التطبيق الإنتاجي، ولا تفعّل تكامل الترحيل، ولا تدمج أو تنشر إصداراً.


## 10. تحديث مراجعة Unicode — منع اختلاف UTF-8 بين JavaScript وAndroid

### 10.1 الفجوة المكتشفة
- أثناء مراجعة تكافؤ sourceBytes وsourceSha256، اتضح أن TextEncoder في JavaScript يستبدل lone surrogate بـ U+FFFD عند الترميز، بينما Java String.getBytes(StandardCharsets.UTF_8) قد يستخدم بايت استبدال مختلفاً.
- قد ينتج عن ذلك اختلاف في طول المصدر وبصمته بين المنصتين عند قبول نص JSON يحوي surrogate غير مكتمل.
- تم اعتماد سياسة رفض هذه المدخلات بدلاً من السماح بتفسير مختلف بين المنصتين.

### 10.2 التغييرات المحفوظة
- JavaScript: إضافة فحص أزواج UTF-16 في daily-report-migration-backup.js ورفض النصوص التي تحتوي high/low surrogate غير مكتمل برمز INVALID_TEXT.
- JavaScript tests: إضافة حالة تبني مصدر JSON يحوي lone surrogate وتتأكد من رفضه قبل حساب UTF-8 والبصمات.
- Android: إضافة hasUnpairedSurrogate في MukhbiriMigrationBackupPlugin.java ورفض sourceText قبل getBytes/حساب المصدر.
- Android Instrumentation: إضافة fixture غلاف بصيغة JS UTF-8 replacement، والتأكد من رفضه تحديداً برسالة unpaired Unicode surrogate. تم بناء fixture باستخدام قيم char رقمية لتجنب تضمين surrogate خام في ملف Java المصدر.

### 10.3 commits والتحقق المتاح
- JavaScript validator: b3e180f0f0bc29a03c813b2a44d987023ad11cd3.
- JavaScript test: 331cf7f0319803459ec7f96aab95200b4b891fdb.
- Android validator: 64e8b40b3b1c3d08eb7ce2496ef15c606f0ec351.
- Android Instrumentation test: db5e4fad991adc40d92a432e4b476ee960118f56.
- تصحيح fixture Java لتجنب raw surrogate escape: 6ca446a0753c700ead36e5d78a5eff12861b6462.
- Daily report ledger Run 103 على commit b3e180f وRun 104 على commit 331cf7f نجحا على Windows وUbuntu. في كلا النظامين: 160/160، fail 0، وظهر الاختبار الجديد ok.
- Android Run 110: https://github.com/yasser3381/mukhbiri-build/actions/runs/49104741400 — يعمل على commit 6ca446a0753c700ead36e5d78a5eff12861b6462. عند كتابة هذا التحديث انتهى إعداد Java وGradle وتثبيت Capacitor وAndroid API 35، وكانت خطوة تجميع الإضافة قيد التنفيذ؛ لم تصدر نتيجة Instrumentation بعد.

### 10.4 نقطة الاستئناف
- رأس الفرع البرمجي قبل توثيق هذا القسم: 6ca446a0753c700ead36e5d78a5eff12861b6462.
- تابع Run 110 حتى تظهر نتيجة تجميع الإضافة واختبارات Instrumentation، وافحص سجل الاختبار الجديد ونتيجة Gradle النهائية.
- لا تعتبر نجاح JavaScript وحده إثباتاً لنجاح Android. لا تعِد Runs 102/103/104 ولا تختبر مجدداً الاختبارات السابقة الناجحة دون سبب محدد.
- لم يتغير مستودع التطبيق الإنتاجي ولم يتم تفعيل التكامل أو الدمج أو النشر.


## 11. نجاح Android واختبار فواصل Unicode — متابعة التكافؤ القانوني

### 11.1 تثبيت نتيجة Run 110
- Run 110: https://github.com/yasser3381/mukhbiri-build/actions/runs/49104741400
- commit: 6ca446a0753c700ead36e5d78a5eff12861b6462.
- Job `compile-android-plugin` انتهى success.
- سجل Gradle أكد `BUILD SUCCESSFUL` في تجميع الإضافة، ثم `Starting 56 tests` و`Finished 56 tests` على Android emulator API 35، ثم `BUILD SUCCESSFUL` لاختبارات Instrumentation.
- مقارنةً بـ Run 107 الذي شغّل 55 اختباراً، ارتفع العدد إلى 56 بعد إضافة `rejectsUnpairedUnicodeSurrogateInSourceText`؛ بذلك تأكد إدراج اختبار lone surrogate الجديد في مجموعة Android Instrumentation.

### 11.2 اختبار تكافؤ إضافي قيد التحقق
- أضيف اختبار Android مستقل لقبول غلاف JavaScript canonical ثابت يحتوي U+2028 وU+2029 داخل `sourceText`، مع قيم ثابتة لـ `sourceBytes` و`sourceSha256` و`envelopeSha256` محسوبة من تمثيل JSON.stringify/UTF-8.
- الهدف التأكد عملياً من أن Android JSONObject serializer لا يغيّر هذين المحرفين مقارنة بتمثيل JavaScript، وليس افتراض التكافؤ.
- commit الأول للاختبار: 6411f5db642efc23a0a3012effb530ceb7f06668، ثم تصحيح صياغة fixture في commit `d4938bcd871434897fbdbdffecd300a84f6d768a` قبل اعتماد النتيجة.
- Run 111 على commit الاختبار الأول قديم بالنسبة لتصحيح fixture، فلا تعتمد نتيجته لتقييم الاختبار النهائي.
- Run 112 على commit `d4938bcd871434897fbdbdffecd300a84f6d768a` هو التشغيل المرجعي للنسخة المصححة، وما زال قيد التنفيذ عند تحرير هذا القسم.

### 11.3 نقطة الاستئناف
- افحص Run 112 وخصوصاً تجميع Android واختبار `acceptsJavaScriptCanonicalEnvelopeWithUnicodeLineSeparators`.
- إذا نجح، سجّل إثبات قبول U+2028/U+2029 من golden fixture المستقل. إذا فشل بسبب اختلاف canonical serialization، حلّل تمثيل المحرفين في Android قبل تعديل serializer.
- لا تعد تشغيل Run 110 أو نتائج JS 160/160؛ فهي ناجحة بالفعل.
- لا تغيّر مستودع التطبيق الإنتاجي ولا تفعّل migration integration أو الدمج أو النشر.


## 12. نجاح اختبار U+2028/U+2029 على Android — إغلاق Run 112

### 12.1 نتيجة التشغيل
- Run 112: https://github.com/yasser3381/mukhbiri-build/actions/runs/49112374400
- Job: `151074896835` — `compile-android-plugin` — conclusion: `success`.
- commit المختبر: `d4938bcd871434897fbdbdffecd300a84f6d768a`.
- نجح تجميع الإضافة الأصلية، ثم أقلع Android emulator API 35 واكتملت خطوة Instrumentation.
- سجل Gradle أكد `Starting 57 tests` ثم `Finished 57 tests`، وبعدها `BUILD SUCCESSFUL` (84 actionable tasks: 57 executed, 27 up-to-date).
- الاختبار الجديد `acceptsJavaScriptCanonicalEnvelopeWithUnicodeLineSeparators` دخل مجموعة الاختبارات؛ العدد ارتفع من 56 في Run 110 إلى 57.

### 12.2 الاستنتاج المحدد
- العينة الذهبية ذات U+2028 وU+2029، وبقيمها الثابتة لـ `sourceBytes` و`sourceSha256` و`envelopeSha256`، قُبلت في Android ضمن اختبار Instrumentation.
- هذا يثبت الحالة المختبرة تحديداً، ولا يثبت تكافؤاً شاملاً لكل قيم JSON أو كل المحارف/الأرقام.
- Run 111 على fixture الأول غير المصحح لا يُستخدم للحكم؛ Run 112 هو النتيجة المرجعية بعد تصحيح fixture في commit `d4938bcd`.

### 12.3 نقطة الاستئناف الجديدة
- لا تعِد Run 112 أو Run 110 أو اختبارات JavaScript 160/160؛ النتائج مثبتة.
- الخطوة التالية هي مراجعة محددة لباقي حدود canonical JSON بين JavaScript وAndroid، مع التركيز على escaping للأحرف الضابطة، أزواج surrogate الصحيحة، صيغ الأعداد وحدودها، وترتيب/تطابق حقول envelope؛ أضف اختباراً فقط عند تحديد حالة غير مغطاة يمكن صياغتها كـ golden fixture مستقل.
- لا تغيّر مستودع التطبيق الإنتاجي، ولا تفعّل تكامل الترحيل، ولا تدمج أو تنشر إصداراً.


## 13. رفض UTF-8 BOM في ملفات النسخ — إصلاح واختبار Windows/Ubuntu

### 13.1 الفجوة
- مراجعة `parseBytes` كشفت أن `TextDecoder('utf-8', { fatal: true })` يتعامل افتراضياً مع BOM في بداية التدفق كعلامة ترميز ويزيلها أثناء فك الترميز.
- هذا السلوك قد يجعل ملفاً يبدأ ببايتات BOM يُعامل كأنه النص القانوني نفسه بعد حذف العلامة، بدلاً من رفض البايتات الزائدة عن خرج JSON.stringify الدقيق.

### 13.2 الإصلاح والاختبار
- عُدّل TextDecoder إلى `new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })` كي يحتفظ بـ U+FEFF في النص الناتج؛ وبذلك يصل إلى محلل JSON ويُرفض كصيغة غير صالحة بدلاً من إسقاطه بصمت.
- أضيف اختبار `migration backup rejects UTF-8 BOM instead of silently stripping it` يبني ملفاً يبدأ بالبايتات EF BB BF ويتأكد من رفضه بالرمز `ENVELOPE_JSON_INVALID`.
- commit الإصلاح: `4e01af5c89d7ab7f003652a62c43dec7c057a06d`.
- commit الاختبار ورأس الشيفرة الحالي: `3c4a6208d571cfaaa99dd44a6ec473372b4205ee`.

### 13.3 نتيجة CI
- Run 106: https://github.com/yasser3381/mukhbiri-build/actions/runs/49112974215
- Ubuntu Job `151076773715`: success.
- Windows Job `151076773951`: success.
- ظهر الاختبار الجديد في السجلين بالنتيجة `ok 44`.
- كلا النظامين سجّلا `# tests 161`, `# pass 161`, `# fail 0`، واكتملت جميع خطوات الوظائف بنجاح.

### 13.4 نقطة الاستئناف
- لا تعِد Run 106؛ الإصلاح والاختبار اجتازا Windows وUbuntu.
- الحالة التي ثبتت الآن هي رفض BOM في بداية بايتات ملف الاستيراد عبر `parseBytes`. لا توسّع الاستنتاج إلى كل أنواع BOM أو كل مسارات الإدخال دون اختبار مستقل.
- واصل مراجعة حدود UTF-8/JSON bytes بحثاً عن حالة ملموسة غير مغطاة، ولا تكرر اختبارات Unicode السابقة الناجحة.
- مستودع التطبيق الإنتاجي لم يُعدّل، ولم يتم تفعيل تكامل الترحيل أو الدمج أو النشر.


## 14. تشديد فك ترميز UTF-8 في Android — اختبار Instrumentation قيد التنفيذ

### 14.1 الفجوة المكتشفة
- مراجعة مسار قراءة النسخة المشفرة كشفت استخدام `new String(bytes, StandardCharsets.UTF_8)` في مساري التحقق بعد الكتابة والقراءة.
- هذا المنشئ يستخدم سلوك الاستبدال عند وجود بايتات UTF-8 غير صالحة، بدلاً من الإبلاغ عن خطأ فك الترميز. لذلك لا يطابق سياسة فك الترميز الصارمة في JavaScript `TextDecoder('utf-8', { fatal: true })`.
- المساران المتأثران هما التحقق من plaintext بعد read-back في `write`، وفك plaintext في `read`.

### 14.2 التغيير في نسخة التحقق المعزولة
- أضيفت الدالة `decodeUtf8Strict(byte[])` باستخدام `StandardCharsets.UTF_8.newDecoder()` مع `CodingErrorAction.REPORT` لكل من malformed و unmappable input.
- استُبدل موضعا `new String(..., UTF_8)` بالدالة الصارمة؛ لم يتغير تنسيق الملف أو التشفير أو مسار الترحيل.
- أضيف اختبار قبول نص صحيح يتضمن supplementary character وU+2028/U+2029، واختبار رفض لأربع فئات: continuation غير صالح، تسلسل UTF-8 يمثل surrogate، قيمة أعلى من U+10FFFF، وتسلسل متعدد البايتات مبتور.
- commit إضافة الدالة: `d826874058a560988ecfc4bc512e22b89c742fe2`.
- commit اختبارات Instrumentation: `ebc8db6e6d51480638de19bc796185fc9d6b709d`.

### 14.3 التحقق الجاري
- Android Run 114: https://github.com/yasser3381/mukhbiri-build/actions/runs/49116611576
- Job: `151088220323` — `compile-android-plugin`.
- commit المختبر: `ebc8db6e6d51480638de19bc796185fc9d6b709d`.
- آخر حالة عند تحرير هذا القسم: Job `in_progress`؛ إعداد Java نجح، وإعداد Gradle كان قيد التنفيذ. لم تبدأ بعد عملية تجميع الإضافة أو Instrumentation، لذلك لا توجد نتيجة نجاح للاختبارات بعد.

### 14.4 نقطة الاستئناف
- تابع Run 114 حتى نهاية تجميع Android وInstrumentation، وافحص أن الاختبارين الجديدين دخلا التنفيذ وأن النتيجة النهائية ناجحة.
- إذا فشل اختبار أو compilation، اعتمد على رسالة الخطأ الفعلية قبل تعديل الشيفرة.
- لا تكرر Run 112 أو Run 106؛ فهما ناجحان ومثبتان في القسمين 12 و13.
- لا تغيّر مستودع التطبيق الإنتاجي، ولا تفعّل تكامل الترحيل، ولا تضف IPC أو تغيّر مسار الترحيل، ولا تدمج أو تنشر إصداراً.



## 15. نجاح UTF-8 الصارم في Android — إغلاق Run 114

### 15.1 نتيجة التشغيل المرجعية
- Run 114: https://github.com/yasser3381/mukhbiri-build/actions/runs/49116611576
- commit المختبر: `ebc8db6e6d51480638de19bc796185fc9d6b709d`.
- المحاولة الأولى فشلت أثناء حل اعتماديات Gradle؛ أظهر السجل تعذر جلب مجموعة كبيرة من تبعيات Android Gradle Plugin من المستودعات، ولم تبدأ Instrumentation.
- أُعيد تشغيل الوظيفة الفاشلة وحدها (attempt 2)، دون إعادة الوظائف الناجحة.
- المحاولة الثانية نجحت: تجميع الإضافة `BUILD SUCCESSFUL`، ونجح إعداد KVM، ثم اكتمل Android Instrumentation على المحاكي API 35.
- سجل الاختبارات أكد `Starting 59 tests` ثم `Finished 59 tests`، وتبع ذلك `BUILD SUCCESSFUL` (84 actionable tasks: 57 executed, 27 up-to-date).

### 15.2 تدقيق إدراج الاختبارات الجديدة
- راجعت ملف `MigrationBackupEnvelopeValidationInstrumentedTest.java` على رأس الفرع نفسه.
- الاختبار `strictUtf8DecoderAcceptsValidSupplementaryAndSeparatorCharacters` يقبل نصاً صحيحاً يتضمن supplementary character وU+2028/U+2029.
- الاختبار `strictUtf8DecoderRejectsMalformedAndNonScalarSequences` يرفض أربع عينات: continuation غير صالح، UTF-8 يمثل surrogate، قيمة أعلى من U+10FFFF، وتسلسل مبتور.
- وجود الاختبارين في ملف Android Instrumentation، مع تشغيل مجموعة الـ59 اختباراً بنجاح، يثبت اجتياز مجموعة الاختبارات التي تحتويهما على هذا commit.

### 15.3 الاستنتاج والحدود
- إصلاح `decodeUtf8Strict(byte[])` اجتاز تحقق Android Instrumentation؛ ويستخدم UTF-8 Decoder مع `CodingErrorAction.REPORT` بدلاً من سلوك الاستبدال في `new String(bytes, UTF_8)`.
- لم تتغير صيغة النسخة الاحتياطية أو التشفير أو مسار الترحيل.
- الفشل الأول كان تعثر حل اعتماديات Gradle، لا فشل اختبار أو دليل خلل في الشيفرة؛ إعادة المحاولة الثانية أكملت البناء والاختبارات.
- لا يعني هذا اعتماد تكامل النسخ الاحتياطي/الترحيل أو نشر إصدار للمستخدمين.

### 15.4 نقطة الاستئناف التالية
- لا تعِد Run 114 أو اختبارات UTF-8 الجديدة؛ النتيجة مثبتة.
- واصل مراجعة حدود قراءة/كتابة البايتات في Android مقابل JavaScript بحثاً عن فجوة مستقلة غير مغطاة، ولا توسّع نطاق التغيير دون اختبار محدد.
- حافظ على عزل العمل في `mukhbiri-build` وفرع التحقق؛ لا تعدّل `mukhbiri` الإنتاجي، ولا تفعّل التكامل، ولا تدمج أو تنشر إصداراً.



## 16. توحيد حد قراءة C مع حد النسخة الاحتياطية — اختبار أكبر من 1 MiB قيد التنفيذ

### 16.1 الفجوة المحددة
- عقد التخزين في Android يحدد `MAX_STORED_BYTES = 27 MiB + 1024`، كما أن قارئ الملف العادي `readStoredFile` يقبل هذا الحد.
- لكن قارئ التحقق بعد النشر في JNI/C، الدالة `nativeReadFileAt` في `renameat2_probe.c`، كان يرفض أي ملف أكبر من 1 MiB عبر شرط `st.st_size > 1048576`.
- مسار `writeExclusiveDurableAndReadBack` يعتمد على هذا القارئ الأصلي للتحقق من bytes بعد النشر. لذلك كان هذا التعارض يمنع التحقق بعد الكتابة للنسخ الأكبر من 1 MiB، رغم أن عقد التخزين يسمح بها.
- هذا استنتاج مباشر من مقارنة حد Java وحد C ومسار read-back، وليس فشلاً افتراضياً في اختبارات سابقة؛ الاختبارات السابقة لم تتضمن حمولة تتجاوز 1 MiB.

### 16.2 التغيير في نسخة التحقق المعزولة
- عُدّل حد `nativeReadFileAt` من 1 MiB إلى `27 * 1024 * 1024 + 1024`، مطابقاً لقيمة `MAX_STORED_BYTES` في Java.
- أضيف اختبار Instrumentation `durableReadBackSupportsBackupLargerThanOneMiB` بحمولة حتمية حجمها `1 MiB + 37 bytes`.
- الاختبار يمر عبر `writeExclusiveDurableAndReadBack`، ويتحقق من نشر الملف، وطول read-back، ومطابقة كل البايتات، ثم مطابقة محتوى الملف المنشور.
- commit تغيير حد C: `d345f3e4c9e1c10392a1718bafabdf02b68e8c09`.
- commit اختبار Instrumentation ورأس الفرع الحالي: `5f967d83b46736af1dfd95e1aaf1a9d111f21b97`.

### 16.3 CI قيد التنفيذ
- Android Run 116: https://github.com/yasser3381/mukhbiri-build/actions/runs/49119957012
- commit المختبر: `5f967d83b46736af1dfd95e1aaf1a9d111f21b97`.
- Job: `151098756755` — `compile-android-plugin`.
- إعداد Java وGradle وCapacitor وAndroid API 35 اكتمل بنجاح؛ تجميع الإضافة قيد التنفيذ عند تحرير هذا القسم.
- لم تبدأ بعد KVM وAndroid Instrumentation؛ لا توجد نتيجة نجاح للاختبار الكبير حتى الآن.

### 16.4 نقطة الاستئناف
- تابع Run 116 حتى اكتمال تجميع C/Android وInstrumentation، وافحص أن `durableReadBackSupportsBackupLargerThanOneMiB` نُفذ ونجح.
- إذا ظهر فشل، اعتمد على السجل الفعلي ولا تعتبر نجاح التجميع كافياً.
- لا تعِد Run 114 أو اختبارات UTF-8؛ نتائجها مثبتة في القسم 15.
- أبقِ التغيير في `mukhbiri-build` وفرع التحقق فقط؛ لا تعدّل مستودع التطبيق الإنتاجي، ولا تفعّل التكامل، ولا تدمج أو تنشر إصداراً.



## 17. فصل حد القراءة العامة عن حد قراءة النسخ الاحتياطية — تصحيح نتيجة Run 116

### 17.1 نتيجة Run 116 كما أثبتها السجل
- Run 116: https://github.com/yasser3381/mukhbiri-build/actions/runs/49119957012
- commit المختبر: `5f967d83b46736af1dfd95e1aaf1a9d111f21b97`.
- تجميع Java/C نجح: `BUILD SUCCESSFUL`.
- Instrumentation بدأ 60 اختباراً، وفشل اختبار واحد فقط: `MigrationBackupFileOpsProbeTest.descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle`.
- سبب الفشل: الاختبار العام يتوقع رفض ملف بحجم 1,048,577 بايت. توسيع حد `nativeReadFileAt` العام إلى حد النسخ الاحتياطية جعل القراءة العامة تقبل الملف، فخرق عقد الحماية الخاص بأداة الملفات العامة.
- لذلك لا تُعتمد نتيجة Run 116 نجاحاً، ولا يُلغى اختبار الرفض القديم.

### 17.2 التصحيح المعزول
- أعيد تصميم القراءة الأصلية لتقبل حدّاً أقصى صريحاً لكل استدعاء بدلاً من توسيع الحد العام:
  - `DirectoryHandle.readFile(name)` يحتفظ بحد 1 MiB كما كان.
  - `DirectoryHandle.readFile(name, maxBytes)` يتيح حدّاً صريحاً مضبوطاً لا يتجاوز `27 MiB + 1024`.
  - JNI يتحقق من أن الحد المطلوب موجب ولا يتجاوز الحد الأعلى الثابت، ثم يقارن حجم الملف به.
  - مسار read-back الخاص بالنسخة الاحتياطية وحده يمرر `MAX_STORED_BYTES`.
- اختبار ملف العمليات يحتفظ بتوقع رفض القراءة الافتراضية لحجم 1 MiB + 1، ثم يتحقق أن القراءة ذات الحد الصريح 2 MiB تقبل الملف نفسه وتعيد 1,048,577 بايت.
- اختبار النسخة الاحتياطية الكبير `durableReadBackSupportsBackupLargerThanOneMiB` يبقى موجوداً ويستخدم مسار read-back ذي الحد الخاص.

### 17.3 commits التصحيح
- تعديل C/JNI: `300e423719228d4735ed2cd56445b04cb2206a27`.
- واجهة Java ذات الحد الصريح: `c6e0d67054869ffef6281b49ad4e3e3e8f9321d7`.
- ربط read-back للنسخة الاحتياطية بالحد الخاص: `ec05fefb52b4284d6d433a453903d08705d85206`.
- اختبار حد القراءة العام والحد الصريح: `a5920dfee03f16174b5a307592bd139a842071eb`.

### 17.4 إعادة التحقق
- Android Run 120: https://github.com/yasser3381/mukhbiri-build/actions/runs/49120580362
- commit المختبر: `a5920dfee03f16174b5a307592bd139a842071eb`.
- عند تحديث هذه المذكرة كان Run 120 قيد التنفيذ؛ لم يُعلن نجاحه بعد.
- يجب مراجعة السجل والتأكد من نجاح الاختبارين: رفض الحد الافتراضي للقراءة العامة، وقبول read-back الكبير بحد صريح في مسار النسخة الاحتياطية.
- تشغيلات commits الوسيطة قد تكون قد بدأت آلياً بسبب push المتتابع؛ لا تُعد تشغيلها يدوياً. اعتبر Run 120 المرجع النهائي لأنه يختبر رأس الفرع الكامل.

### 17.5 نقطة الاستئناف
- تابع Run 120 حتى اكتماله وافحص نتيجة كل اختبار وسجل Instrumentation.
- إذا نجح، انتقل إلى تدقيق مستقل لحدود الحجم والتحقق من الملف أثناء القراءة المتزامنة/تغير الحجم، دون تكرار UTF-8 أو اختبارات 1 MiB التي حُسمت.
- لا تغيّر عقد القراءة الافتراضي، ولا مستودع التطبيق الإنتاجي، ولا تفعيل التكامل أو إصدار التطبيق.



## 18. إصلاح توقيع JNI بعد فشل تجميع C — إعادة التحقق قيد التنفيذ

### 18.1 نتائج تشغيلات التصحيح السابقة
- تمت مراجعة سجلات Android Run 120 و119 وDirectory Probe Runs 26 و25، وجميعها انتهت بالفشل قبل اكتمال التحقق.
- سبب الفشل المثبت في سجل المترجم:
  - وسيط `max_bytes` أُضيف بالخطأ إلى توقيع `nativeEntryExistsAt` قرب السطر 183، ولم تستخدمه الدالة، فاعتبره المترجم خطأ بسبب `-Werror,-Wunused-parameter`.
  - دالة `nativeReadFileAt` قرب السطر 433 لم تتلقَّ الوسيط في توقيعها، رغم استخدامه لاحقاً في فحص الحد قرب السطر 462، فظهر `use of undeclared identifier 'max_bytes'`.
- تجميع C توقف عند هذه الأخطاء؛ لذلك لم تُنفّذ اختبارات Android المطلوبة في هذه التشغيلات، ولا يجوز اعتبارها فشلاً في منطق الاختبارات نفسها.

### 18.2 التصحيح المنفذ
- أُعيد توقيع `nativeEntryExistsAt` إلى وسيطاته الأصلية دون `max_bytes`.
- أُضيف `jint max_bytes` إلى توقيع `nativeReadFileAt` ليطابق تصريح JNI في Java:
  `nativeReadFileAt(int dirFd, String name, int maxBytes)`.
- لم تتغير حدود القراءة أو شروط التحقق أو منطق الملفات؛ هذا تصحيح تطابق توقيع C/JNI فقط.
- commit التصحيح: `ee96b64b1eb5de75748737d5d84da00d5bd2b999`.
- تحققنا بعد الحفظ من توقيعي الدالتين في الملف، ومن أن رأس الفرع `validation/daily-report-ledger-2026-12-11` يشير إلى هذا commit.

### 18.3 إعادة التحقق الآلية
- Android migration backup native compile and instrumentation Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49122994663
  - Job `151108308746` — `compile-android-plugin`.
- Android migration backup directory filesystem probe Run: https://github.com/yasser3381/mukhbiri-build/actions/runs/49122994623
  - Job `151108308853` — `directory-filesystem-probe`.
- عند تحديث هذا القسم، التشغيلان بحالة `in_progress` على commit `ee96b64b1eb5de75748737d5d84da00d5bd2b999`. لم تُعلن نتيجة نهائية، ولم يُسجل نجاح Instrumentation بعد.

### 18.4 نقطة الاستئناف
- تابع التشغيلين أعلاه حتى اكتمالهما، وافحص سجل تجميع C ثم سجل Instrumentation الفعلي.
- في Android Instrumentation، تحقق تحديداً من نجاح اختبار `durableReadBackSupportsBackupLargerThanOneMiB` واختبار `descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle`، بما في ذلك رفض الحد الافتراضي وقبول الحد الصريح.
- لا تكرر اختبارات UTF-8 أو أي اختبار سابق ناجح دون سبب جديد.
- بعد إغلاق CI فقط، واصل التدقيق المستقل في ثبات الحجم أثناء القراءة وتغير الملف بالتزامن، دون تعديل إضافي ما لم تظهر فجوة مثبتة واختبار regression محدد.
- يظل العمل محصوراً في مستودع `mukhbiri-build` وفرع التحقق؛ لا تعديل لمستودع التطبيق الإنتاجي، ولا تفعيل للتكامل، ولا دمج أو نشر إصدار.



## 19. إغلاق CI بعد إصلاح JNI ومراجعة سلامة القراءة أثناء التزامن

### 19.1 إغلاق تشغيل Android
- Android Run 49122994663: https://github.com/yasser3381/mukhbiri-build/actions/runs/49122994663
- commit المختبر: `ee96b64b1eb5de75748737d5d84da00d5bd2b999`.
- الحالة النهائية: `completed / success`.
- جميع خطوات الوظيفة `compile-android-plugin` نجحت، بما فيها تجميع الإضافة الأصلية، إعداد KVM، وتشغيل Android filesystem instrumentation.
- السجل يثبت `BUILD SUCCESSFUL` بعد التجميع، ثم `Starting 60 tests` و`Finished 60 tests`، ثم `BUILD SUCCESSFUL` بعد Instrumentation.
- راجعت وجود اختبار الحمولة الكبيرة `durableReadBackSupportsBackupLargerThanOneMiB` في ملف `MigrationBackupFilesystemInstrumentedTest.java` على رأس الفرع، كما راجعت وجود اختبار عقد القراءة العامة `descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle` في `MigrationBackupFileOpsProbeTest.java`. تشغيل مجموعة Instrumentation ذات الـ60 اختباراً اكتمل بنجاح؛ لا يعرض سجل Gradle أسماء كل اختبار منفرداً، لذا لا أنسب لكل اختبار سطراً منفصلاً في السجل.

### 19.2 إغلاق Directory filesystem probe
- Run 49122994623: https://github.com/yasser3381/mukhbiri-build/actions/runs/49122994623
- commit المختبر: `ee96b64b1eb5de75748737d5d84da00d5bd2b999`.
- الحالة النهائية: `completed / success`.
- اكتملت الاختبارات الستة من 6، وظهرت علامتا `PROBE_PASS` و`PROBE_EXTENDED_PASS`.
- السجل يتضمن نجاح رفض الحالات غير المكتملة، ورفض الإدخالات غير المتوقعة، وحماية مكونات symlink، وno-replace، وحالات الانهيار المنطقية، وسباق renameat2 الذي نتج عنه فائز واحد ورفض EEXIST للطرف الآخر مع بقاء مصدر الخاسر.

### 19.3 مراجعة تنفيذ nativeReadFileAt بعد إغلاق CI
- القراءة مرتبطة بمجلد مفتوح عبر `openat(dir_fd, ...)`، وتستخدم `O_NOFOLLOW` و`O_CLOEXEC` و`O_NONBLOCK`، ثم تفحص `fstat` وأن الملف regular.
- يتم التحقق من أن `max_bytes` موجب ولا يتجاوز `27 MiB + 1024`، وأن `st_size` لا يتجاوز الحد. الحد الافتراضي في Java ما زال 1 MiB؛ وحد النسخة الاحتياطية الصريح هو وحده الذي يمرر `MAX_STORED_BYTES`.
- القراءة تتم من descriptor نفسه حتى الحجم الذي أعاده `fstat`. EOF قبل استكمال هذا الحجم يعامل كـ `EIO`، ثم تُقرأ بايت إضافية لاكتشاف نمو الملف قبل نهاية القراءة. هذا يعالج حالات التقليص أو الزيادة التي تُلاحظ أثناء نافذة القراءة، كما أن استبدال اسم المسار بعد `openat` لا يبدل inode الذي يشير إليه descriptor المفتوح.
- أحجام القراءة محدودة إلى 27 MiB + 1024، وهي أصغر كثيراً من حدود `jsize` و`jint`، والتحويل إلى `jsize` وتخصيص الذاكرة يجريان بعد فحص الحجم؛ لا تظهر هنا مشكلة overflow حسابية ضمن الحد الحالي.
- حدّ المراجعة: لا يضمن هذا النمط لقطة ذرية للمحتوى إذا قام كاتب متزامن بتعديل بايتات الملف نفسه مع إبقاء الحجم ثابتاً أثناء القراءة؛ فـ `fstat` الأول وفحص البايت الإضافية لا يكشفان بالضرورة كل تعديل in-place. لم أضف قفلاً أو مقارنة timestamps كحل متسرع، لأن ضمان snapshot يحتاج تحديد نموذج التهديد وملكية الملف وسلوك الكتابة أولاً. هذه نقطة تصميم/اختبار منفصلة وليست فشلاً في CI الحالي.

### 19.4 النتيجة ونقطة الاستئناف
- إصلاح توقيع JNI اجتاز تجميع C و60 اختبار Android Instrumentation، كما اجتاز Directory Probe الاختبارات الستة.
- لا توجد حاجة لإعادة تشغيل Run 120 أو Run 119 أو Runs 25/26؛ هذه كانت محاولات أقدم وفشلت قبل التصحيح، بينما التشغيلان أعلاه اختبرا commit المصحح نفسه.
- الخطوة التالية هي مراجعة ملكية ملف النسخة الاحتياطية ومسار الكتابة/النشر لتحديد ما إذا كان تعديل الملف بالتزامن ممكناً ضمن نموذج التشغيل، ثم تصميم اختبار يثبت أو ينفي إمكانية تغيير المحتوى أثناء read-back. لا تضف قفلاً أو تغير صيغة النسخة الاحتياطية دون دليل.
- لا تعديل لمستودع التطبيق الإنتاجي، ولا تفعيل للتكامل، ولا دمج أو نشر إصدار.
