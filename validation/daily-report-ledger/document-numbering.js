'use strict';
(function(root){
  function parse(value, fallbackYear){
    var raw=String(value==null?'':value).trim(),m,year='',number=0;
    m=raw.match(/^(\d{4})\s*\/\s*(\d{1,6})$/);
    if(m){year=m[1];number=Number(m[2]);}
    else if((m=raw.match(/^(\d{1,6})\s*\/\s*(\d{4})$/))){number=Number(m[1]);year=m[2];}
    else if((m=raw.match(/^(\d{4})-(\d{1,6})$/))){year=m[1];number=Number(m[2]);}
    else if((m=raw.match(/^(?:خ|ع)-(\d{4})-(\d{1,6})$/))){year=m[1];number=Number(m[2]);}
    else if(/^\d{1,6}$/.test(raw)){year=String(fallbackYear||'');number=Number(raw);}
    if(!/^\d{4}$/.test(year)||!Number.isSafeInteger(number)||number<1)return null;
    return {year:year,number:number,value:format(number,year)};
  }

  function normalizeAcademicYear(value){
    var m=String(value==null?'':value).match(/(\d{4})\s*\/\s*(\d{4})/);
    if(!m)return '';
    var a=Number(m[1]),b=Number(m[2]);
    if(!Number.isInteger(a)||!Number.isInteger(b)||a===b)return '';
    return Math.max(a,b)+'/'+Math.min(a,b);
  }
  function validIsoDate(value){
    var raw=String(value==null?'':value),m=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if(!m)return false;
    var y=Number(m[1]),month=Number(m[2]),day=Number(m[3]),date=new Date(Date.UTC(y,month-1,day));
    return date.getUTCFullYear()===y&&date.getUTCMonth()===month-1&&date.getUTCDate()===day;
  }
  function normalizeAcademicPeriod(academicYear,period){
    if(!period||typeof period!=='object')return null;
    var key=normalizeAcademicYear(period.academicYear||period.schoolYear||period.year||academicYear);
    var expected=normalizeAcademicYear(academicYear),start=String(period.startDate||period.start||''),end=String(period.endDate||period.end||'');
    if(!key||key!==expected||!validIsoDate(start)||!validIsoDate(end)||start>end)return null;
    return {key:key,start:start,end:end,custom:true};
  }
  function academicPeriodsOverlap(first,second){
    if(!first||!second)return false;
    var a=normalizeAcademicPeriod(first.academicYear||first.schoolYear,first);
    var b=normalizeAcademicPeriod(second.academicYear||second.schoolYear,second);
    if(!a||!b||a.key===b.key)return false;
    return a.start<=b.end&&b.start<=a.end;
  }
  function academicYearBounds(value,period){
    var key=normalizeAcademicYear(value);
    if(period){var custom=normalizeAcademicPeriod(key,period);return custom;}
    var parts=key.split('/');
    if(!key)return null;
    var upper=Number(parts[0]),lower=Number(parts[1]);
    return {key:key,startYear:lower,endYear:upper,start:lower+'-09-01',end:upper+'-08-31',custom:false};
  }
  function academicYearForDate(date,configuredYear,period){
    var raw=String(date||''),iso=raw.slice(0,10);
    if(!validIsoDate(iso))return '';
    if(period){
      var bounds=academicYearBounds(configuredYear,period);
      return bounds&&iso>=bounds.start&&iso<=bounds.end?bounds.key:'';
    }
    var m=iso.match(/^(\d{4})-(\d{2})-\d{2}$/);
    if(!m)return '';
    var y=Number(m[1]),month=Number(m[2]);
    return month>=9?(y+1)+'/'+y:y+'/'+(y-1);
  }
  function formatAcademic(number,academicYear){
    var key=normalizeAcademicYear(academicYear),n=Number(number);
    if(!key||!Number.isSafeInteger(n)||n<1)return '';
    return key+'-'+String(n).padStart(3,'0');
  }
  function parseAcademic(value){
    var raw=String(value==null?'':value).trim();
    var m=raw.match(/^(\d{4})\s*\/\s*(\d{4})\s*-\s*(\d{1,6})$/);
    if(!m)return null;
    var key=normalizeAcademicYear(m[1]+'/'+m[2]),n=Number(m[3]);
    if(!key||!Number.isSafeInteger(n)||n<1)return null;
    return {academicYear:key,number:n,value:formatAcademic(n,key),legacy:false};
  }
  function parseDaily(value,academicYear,calendarYear){
    var key=normalizeAcademicYear(academicYear),academic=parseAcademic(value);
    if(academic&&academic.academicYear===key)return academic;
    var old=parse(value,calendarYear);
    if(old&&String(old.year)===String(calendarYear))return {academicYear:key,number:old.number,value:String(value).trim(),legacy:true};
    return null;
  }
  function nextAcademicNumber(academicYear,entries,sequences){
    var key=normalizeAcademicYear(academicYear),used=(Array.isArray(entries)?entries:[]).map(function(entry){return Number(entry&&entry.number);}).filter(function(n){return Number.isSafeInteger(n)&&n>0;});
    var max=used.length?Math.max.apply(Math,used):0,stored=Number(sequences&&sequences[key]);
    var candidate=Math.max(max+1,Number.isSafeInteger(stored)&&stored>0?stored:1);
    while(used.indexOf(candidate)>=0)candidate++;
    return {number:candidate,next:candidate+1,value:formatAcademic(candidate,key)};
  }

  function kindFromTitle(title){
    var value=String(title||'').replace(/\s+/g,' ').trim();
    if(!value)return '';
    if(/بطاق(?:ة|ات)\s*(?:الجرد|جرد|المخزون)/i.test(value))return '';
    if(/التقرير\s*اليومي\s*للمخبر|وصل\s*خروج|طلب\s*استعارة/i.test(value))return '';
    if(/سجل\s*الجرد(?!\s*حسب\s*التصنيف)/i.test(value))return 'asset-register-report';
    if(/سجل\s*جرد\s*الأجهزة|جرد\s*الأجهزة/i.test(value))return 'asset-register-report';
    if(/وثيقة\s*إتلاف|تقرير\s*الإتلاف|تقرير\s*إتلاف|تقرير\s*اتلاف/i.test(value))return 'damage-report';
    if(/المحاليل\s*حسب\s*التصنيف/i.test(value))return 'chemical-category-report';
    if(/تقرير\s*الصلاحية|المحاليل\s*المنتهية|المحاليل\s*القاربة\s*على\s*الانتهاء/i.test(value))return 'chemical-expiry-report';
    if(/تقرير\s*التحليلات/i.test(value))return 'chemical-analytics-report';
    if(/قائمة\s*السلامة/i.test(value))return 'safety-checklist-report';
    if(/تقرير\s*حوادث\s*السلامة/i.test(value))return 'safety-incidents-report';
    if(/سجل\s*التنسيق\s*في\s*المخبر\s*العلمي/i.test(value))return 'coordination-minutes-report';
    if(/البرنامج\s*الأسبوعي\s*للأساتذة/i.test(value))return 'weekly-teacher-schedule-report';
    if(/البرنامج\s*الأسبوعي\s*للمخبر/i.test(value))return 'weekly-lab-program';
    if(/البرنامج\s*الأسبوعي\s*للقسم/i.test(value))return 'weekly-section-program';
    if(/البرامج\s*الفردية/i.test(value))return 'weekly-teacher-program';
    if(/البرنامج\s*الأسبوعي\s*العام/i.test(value))return 'weekly-general-program';
    if(/ملخص\s*الإشغال/i.test(value))return 'weekly-occupancy-summary';
    if(/البرنامج\s*الأسبوعي/i.test(value))return 'weekly-program';
    if(/تقرير\s*النواقص/i.test(value))return 'stock-shortage-report';
    if(/تقرير\s*إقفال|أعمال\s*نهاية\s*السنة/i.test(value))return 'stock-year-closure-report';
    if(/التقرير\s*الشامل\s*لحالة\s*المخزون/i.test(value))return 'comprehensive-stock-report';
    if(/طلب\s*تزويد\s*المخبر/i.test(value))return 'supply-request';
    if(/بطاقة\s*طلب\s*الوسائل/i.test(value))return 'material-request-card';
    if(/خريطة\s*الاستعمال/i.test(value))return 'usage-map';
    if(/تقييم\s*تجربة/i.test(value))return 'experiment-evaluation';
    if(/تقارير\s*النشاطات\s*حسب\s*الأستاذ/i.test(value))return 'teacher-activity-report';
    if(/التقرير\s*المجم/i.test(value))return 'daily-aggregate-report';
    if(/التقرير\s*التفصيلي\s*للأساتذة|تقرير\s*الأستاذ/i.test(value))return 'teacher-performance-report';
    if(/التقرير\s*التحليلي/i.test(value))return 'lab-analytics-report';
    if(/تقرير\s*المخزون\s*حسب\s*الفئة/i.test(value))return 'stock-category-report';
    if(/تقرير\s*محتويات\s*المخبر/i.test(value))return 'lab-contents-report';
    if(/تقرير\s*سجل\s*الجرد\s*حسب\s*التصنيف/i.test(value))return 'asset-classification-report';
    if(/إحصائيات|الاحصائيات/i.test(value))return 'statistics-report';
    if(/محضر/i.test(value))return 'minutes-report';
    if(/كشف/i.test(value))return 'statement-report';
    if(/حوصلة/i.test(value))return 'summary-report';
    if(/تقارير|تقرير|التقرير/i.test(value))return value;
    return '';
  }
  function format(number,year){return String(year)+'/'+String(number).padStart(3,'0');}
  function usedNumbers(records,year,excludeId){
    var used=[];
    (Array.isArray(records)?records:[]).forEach(function(r){
      if(!r||String(r.id||'')===String(excludeId||'')&&excludeId!=null)return;
      var p=parse(r.number,year);
      if(p&&p.year===String(year))used.push(p.number);
    });
    return used;
  }
  function next(kind,year,records,sequences){
    year=String(year||'');var used=usedNumbers(records,year),max=used.length?Math.max.apply(Math,used):0;
    var map=sequences&&sequences[kind]||{},stored=Number(map[year]),candidate=Number.isSafeInteger(stored)&&stored>0?stored:max+1;
    while(used.indexOf(candidate)>=0)candidate++;
    return format(candidate,year);
  }
  function commit(kind,year,requested,records,sequences,excludeId){
    year=String(year||'');var p=parse(requested,year);
    if(!p)return {ok:false,reason:'invalid',message:'أدخل الرقم بصيغة 2026/001 أو رقماً من دون السنة.'};
    if(p.year!==year)return {ok:false,reason:'year',message:'سنة رقم الوثيقة يجب أن تطابق سنة الوثيقة.'};
    var used=usedNumbers(records,year,excludeId),max=used.length?Math.max.apply(Math,used):0;
    if(used.indexOf(p.number)>=0)return {ok:false,reason:'duplicate',message:'هذا الرقم مستخدم مسبقاً في الوثائق من النوع نفسه.'};
    sequences=sequences||{};sequences[kind]=sequences[kind]||{};sequences[kind][year]=p.number+1;
    return {ok:true,number:format(p.number,year),next:format(p.number+1,year),sequence:p.number+1};
  }
  function recordDate(record){
    if(!record||typeof record!=='object')return '';
    return String(record.date||record.exitDate||record.from||record.createdAt||record.closedOn||'').slice(0,10);
  }
  function hasAcademicPeriodUsage(state,academicYear,period){
    if(!state||typeof state!=='object')return false;
    var bounds=academicYearBounds(academicYear,period),key=normalizeAcademicYear(academicYear);
    if(!bounds||!key)return false;
    function belongs(record){
      if(!record||typeof record!=='object')return false;
      var recordYear=normalizeAcademicYear(record.academicYear||'');
      if(recordYear)return recordYear===key;
      var date=recordDate(record);
      return validIsoDate(date)&&date>=bounds.start&&date<=bounds.end;
    }
    var collections=[
      state.dailyReports,state.damageReports,state.exitDocuments,state.loanDocuments
    ];
    if(collections.some(function(list){return Array.isArray(list)&&list.some(belongs);}))return true;
    if(Object.keys(state.dailyReportNumbers||{}).some(function(date){
      return validIsoDate(date)&&date>=bounds.start&&date<=bounds.end;
    }))return true;
    if(Object.keys(state.reportDocumentNumbers||{}).some(function(kind){
      var list=state.reportDocumentNumbers[kind];
      return Array.isArray(list)&&list.some(belongs);
    }))return true;
    function hasAdvancedSequence(sequences){
      return Object.keys(sequences||{}).some(function(kind){
        var value=sequences[kind]&&Number(sequences[kind][key]);
        return Number.isSafeInteger(value)&&value>1;
      });
    }
    return hasAdvancedSequence(state.documentNumberSequences)||hasAdvancedSequence(state.reportDocumentSequences);
  }
  function academicUsedNumbers(records,academicYear,excludeId){
    var key=normalizeAcademicYear(academicYear),used=[];
    (Array.isArray(records)?records:[]).forEach(function(record){
      if(!record||excludeId!=null&&String(record.id||'')===String(excludeId))return;
      var date=recordDate(record),recordYear=normalizeAcademicYear(record.academicYear||'');
      if(recordYear&&recordYear!==key)return;
      if(!recordYear&&date&&academicYearForDate(date,key)!==key)return;
      var raw=record.number!=null?record.number:record.no;
      var academic=parseAcademic(raw);
      if(academic){if(academic.academicYear===key)used.push(academic.number);return;}
      var calendarYear=date.slice(0,4),legacy=parse(raw,calendarYear);
      if(legacy&&legacy.year===calendarYear&&(!date||academicYearForDate(date,key)===key))used.push(legacy.number);
    });
    return used;
  }
  function nextAcademicDocumentNumber(kind,academicYear,records,sequences){
    var key=normalizeAcademicYear(academicYear),used=academicUsedNumbers(records,key),max=used.length?Math.max.apply(Math,used):0;
    var map=sequences&&sequences[kind]||{},stored=Number(map[key]);
    var candidate=Math.max(max+1,Number.isSafeInteger(stored)&&stored>0?stored:1);
    while(used.indexOf(candidate)>=0)candidate++;
    return {number:candidate,next:candidate+1,value:formatAcademic(candidate,key)};
  }
  function commitAcademic(kind,academicYear,requested,records,sequences,excludeId){
    var key=normalizeAcademicYear(academicYear),raw=String(requested==null?'':requested).trim(),parsed=parseAcademic(raw);
    if(!key)return {ok:false,reason:'year',message:'تعذر تحديد السنة الدراسية للوثيقة.'};
    if(!parsed&&/^\d{1,6}$/.test(raw))parsed={academicYear:key,number:Number(raw)};
    if(!parsed||!Number.isSafeInteger(parsed.number)||parsed.number<1)return {ok:false,reason:'invalid',message:'أدخل الرقم بصيغة '+key+'-001 أو رقماً تسلسلياً صحيحاً.'};
    if(parsed.academicYear!==key)return {ok:false,reason:'year',message:'السنة الدراسية في رقم الوثيقة لا تطابق تاريخ الوثيقة.'};
    var used=academicUsedNumbers(records,key,excludeId);
    if(used.indexOf(parsed.number)>=0)return {ok:false,reason:'duplicate',message:'هذا الرقم مستخدم مسبقاً في وثيقة أخرى من النوع نفسه خلال السنة الدراسية نفسها.'};
    sequences=sequences||{};sequences[kind]=sequences[kind]||{};sequences[kind][key]=parsed.number+1;
    return {ok:true,number:formatAcademic(parsed.number,key),next:formatAcademic(parsed.number+1,key),sequence:parsed.number+1};
  }

  function dailyArchiveRows(dailyReports,dailyReportNumbers){
    var grouped={};
    (Array.isArray(dailyReports)?dailyReports:[]).forEach(function(row){
      if(!row||!/^\d{4}-\d{2}-\d{2}$/.test(String(row.date||'')))return;
      var date=String(row.date).slice(0,10);
      if(!grouped[date])grouped[date]={date:date,number:'',count:0};
      grouped[date].count++;
      if(!grouped[date].number&&row.no!=null&&String(row.no).trim())grouped[date].number=String(row.no);
    });
    Object.keys(dailyReportNumbers||{}).forEach(function(date){
      if(!/^\d{4}-\d{2}-\d{2}$/.test(String(date)))return;
      if(!grouped[date])grouped[date]={date:date,number:'',count:0};
      var saved=dailyReportNumbers[date];
      if(saved!=null&&String(saved).trim())grouped[date].number=String(saved);
    });
    return Object.keys(grouped).sort(function(a,b){return b.localeCompare(a);}).map(function(date){return grouped[date];});
  }
  function resolveDailyNumber(date,currentNumber,entries,sequences,academicYear){
    var current=String(currentNumber==null?'':currentNumber).trim();
    if(current)return {number:current,next:Number(sequences&&sequences[normalizeAcademicYear(academicYear)])||1,allocated:false};
    var key=normalizeAcademicYear(academicYear);
    if(!key)return {number:'—',next:1,allocated:false};
    var latest=(Array.isArray(entries)?entries:[]).filter(function(entry){
      return entry&&String(entry.date||'').slice(0,10)!==String(date||'').slice(0,10);
    }).map(function(entry){
      var entryDate=String(entry.date||'').slice(0,10),raw=entry.number!=null?entry.number:entry.no;
      var parsed=parseDaily(raw,key,entryDate.slice(0,4));
      return {date:entryDate,number:parsed?parsed.number:0};
    }).filter(function(entry){return validIsoDate(entry.date)&&Number.isSafeInteger(entry.number)&&entry.number>0;})
      .sort(function(a,b){return a.date.localeCompare(b.date);});
    // The next report follows the newest saved archive row, not the largest historical
    // number or a stale sequence counter. This keeps manual corrections authoritative.
    var last=latest.length?latest[latest.length-1]:null;
    var used=latest.map(function(entry){return entry.number;});
    var next=(last?last.number:0)+1;
    while(used.indexOf(next)>=0)next++;
    return {number:formatAcademic(next,key),next:next+1,allocated:true};
  }
  var api={parse:parse,format:format,next:next,commit:commit,usedNumbers:usedNumbers,dailyArchiveRows:dailyArchiveRows,resolveDailyNumber:resolveDailyNumber,kindFromTitle:kindFromTitle,normalizeAcademicYear:normalizeAcademicYear,validIsoDate:validIsoDate,normalizeAcademicPeriod:normalizeAcademicPeriod,academicPeriodsOverlap:academicPeriodsOverlap,academicYearBounds:academicYearBounds,academicYearForDate:academicYearForDate,formatAcademic:formatAcademic,parseAcademic:parseAcademic,parseDaily:parseDaily,nextAcademicNumber:nextAcademicNumber,recordDate:recordDate,hasAcademicPeriodUsage:hasAcademicPeriodUsage,academicUsedNumbers:academicUsedNumbers,nextAcademicDocumentNumber:nextAcademicDocumentNumber,commitAcademic:commitAcademic};
  if(typeof module==='object'&&module.exports)module.exports=api;
  if(root)root.MukhbiriDocumentNumbering=api;
})(typeof window!=='undefined'?window:globalThis);
