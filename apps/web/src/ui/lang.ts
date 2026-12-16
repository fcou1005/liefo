import { useSyncExternalStore } from 'react';

/**
 * Driver app in English (D-247), Turkish and Arabic (D-282): the main controls and headings, the messages after a
 * push button and the fixed refusals of the server (D-283). Other texts stay German; the choice is kept per phone in
 * localStorage, the server learns it for the pushes (D-264). Arabic is written right to left.
 */
export type Lang = 'de' | 'en' | 'tr' | 'ar';
export const LANGS: { id: Lang; label: string }[] = [
  { id: 'de', label: 'DE' },
  { id: 'en', label: 'EN' },
  { id: 'tr', label: 'TR' },
  { id: 'ar', label: 'AR' },
];

const KEY = 'liefo-driver-lang';

/** German text → [English, Turkish, Arabic]; {x} are filled in by trf. */
const TEXTS: Record<string, [string, string, string]> = {
  'Fahrer-App': ['Driver app', 'Sürücü uygulaması', 'تطبيق السائق'],
  'Meine Daten herunterladen': ['Download my data', 'Verilerimi indir', 'تنزيل بياناتي'],
  'Sonntage: noch {n} in diesem Jahr möglich (15 bleiben frei, Arbeitszeitgesetz).': [
    'Sundays: {n} more possible this year (15 stay free by law).',
    'Pazar günleri: bu yıl {n} tane daha mümkün (yasaya göre 15 serbest kalır).',
    'أيام الأحد: يمكن {n} أخرى هذا العام (15 تبقى حرة بحكم القانون).',
  ],
  'Bitte antworten bis {at}.': ['Please answer by {at}.', 'Lütfen {at} saatine kadar yanıtla.', 'يرجى الرد قبل {at}.'],
  'Wichtig: bitte bestätigen': ['Important: please confirm', 'Önemli: lütfen onayla', 'مهم: يرجى التأكيد'],
  'Gelesen und verstanden': ['Read and understood', 'Okudum ve anladım', 'قرأت وفهمت'],
  'Schnitt der letzten 24 Wochen: {h} h pro Woche.': ['Average of the last 24 weeks: {h} h a week.', 'Son 24 haftanın ortalaması: haftada {h} saat.', 'متوسط آخر 24 أسبوعًا: {h} ساعة في الأسبوع.'],
  'Mehr als 48 h – sprich mit der Disposition.': ['More than 48 h – talk to dispatch.', '48 saatten fazla – sevkiyatla konuş.', 'أكثر من 48 ساعة – تحدث مع قسم التوزيع.'],
  Krankmeldungen: ['Sick notes', 'Hastalık bildirimleri', 'الإبلاغ عن المرض'],
  'eAU liegt vor': ['sick note received', 'rapor alındı', 'تم استلام الشهادة المرضية'],
  'eAU noch nicht abgerufen – bitte beim Arzt melden lassen': [
    'sick note not received yet – please ask your doctor',
    'rapor henüz alınmadı – lütfen doktoruna sor',
    'لم تُستلم الشهادة المرضية بعد – يرجى مراجعة الطبيب',
  ],
  'Meine Nachrichten': ['My messages', 'Mesajlarım', 'رسائلي'],
  'Keine Nachrichten in den letzten 30 Tagen.': ['No messages in the last 30 days.', 'Son 30 günde mesaj yok.', 'لا توجد رسائل في آخر 30 يومًا.'],
  'an alle': ['to all', 'herkese', 'إلى الجميع'],
  'an dich': ['to you', 'sana', 'إليك'],
  Wichtig: ['Important', 'Önemli', 'مهم'],
  Antwort: ['Answer', 'Yanıt', 'الرد'],
  'Noch krank bis …': ['Still sick until …', 'Şu tarihe kadar hâlâ hasta …', 'ما زلت مريضًا حتى …'],
  'Krankmeldung verlängert. Gute Besserung!': ['Sick note extended. Get well soon!', 'Hastalık bildirimi uzatıldı. Geçmiş olsun!', 'تم تمديد الإجازة المرضية. تمنياتنا بالشفاء!'],
  'Ungelesene Nachrichten': ['Unread messages', 'Okunmamış mesajlar', 'رسائل غير مقروءة'],
  'Eigene Antwort …': ['Your own answer …', 'Kendi yanıtın …', 'ردك الخاص …'],
  'Diese Woche noch bis zu {h} h möglich (höchstens 60 h pro Woche, im Schnitt 48 h).': [
    'Up to {h} h more possible this week (60 h a week at most, 48 h on average).',
    'Bu hafta en fazla {h} saat daha mümkün (haftada en çok 60 saat, ortalama 48 saat).',
    'يمكن حتى {h} ساعة إضافية هذا الأسبوع (60 ساعة أسبوعيًا كحد أقصى، 48 ساعة في المتوسط).',
  ],
  'Kind krank': ['Child sick', 'Çocuk hasta', 'الطفل مريض'],
  Senden: ['Send', 'Gönder', 'إرسال'],
  'Kind krank gemeldet. Gute Besserung!': ['Child sick reported. Get well soon!', 'Çocuk hasta bildirildi. Geçmiş olsun!', 'تم الإبلاغ عن مرض الطفل. تمنياتنا بالشفاء!'],
  'Auf deine Antwort „{text}“:': ['To your answer “{text}”:', 'Yanıtına „{text}“:', 'ردًا على ردك „{text}“:'],
  'zu viel für diese Woche (noch {h})': ['too much for this week ({h} left)', 'bu hafta için fazla (kalan {h})', 'أكثر من المسموح هذا الأسبوع (المتبقي {h})'],
  'danach noch {h} in dieser Woche': ['{h} left this week after it', 'sonrasında bu hafta {h} kalır', 'يتبقى بعدها {h} هذا الأسبوع'],
  'Bargeld im Monat': ['Cash this month', 'Bu ayki nakit', 'النقد هذا الشهر'],
  Du: ['You', 'Sen', 'أنت'],
  'Meine Unterweisungen': ['My instructions', 'Talimatlarım', 'تعليماتي'],
  'noch nicht bestätigt': ['not confirmed yet', 'henüz onaylanmadı', 'لم يتم التأكيد بعد'],
  'Stimmt nicht': ['Not right', 'Doğru değil', 'غير صحيح'],
  'Was stimmt nicht?': ['What is wrong?', 'Ne yanlış?', 'ما الخطأ؟'],
  'Von dir als „stimmt nicht“ gemeldet am {at}: {why}': ['Reported by you as not right on {at}: {why}', '{at} tarihinde yanlış olarak bildirdin: {why}', 'أبلغت بأنه غير صحيح في {at}: {why}'],
  'Urlaub {year}: mindestens {n} Tage nach Gesetz bei Ø {w} Tagen pro Woche, eingetragen {taken}, übrig {left}.': [
    'Leave {year}: at least {n} days by law at {w} days a week on average, entered {taken}, left {left}.',
    'İzin {year}: haftada ortalama {w} günde yasaya göre en az {n} gün, girilen {taken}, kalan {left}.',
    'الإجازة {year}: {n} أيام على الأقل حسب القانون بمعدل {w} أيام في الأسبوع، المسجل {taken}، المتبقي {left}.',
  ],
  'Eingetragen – in dieser Woche gehen für dich aber nur noch {h} (höchstens 60 h).': [
    'Saved – but only {h} are left for you this week (60 h at most).',
    'Kaydedildi – ama bu hafta senin için yalnızca {h} kaldı (en fazla 60 saat).',
    'تم الحفظ – لكن تبقى لك هذا الأسبوع {h} فقط (60 ساعة كحد أقصى).',
  ],
  kassiert: ['collected', 'tahsil edildi', 'تم تحصيله'],
  abgegeben: ['handed over', 'teslim edildi', 'تم تسليمه'],
  offen: ['open', 'açık', 'متبقٍ'],
  'Du hast gerade Urlaub: Mit eAU vom Arzt bekommst du diese Tage als Urlaub zurück.': [
    'You are on leave: with a sick note from the doctor you get these days back as leave.',
    'Şu an izindesin: doktor raporuyla bu günleri izin olarak geri alırsın.',
    'أنت في إجازة الآن: مع إشعار مرضي من الطبيب تستعيد هذه الأيام كإجازة.',
  ],
  'Zuschläge:': ['Extra pay:', 'Ek ödemeler:', 'علاوات:'],
  'ab 14 Uhr': ['from 2 pm', "saat 14'ten itibaren", 'من الساعة 14'],
  'Kind krank {year}: {used} von {limit} Tagen Kinderkrankengeld.': [
    'Sick child {year}: {used} of {limit} days of child sick pay.',
    'Çocuk hasta {year}: {limit} günlük çocuk hastalık parasının {used} günü.',
    'طفل مريض {year}: {used} من {limit} أيام بدل مرض الطفل.',
  ],
  'Aufstockung auf Mindestlohn': ['Top-up to the minimum wage', 'Asgari ücrete tamamlama', 'تكملة إلى الحد الأدنى للأجور'],
  '{n} Tage wegen Krankheit mit eAU zurückgebucht.': ['{n} days given back for sickness with a sick note.', 'Raporlu hastalık nedeniyle {n} gün iade edildi.', 'أعيدت {n} أيام بسبب المرض مع إشعار طبي.'],
  'Aus {y} übertragen: noch {n} Tage bis 31.03.': ['Carried over from {y}: {n} days left until 31 March.', '{y} yılından devreden: 31.03.\'e kadar {n} gün.', 'مرحّل من {y}: تبقى {n} أيام حتى 31.03.'],
  'Antwort der Disposition: bleibt so – {text}': ['Dispatch answered: it stays – {text}', 'Dispeçerin yanıtı: böyle kalıyor – {text}', 'رد الإدارة: يبقى كما هو – {text}'],
  'Die Disposition hat korrigiert – bitte neu bestätigen.': ['Dispatch corrected it – please confirm again.', 'Dispeçer düzeltti – lütfen tekrar onayla.', 'قامت الإدارة بالتصحيح – يرجى التأكيد مرة أخرى.'],
  'Ruhezeit: nach deiner Schicht heute frühestens wieder {day} ab {time}.': ['Rest: after your shift today not before {day} at {time}.', 'Dinlenme: bugünkü vardiyandan sonra en erken {day} {time}.', 'الراحة: بعد ورديتك اليوم ليس قبل {day} الساعة {time}.'],
  Urlaubsantrag: ['Leave request', 'İzin talebi', 'طلب إجازة'],
  genehmigt: ['granted', 'onaylandı', 'تمت الموافقة'],
  Zurückziehen: ['Withdraw', 'Geri çek', 'سحب'],
  'Urlaub von': ['Leave from', 'İzin başlangıcı', 'الإجازة من'],
  'Urlaub bis': ['Leave until', 'İzin bitişi', 'الإجازة حتى'],
  'Notiz (optional)': ['Note (optional)', 'Not (isteğe bağlı)', 'ملاحظة (اختياري)'],
  Beantragen: ['Request', 'Talep et', 'اطلب'],
  'Urlaub beantragen': ['Request leave', 'İzin talep et', 'طلب إجازة'],
  'Meine Arbeitszeiten (2 Jahre)': ['My work times (2 years)', 'Çalışma saatlerim (2 yıl)', 'أوقات عملي (سنتان)'],
  'Bargeld stimmt': ['Cash is right', 'Nakit doğru', 'النقد صحيح'],
  '✓ Von dir bestätigt am {at}': ['✓ Confirmed by you on {at}', '✓ {at} tarihinde onayladın', '✓ أكدته في {at}'],
  'Seit deiner Bestätigung geändert.': ['Changed since you confirmed.', 'Onayından sonra değişti.', 'تغيّر منذ تأكيدك.'],
  Abmelden: ['Log out', 'Çıkış yap', 'تسجيل الخروج'],
  'Lade Fahrerdaten …': ['Loading driver data …', 'Sürücü verileri yükleniyor …', 'جارٍ تحميل بيانات السائق …'],
  'Schicht starten': ['Start shift', 'Vardiyayı başlat', 'بدء الوردية'],
  'Schicht beenden': ['End shift', 'Vardiyayı bitir', 'إنهاء الوردية'],
  Pause: ['Break', 'Mola', 'استراحة'],
  'Warte auf Aufträge …': ['Waiting for orders …', 'Sipariş bekleniyor …', 'في انتظار الطلبات …'],
  'Deine Tour': ['Your route', 'Turun', 'جولتك'],
  'Wann kannst du in den nächsten Tagen?': ['When can you work in the next days?', 'Önümüzdeki günlerde ne zaman çalışabilirsin?', 'متى يمكنك العمل في الأيام القادمة؟'],
  Eintragen: ['Add', 'Ekle', 'إضافة'],
  'Noch nichts eingetragen.': ['Nothing added yet.', 'Henüz bir şey eklenmedi.', 'لم تتم إضافة شيء بعد.'],
  'Von der Disposition ausgeschrieben': ['Offered by dispatch', 'Planlama tarafından ilan edildi', 'معروضة من الإدارة'],
  'Schichten zu vergeben': ['Shifts to take over', 'Devralınabilecek vardiyalar', 'ورديات للاستلام'],
  Übernehmen: ['Take', 'Al', 'استلام'],
  'Nur einen Teil': ['Only a part', 'Sadece bir kısmı', 'جزء فقط'],
  'Teil übernehmen': ['Take part', 'Kısmı al', 'استلام الجزء'],
  'Nein danke': ['No thanks', 'Hayır, teşekkürler', 'لا شكراً'],
  Gesehen: ['Seen', 'Görüldü', 'تمت المشاهدة'],
  'Bin dabei': ["I'm in", 'Geliyorum', 'أنا قادم'],
  '✓ dabei': ['✓ in', '✓ geliyor', '✓ قادم'],
  Standort: ['location', 'konum', 'الموقع'],
  kommt: ['coming', 'geliyor', 'قادم'],
  später: ['late', 'geç', 'متأخراً'],
  'Komme später': ['Running late', 'Geç kalacağım', 'سأتأخر'],
  'Komme später …': ['Running late …', 'Geç kalacağım …', 'سأتأخر …'],
  'Meine Anfragen': ['My requests', 'Taleplerim', 'طلباتي'],
  übernommen: ['taken', 'alındı', 'تم الاستلام'],
  abgelehnt: ['declined', 'reddedildi', 'مرفوض'],
  'keine Antwort': ['no answer', 'cevap yok', 'لا رد'],
  Absagen: ['Call off', 'İptal et', 'إلغاء'],
  'Zum Tausch anbieten': ['Offer for swap', 'Takas için sun', 'عرض للتبديل'],
  'Angebot zurückziehen': ['Withdraw offer', 'Teklifi geri çek', 'سحب العرض'],
  Zurückgeben: ['Give back', 'Geri ver', 'إرجاع'],
  'Heute keine Anfragen mehr': ['No more requests today', 'Bugün başka talep yok', 'لا طلبات أخرى اليوم'],
  'Wieder Anfragen bekommen': ['Get requests again', 'Tekrar talep al', 'استقبال الطلبات مجدداً'],
  'Kommende Sondertage': ['Upcoming special days', 'Yaklaşan özel günler', 'الأيام الخاصة القادمة'],
  'Meine Woche:': ['My week:', 'Haftam:', 'أسبوعي:'],
  Warteliste: ['Waiting list', 'Bekleme listesi', 'قائمة الانتظار'],
  austragen: ['leave', 'çık', 'مغادرة'],
  Platz: ['place', 'sıra', 'المركز'],
  bestätigt: ['confirmed', 'onaylandı', 'مؤكدة'],
  Schicht: ['Shift', 'Vardiya', 'وردية'],
  'Mein Monat': ['My month', 'Ayım', 'شهري'],
  Sprache: ['Language', 'Dil', 'اللغة'],
  // this round (D-286, D-288, D-290, D-293)
  'Ich fahre gern bei Regen': ['I like to ride in the rain', 'Yağmurda sürmeyi severim', 'أحب القيادة تحت المطر'],
  'Bei Regen-Lücken zuerst gefragt': ['Asked first when rain leaves gaps', 'Yağmur açıklarında önce sana sorulur', 'تُسأل أولاً عند نقص السائقين بسبب المطر'],
  'Regen ab {h} Uhr': ['Rain from {h}:00', 'Saat {h}:00 itibarıyla yağmur', 'مطر من الساعة {h}:00'],
  '30 Tage: „Bin dabei“ {c} von {r}': ['30 days: “I\'m in” {c} of {r}', '30 gün: „Geliyorum“ {r} içinden {c}', '30 يوماً: „أنا قادم“ {c} من {r}'],
  '{n}× später': ['{n}× late', '{n}× geç', '{n}× متأخراً'],
  'verpasst oder abgesagt: {m} von {s} Schichten': ['missed or called off: {m} of {s} shifts', 'kaçırılan veya iptal edilen: {s} vardiyadan {m}', 'فائتة أو ملغاة: {m} من {s} ورديات'],
  'Selten „Bin dabei“ heißt: bei offenen Schichten später gefragt.': [
    'Rarely “I\'m in” means: asked later for open shifts.',
    'Nadiren „Geliyorum“ demek: boş vardiyalarda daha sonra sorulursun.',
    'قلة „أنا قادم“ تعني: تُسأل لاحقاً عن الورديات المتاحة.',
  ],
  'Dir fehlen diese Woche noch {h} bis zu deinen Mindeststunden – bei offenen Schichten wirst du zuerst gefragt.': [
    'You still need {h} this week to reach your minimum hours – you are asked first for open shifts.',
    'Bu hafta asgari saatlerine ulaşmak için {h} daha eksik – boş vardiyalarda önce sana sorulur.',
    'ينقصك هذا الأسبوع {h} للوصول إلى ساعاتك الدنيا – تُسأل أولاً عن الورديات المتاحة.',
  ],
  'Heute {t} min Pause. Die Disposition sieht ab {h} h Schicht {m} min vor; bitte beim nächsten Mal einplanen.': [
    'Today {t} min break. Dispatch plans {m} min for shifts from {h} h; please plan it next time.',
    'Bugün {t} dk mola. Planlama {h} saat üzeri vardiyalarda {m} dk öngörüyor; lütfen bir dahaki sefere planla.',
    'استراحة اليوم {t} دقيقة. تخطط الإدارة {m} دقيقة للورديات من {h} ساعات؛ يرجى التخطيط لها في المرة القادمة.',
  ],
  // after a button on a push (D-164 and later)
  'Am Standort erkannt: als „Bin dabei“ gemeldet.': ['Location recognised: reported as “I\'m in”.', 'Konum tanındı: „Geliyorum“ olarak bildirildi.', 'تم التعرف على الموقع: تم الإبلاغ بـ„أنا قادم“.'],
  'Nicht übernommen:': ['Not taken:', 'Alınmadı:', 'لم يتم الاستلام:'],
  'Zugesagt, wartet auf Freigabe der Disposition.': ['Accepted, waiting for approval by dispatch.', 'Kabul edildi, planlamanın onayı bekleniyor.', 'تم القبول، بانتظار موافقة الإدارة.'],
  'Schicht übernommen.': ['Shift taken.', 'Vardiya alındı.', 'تم استلام الوردية.'],
  'Nicht gemeldet:': ['Not sent:', 'Bildirilmedi:', 'لم يتم الإبلاغ:'],
  'Danke, die Disposition weiß, dass du kommst.': ['Thanks, dispatch knows you are coming.', 'Teşekkürler, planlama geleceğini biliyor.', 'شكراً، الإدارة تعلم أنك قادم.'],
  'Gemeldet: du kommst 15 min später.': ['Sent: you will be 15 min late.', 'Bildirildi: 15 dk geç geleceksin.', 'تم الإبلاغ: ستتأخر 15 دقيقة.'],
  'Nicht gespeichert:': ['Not saved:', 'Kaydedilmedi:', 'لم يتم الحفظ:'],
  'Heute keine Anfragen mehr. Deine eigenen Schichten und Erinnerungen kommen trotzdem.': [
    'No more requests today. Your own shifts and reminders still come.',
    'Bugün başka talep yok. Kendi vardiyaların ve hatırlatmalar yine de gelir.',
    'لا طلبات أخرى اليوم. ستصلك ورديّاتك وتذكيراتك مع ذلك.',
  ],
  'Nicht abgesagt:': ['Not declined:', 'Reddedilmedi:', 'لم يتم الرفض:'],
  'Abgelehnt, Liefo fragt den Nächsten.': ['Declined, Liefo asks the next driver.', 'Reddedildi, Liefo sıradakine soruyor.', 'تم الرفض، Liefo يسأل السائق التالي.'],
  'Gemeldet: heute frei bis {t}.': ['Sent: free today until {t}.', 'Bildirildi: bugün {t} saatine kadar müsaitsin.', 'تم الإبلاغ: متاح اليوم حتى {t}.'],
  'Heute keine Anfragen mehr.': ['No more requests today.', 'Bugün başka talep yok.', 'لا طلبات أخرى اليوم.'],
  'Du bekommst wieder Anfragen.': ['You get requests again.', 'Yine talep alacaksın.', 'ستستقبل الطلبات مجدداً.'],
  'Schicht beendet.': ['Shift ended.', 'Vardiya bitti.', 'انتهت الوردية.'],
  'Nicht beendet:': ['Not ended:', 'Bitirilmedi:', 'لم يتم الإنهاء:'],
  // fixed refusals of the server (D-283)
  'Keine bestätigte Schicht an diesem Tag': ['No confirmed shift on this day', 'Bu gün onaylı vardiya yok', 'لا توجد وردية مؤكدة في هذا اليوم'],
  'Die Schicht hat schon begonnen.': ['The shift has already started.', 'Vardiya zaten başladı.', 'بدأت الوردية بالفعل.'],
  'Du hast an dem Tag schon eine Schicht.': ['You already have a shift that day.', 'O gün zaten bir vardiyan var.', 'لديك وردية بالفعل في ذلك اليوم.'],
  'Weniger als 12 Stunden vorher: bitte mit Grund absagen.': [
    'Less than 12 hours before: please call off with a reason.',
    '12 saatten az kaldı: lütfen bir sebep belirterek iptal et.',
    'أقل من 12 ساعة قبل البدء: يرجى الإلغاء مع ذكر السبب.',
  ],
  'Die Schicht hat vor über 30 Minuten begonnen.': ['The shift started more than 30 minutes ago.', 'Vardiya 30 dakikadan uzun süre önce başladı.', 'بدأت الوردية منذ أكثر من 30 دقيقة.'],
  'Schon vergeben – jemand war schneller.': ['Already taken – someone was faster.', 'Zaten alındı – biri daha hızlıydı.', 'تم استلامها بالفعل – كان أحدهم أسرع.'],
  'Ein Kollege war schneller; die Disposition entscheidet gerade.': ['A colleague was faster; dispatch is deciding.', 'Bir meslektaşın daha hızlıydı; planlama karar veriyor.', 'كان زميل أسرع؛ الإدارة تقرر الآن.'],
  'Du hast schon zugesagt; die Disposition gibt noch frei.': ['You already said yes; dispatch has yet to approve.', 'Zaten kabul ettin; planlama henüz onaylamadı.', 'لقد وافقت بالفعل؛ الإدارة لم توافق بعد.'],
  'Die Schicht hat schon begonnen. Bitte direkt bei der Disposition melden.': [
    'The shift has already started. Please contact dispatch directly.',
    'Vardiya zaten başladı. Lütfen doğrudan planlamaya bildir.',
    'بدأت الوردية بالفعل. يرجى التواصل مع الإدارة مباشرة.',
  ],
  'Diese Schicht ist nur für Fahrer, die selten fehlen oder absagen.': [
    'This shift is only for drivers who rarely miss or call off.',
    'Bu vardiya yalnızca nadiren gelmeyen veya iptal eden sürücüler için.',
    'هذه الوردية فقط للسائقين الذين نادراً ما يتغيبون أو يلغون.',
  ],
  'Die Schicht war dein Wunsch. Absagen geht mit Grund.': ['The shift was your wish. You can call it off with a reason.', 'Vardiya senin isteğindi. Bir sebeple iptal edebilirsin.', 'كانت الوردية برغبتك. يمكن الإلغاء مع ذكر السبب.'],
  'Diese Schicht ist dir gerade nicht angeboten.': ['This shift is not offered to you right now.', 'Bu vardiya şu anda sana önerilmiyor.', 'هذه الوردية غير معروضة عليك الآن.'],
  'Gerade ist sie einem anderen Fahrer angeboten.': ['It is offered to another driver right now.', 'Şu anda başka bir sürücüye öneriliyor.', 'إنها معروضة الآن على سائق آخر.'],
  'Schon erbeten: die Disposition entscheidet.': ['Already requested: dispatch decides.', 'Zaten talep edildi: planlama karar veriyor.', 'تم الطلب بالفعل: الإدارة تقرر.'],
  'Keine bestätigte Schicht heute': ['No confirmed shift today', 'Bugün onaylı vardiya yok', 'لا توجد وردية مؤكدة اليوم'],
  'Keine Warteliste zu dieser Schicht': ['No waiting list for this shift', 'Bu vardiya için bekleme listesi yok', 'لا توجد قائمة انتظار لهذه الوردية'],
  'Dieses Angebot gibt es nicht mehr': ['This offer no longer exists', 'Bu teklif artık yok', 'هذا العرض لم يعد موجوداً'],
  'Diese Schicht ist nicht mehr zu vergeben.': ['This shift is no longer available.', 'Bu vardiya artık müsait değil.', 'هذه الوردية لم تعد متاحة.'],
  'Sitzung abgelaufen, bitte neu anmelden': ['Session expired, please log in again', 'Oturum süresi doldu, lütfen tekrar giriş yap', 'انتهت الجلسة، يرجى تسجيل الدخول مجدداً'],
  'Grund mit 3 bis 120 Zeichen': ['Reason with 3 to 120 characters', '3 ile 120 karakter arası bir sebep', 'سبب من 3 إلى 120 حرفاً'],
  'Mindestens kann nicht über höchstens liegen.': ['The least cannot be above the most.', 'En az, en fazladan büyük olamaz.', 'لا يمكن أن يكون الحد الأدنى أعلى من الحد الأقصى.'],
  'Ganze Stunden, 1 bis 70 pro Woche': ['Whole hours, 1 to 70 per week', 'Tam saat, haftada 1 ile 70 arası', 'ساعات كاملة، من 1 إلى 70 أسبوعياً'],
  // refusals of the console's engine (driver actions)
  'Die Bestellung ist inzwischen fertig.': ['The order is ready by now.', 'Sipariş artık hazır.', 'الطلب جاهز الآن.'],
  'Du bist nicht an diesem Restaurant angemeldet.': ['You are not checked in at this restaurant.', 'Bu restoranda giriş yapmadın.', 'أنت غير مسجل في هذا المطعم.'],
  'Das ist nicht diese Bestellung. Bitte die Nummer auf dem Bon prüfen.': [
    'This is not that order. Please check the number on the receipt.',
    'Bu o sipariş değil. Lütfen fişteki numarayı kontrol et.',
    'هذا ليس الطلب الصحيح. يرجى التحقق من الرقم على الإيصال.',
  ],
  'Bitte die letzten 3 Zeichen der Bestellnummer eingeben.': ['Please enter the last 3 characters of the order number.', 'Lütfen sipariş numarasının son 3 karakterini gir.', 'يرجى إدخال آخر 3 أحرف من رقم الطلب.'],
  'Die GPS-Position ist unplausibel gesprungen und wurde verworfen.': [
    'The GPS position jumped implausibly and was discarded.',
    'GPS konumu mantıksız şekilde sıçradı ve yok sayıldı.',
    'قفز موقع GPS بشكل غير منطقي وتم تجاهله.',
  ],
  'Code falsch.': ['Wrong code.', 'Kod yanlış.', 'رمز خاطئ.'],
  'Bitte den 4-stelligen Code eingeben.': ['Please enter the 4-digit code.', 'Lütfen 4 haneli kodu gir.', 'يرجى إدخال الرمز المكون من 4 أرقام.'],
  'Du bist laut GPS zu weit vom Ziel entfernt.': ['According to GPS you are too far from the destination.', "GPS'e göre hedefe çok uzaksın.", 'وفقاً لـGPS أنت بعيد جداً عن الوجهة.'],
  'Dieses Foto wurde schon für eine andere Bestellung verwendet.': ['This photo was already used for another order.', 'Bu fotoğraf başka bir sipariş için zaten kullanıldı.', 'تم استخدام هذه الصورة بالفعل لطلب آخر.'],
  'Diese Bestellung wird persönlich mit Code übergeben.': ['This order is handed over in person with a code.', 'Bu sipariş kodla şahsen teslim edilir.', 'يُسلَّم هذا الطلب شخصياً باستخدام رمز.'],
  'Das Foto ist ungültig.': ['The photo is invalid.', 'Fotoğraf geçersiz.', 'الصورة غير صالحة.'],
  'Erst die laufende Tour beenden.': ['Finish the current route first.', 'Önce mevcut turu bitir.', 'أنهِ الجولة الحالية أولاً.'],
  'Du bist schon in der Pause.': ['You are already on a break.', 'Zaten moladasın.', 'أنت في استراحة بالفعل.'],
  'Keine Pause aktiv.': ['No break running.', 'Aktif mola yok.', 'لا توجد استراحة جارية.'],
  'Bitte 30 Sekunden bis zur nächsten Nachricht warten.': ['Please wait 30 seconds before the next message.', 'Lütfen bir sonraki mesaj için 30 saniye bekle.', 'يرجى الانتظار 30 ثانية قبل الرسالة التالية.'],
  'Für diese Bestellung sind keine weiteren Nachrichten möglich.': ['No more messages are possible for this order.', 'Bu sipariş için başka mesaj gönderilemez.', 'لا يمكن إرسال رسائل أخرى لهذا الطلب.'],
  'Gerade ist keine Zustellung offen.': ['No delivery is open right now.', 'Şu anda açık teslimat yok.', 'لا يوجد توصيل مفتوح الآن.'],
  'Keine Verbindung: wird nachgesendet, sobald wieder Netz da ist.': [
    'No connection: will be sent once you are back online.',
    'Bağlantı yok: bağlantı gelince gönderilecek.',
    'لا يوجد اتصال: سيتم الإرسال عند عودة الشبكة.',
  ],
  // D-296 to D-315
  'Offline: {n} wartet auf Netz und wird automatisch nachgesendet.': ['Offline: {n} waiting for the network, sent automatically later.', 'Çevrimdışı: {n} ağ bekliyor, sonra otomatik gönderilecek.', 'غير متصل: {n} بانتظار الشبكة، سيُرسل تلقائيًا لاحقًا.'],
  'Ohne Netz gespeichert, wird nachgesendet.': ['Saved without network, will be sent later.', 'Ağ olmadan kaydedildi, sonra gönderilecek.', 'حُفظ دون شبكة، وسيُرسل لاحقًا.'],
  'Mehr Stunden gewünscht': ['Want more hours', 'Daha fazla saat istiyorum', 'أريد ساعات أكثر'],
  'nein': ['no', 'hayır', 'لا'],
  'diese Woche': ['this week', 'bu hafta', 'هذا الأسبوع'],
  'bis nächste Woche': ['until next week', 'gelecek haftaya kadar', 'حتى الأسبوع القادم'],
  'Bei offenen Schichten früher gefragt': ['Asked earlier for open shifts', 'Açık vardiyalarda daha önce sorulur', 'يُسأل أولاً عن الورديات المفتوحة'],
  'Nicht verlängert:': ['Not extended:', 'Uzatılmadı:', 'لم يتم التمديد:'],
  'Danke! Deine Schicht geht jetzt bis {t}.': ['Thanks! Your shift now ends at {t}.', 'Teşekkürler! Vardiyan artık {t} saatinde bitiyor.', 'شكرًا! ورديتك تنتهي الآن في {t}.'],
  'Nachricht der Disposition': ['Message from dispatch', 'Dispeçerden mesaj', 'رسالة من الإدارة'],
  'Originaltext auf Deutsch.': ['Original text in German.', 'Orijinal metin Almanca.', 'النص الأصلي بالألمانية.'],
  'Gelesen': ['Read', 'Okundu', 'تمت القراءة'],
  'Dein Handy bekommt keine Benachrichtigungen mehr. Bitte neu aktivieren.': ['Your phone no longer gets notifications. Please switch them on again.', 'Telefonun artık bildirim almıyor. Lütfen yeniden etkinleştir.', 'هاتفك لم يعد يتلقى الإشعارات. يرجى تفعيلها من جديد.'],
  'Neu aktivieren': ['Switch on again', 'Yeniden etkinleştir', 'تفعيل من جديد'],
  'Krank gemeldet. Bitte die laufende Schicht beenden.': ['Reported sick. Please end the running shift.', 'Hasta bildirildi. Lütfen devam eden vardiyayı bitir.', 'تم الإبلاغ عن المرض. يرجى إنهاء الوردية الجارية.'],
  'Krank gemeldet. Gute Besserung!': ['Reported sick. Get well soon!', 'Hasta bildirildi. Geçmiş olsun!', 'تم الإبلاغ عن المرض. أتمنى لك الشفاء العاجل!'],
  'Krank melden': ['Report sick', 'Hasta bildir', 'الإبلاغ عن المرض'],
  'Krank:': ['Sick:', 'Hasta:', 'مريض:'],
  'heute': ['today', 'bugün', 'اليوم'],
  'heute und morgen': ['today and tomorrow', 'bugün ve yarın', 'اليوم وغدًا'],
  'Abbrechen': ['Cancel', 'Vazgeç', 'إلغاء'],
  'Danke für die Rückmeldung.': ['Thanks for the feedback.', 'Geri bildirim için teşekkürler.', 'شكرًا على ملاحظاتك.'],
  'Wie war die Schicht?': ['How was the shift?', 'Vardiya nasıldı?', 'كيف كانت الوردية؟'],
  'Was war nicht gut?': ['What was not good?', 'Ne iyi değildi?', 'ما الذي لم يكن جيدًا؟'],
  'Lange gewartet': ['Long waits', 'Uzun bekleme', 'انتظار طويل'],
  'Restaurant langsam': ['Restaurant slow', 'Restoran yavaş', 'المطعم بطيء'],
  'Lange Wege': ['Long distances', 'Uzun yollar', 'مسافات طويلة'],
  'Wetter': ['Weather', 'Hava', 'الطقس'],
  'Sonstiges': ['Other', 'Diğer', 'أخرى'],
  'Große Knöpfe': ['Big buttons', 'Büyük düğmeler', 'أزرار كبيرة'],
  'Länger fahren geht in der letzten Stunde der Schicht.': ['Driving longer works in the last hour of the shift.', 'Daha uzun sürmek vardiyanın son saatinde mümkün.', 'التمديد ممكن في الساعة الأخيرة من الوردية.'],
  'Länger als bis 24:00 geht nicht.': ['Not later than midnight.', 'Gece yarısından sonrası olmaz.', 'لا يمكن بعد منتصف الليل.'],
  'Diese Nachricht gibt es nicht mehr': ['This message is gone', 'Bu mesaj artık yok', 'هذه الرسالة لم تعد موجودة'],
  // round 30 (D-319 to D-334)
  'Wieder gesund': ['Well again', 'İyileştim', 'تعافيت'],
  'Wieder gesund gemeldet. Schön, dass du wieder da bist!': ['Reported well again. Good to have you back!', 'İyileştiğin bildirildi. Tekrar aramızda olman güzel!', 'تم الإبلاغ عن تعافيك. سعداء بعودتك!'],
  'voraussichtlich bis': ['probably until', 'muhtemelen şu tarihe kadar', 'على الأرجح حتى'],
  'voraussichtlich bis …': ['probably until …', 'muhtemelen şu tarihe kadar …', 'على الأرجح حتى …'],
  'Nachricht an dich': ['Message for you', 'Sana mesaj', 'رسالة لك'],
  'Gerade werden Fahrer gebraucht. Heute früher anfangen statt {at}?': ['Drivers are needed right now. Start earlier today instead of {at}?', 'Şu anda sürücü gerekiyor. Bugün {at} yerine daha erken başlar mısın?', 'هناك حاجة إلى سائقين الآن. هل تبدأ اليوم مبكرًا بدلًا من {at}؟'],
  'ab {at}': ['from {at}', '{at} itibarıyla', 'من {at}'],
  'Welches Restaurant?': ['Which restaurant?', 'Hangi restoran?', 'أي مطعم؟'],
  'egal': ['never mind', 'fark etmez', 'لا يهم'],
  'Restaurant': ['Restaurant', 'Restoran', 'المطعم'],
  '{place}: in ca. {n} min fertig': ['{place}: ready in about {n} min', '{place}: yaklaşık {n} dk içinde hazır', '{place}: جاهز خلال {n} دقائق تقريبًا'],
  'Verwerfen': ['Discard', 'Sil', 'تجاهل'],
  'Angekommen': ['Arrived', 'Varıldı', 'تم الوصول'],
  'Abgeholt': ['Picked up', 'Alındı', 'تم الاستلام'],
  'Zugestellt': ['Delivered', 'Teslim edildi', 'تم التوصيل'],
  'Nicht fertig gemeldet': ['Reported not ready', 'Hazır değil bildirildi', 'تم الإبلاغ أنه غير جاهز'],
  'Abholung abgebrochen': ['Pickup dropped', 'Alım iptal edildi', 'تم إلغاء الاستلام'],
  'Pause begonnen': ['Break started', 'Mola başladı', 'بدأت الاستراحة'],
  'Pause beendet': ['Break ended', 'Mola bitti', 'انتهت الاستراحة'],
  'Schicht gesehen': ['Shift seen', 'Vardiya görüldü', 'تمت مشاهدة الوردية'],
  'Rückmeldung': ['Feedback', 'Geri bildirim', 'ملاحظات'],
  'Nachricht gelesen': ['Message read', 'Mesaj okundu', 'تمت قراءة الرسالة'],
  'So früh geht es nicht (ab 10:00, frühestens in 15 min, Ruhezeit und Höchstdauer nach Gesetz).': ['Not that early (from 10:00, at least 15 min from now, rest and maximum hours by law).', 'Bu kadar erken olmaz (10:00\'dan itibaren, en erken 15 dk sonra, yasal dinlenme ve azami süre).', 'لا يمكن بهذا التبكير (من 10:00، بعد 15 دقيقة على الأقل، وفق الراحة والحد الأقصى القانونيين).'],
  'Ich bin': ['I am', 'Ben', 'أنا'],
  // round 31 (D-338 to D-341)
  'Geht nicht': ["Can't", 'Olmaz', 'لا أستطيع'],
  'Bitte anrufen': ['Please call', 'Lütfen ara', 'يرجى الاتصال'],
  'Ab {day} brauchst du eine Krankschreibung vom Arzt (eAU). Die Lohnabrechnung ruft sie ab.': [
    'From {day} you need a sick note from a doctor (eAU). Payroll retrieves it.',
    '{day} itibarıyla doktordan rapor (eAU) gerekiyor. Bordro onu alır.',
    'اعتبارًا من {day} تحتاج إلى شهادة مرضية من الطبيب (eAU). يتم جلبها عبر قسم الرواتب.',
  ],
  'Nicht geändert:': ['Not changed:', 'Değiştirilmedi:', 'لم يتم التغيير:'],
  'Danke! Deine Schicht beginnt jetzt um {t}.': ['Thanks! Your shift now starts at {t}.', 'Teşekkürler! Vardiyan artık {t} saatinde başlıyor.', 'شكرًا! ورديتك تبدأ الآن في {t}.'],
  'In meinen Kalender': ['Add to my calendar', 'Takvimime ekle', 'إضافة إلى تقويمي'],
  // the week plan link (D-311)
  bis: ['to', '–', 'إلى'],
  'Fahrer': ['Driver', 'Sürücü', 'السائق'],
  'Woche': ['Week', 'Hafta', 'الأسبوع'],
  'Noch keine bestätigten Schichten.': ['No confirmed shifts yet.', 'Henüz onaylı vardiya yok.', 'لا توجد ورديات مؤكدة بعد.'],
  'Fahrer im Dienst': ['Drivers on duty', 'Görevdeki sürücüler', 'السائقون في الخدمة'],
  'Noch offen': ['Still open', 'Hâlâ açık', 'لا تزال مفتوحة'],
  'Schichtplan': ['Shift plan', 'Vardiya planı', 'جدول الورديات'],
  'Lade …': ['Loading …', 'Yükleniyor …', 'جارٍ التحميل …'],
  'Stand': ['As of', 'Durum', 'آخر تحديث'],
  'Nur zum Ansehen; Wünsche, Tausch, Absage und offene Schichten in der Fahrer-App.': ['View only; wishes, swaps, calling off and open shifts in the driver app.', 'Sadece görüntüleme; istekler, takas, iptal ve açık vardiyalar sürücü uygulamasında.', 'للعرض فقط؛ الرغبات والتبديل والإلغاء والورديات المفتوحة في تطبيق السائق.'],
  'Das sind mehr als {limit} Kinderkrankentage – bitte mit der Disposition und der Krankenkasse klären.': ['That is more than {limit} days for a sick child – please talk to dispatch and your health insurance.', 'Bu {limit} günden fazla çocuk hastalık günü – lütfen sevk ve sağlık sigortanla konuş.', 'هذه أكثر من {limit} أيام لمرض الطفل – يرجى التحدث مع الإرسال وشركة التأمين الصحي.'],
  'Kinderkrankentage bisher: {used} von {limit}.': ['Days for a sick child so far: {used} of {limit}.', 'Şimdiye kadar çocuk hastalık günleri: {limit} günün {used} günü.', 'أيام مرض الطفل حتى الآن: {used} من {limit}.'],
  '(halber Tag)': ['(half day)', '(yarım gün)', '(نصف يوم)'],
  'halber Tag': ['half day', 'yarım gün', 'نصف يوم'],
  'Tage': ['days', 'gün', 'أيام'],
  'Kostet {n} Tage, danach übrig {left}.': ['Costs {n} days, then {left} left.', '{n} gün tutar, sonra {left} kalır.', 'يكلف {n} أيام، ثم يتبقى {left}.'],
  'Kostet {n} Tage.': ['Costs {n} days.', '{n} gün tutar.', 'يكلف {n} أيام.'],
  'Mehr als dein Resturlaub.': ['More than your leave left.', 'Kalan izninden fazla.', 'أكثر من إجازتك المتبقية.'],
  'Urlaubssperre': ['No leave', 'İzin yasağı', 'حظر الإجازة'],
  'Du kannst trotzdem fragen, die Disposition entscheidet.': ['You can still ask, dispatch decides.', 'Yine de sorabilirsin, karar sevkin.', 'يمكنك السؤال مع ذلك، والإرسال يقرر.'],
  'Hinweis:': ['Note:', 'Not:', 'ملاحظة:'],
  '{day}: keine Arbeitszeit aufgezeichnet. Trag sie selbst ein:': ['{day}: no work time recorded. Enter it yourself:', '{day}: çalışma süresi kaydedilmedi. Kendin gir:', '{day}: لم يتم تسجيل وقت العمل. أدخله بنفسك:'],
  'Beginn': ['Start', 'Başlangıç', 'البداية'],
  'Ende': ['End', 'Bitiş', 'النهاية'],
  'Pause Minuten': ['Break minutes', 'Mola dakikası', 'دقائق الاستراحة'],
  'Deine Arbeitszeit {day} {from}–{to}:': ['Your work time {day} {from}–{to}:', 'Çalışma süren {day} {from}–{to}:', 'وقت عملك {day} {from}–{to}:'],
  'wartet auf die Disposition': ['waiting for dispatch', 'sevki bekliyor', 'بانتظار الإرسال'],
  'nicht übernommen': ['not accepted', 'kabul edilmedi', 'لم يتم القبول'],
  'Von der Disposition nachgetragen: {day} {from}–{to}, Pause {brk} min.': ['Entered by dispatch: {day} {from}–{to}, break {brk} min.', 'Sevk tarafından girildi: {day} {from}–{to}, mola {brk} dk.', 'أدخلها الإرسال: {day} {from}–{to}، استراحة {brk} دقيقة.'],
  'Von dir gemeldet: {why}': ['Reported by you: {why}', 'Senin bildirdiğin: {why}', 'أبلغت عنه: {why}'],
  'Arbeitszeitnachweis des Monats drucken': ['Print the month\'s work time record', 'Ayın çalışma süresi belgesini yazdır', 'اطبع سجل وقت العمل للشهر'],
  'Mein Arbeitszeitnachweis': ['My work time record', 'Çalışma süresi belgem', 'سجل وقت عملي'],
  'vormittags': ['morning', 'sabah', 'صباحًا'],
  'nachmittags': ['afternoon', 'öğleden sonra', 'بعد الظهر'],
  'Hälfte offen': ['either half', 'yarı fark etmez', 'أي نصف'],
  'Urlaubsplanung {year}: Trag deine Wünsche bis {until} ein, sie werden zusammen beantwortet.': [
    'Leave planning {year}: enter your wishes by {until}, they are answered together.',
    'İzin planlaması {year}: isteklerini {until} tarihine kadar gir, birlikte yanıtlanır.',
    'تخطيط الإجازة {year}: أدخل رغباتك حتى {until}، وسيتم الرد عليها معًا.',
  ],
  'Zeitkonto: vereinbart {due}, gearbeitet {done}, {diff} im Monat ({year} im Jahr).': [
    'Time account: agreed {due}, worked {done}, {diff} this month ({year} this year).',
    'Zaman hesabı: anlaşılan {due}, çalışılan {done}, bu ay {diff} (yılda {year}).',
    'حساب الوقت: المتفق عليه {due}، المعمول {done}، {diff} هذا الشهر ({year} هذا العام).',
  ],
  'Willkommen bei Liefo!': ['Welcome to Liefo!', "Liefo'ya hoş geldin!", 'مرحبًا بك في Liefo!'],
  'Deine erste Schicht: {day} {from}–{to}.': ['Your first shift: {day} {from}–{to}.', 'İlk vardiyan: {day} {from}–{to}.', 'ورديتك الأولى: {day} {from}–{to}.'],
  'So geht es: Wünsche unter „Meine Wünsche“ eintragen, bestätigte Schichten stehen oben, krank melden mit dem roten Knopf. Fragen? Schreib der Disposition.': [
    'How it works: enter wishes under "My wishes", confirmed shifts are at the top, call in sick with the red button. Questions? Write to dispatch.',
    'Nasıl çalışır: istekleri „İsteklerim“ bölümüne gir, onaylı vardiyalar üstte, kırmızı düğmeyle hastalık bildir. Sorular? Sevke yaz.',
    'طريقة العمل: أدخل رغباتك في „رغباتي“، الورديات المؤكدة في الأعلى، أبلغ عن المرض بالزر الأحمر. أسئلة؟ اكتب للإرسال.',
  ],
  'Verstanden': ['Got it', 'Anladım', 'فهمت'],
  'Push ist an': ['Push is on', 'Bildirimler açık', 'الإشعارات مفعلة'],
  'Push noch aus: unten „Benachrichtigungen aktivieren“': ['Push still off: "Turn on notifications" below', 'Bildirimler kapalı: aşağıda „Bildirimleri etkinleştir“', 'الإشعارات متوقفة: „تفعيل الإشعارات“ في الأسفل'],
  'Kalender abonniert': ['Calendar subscribed', 'Takvim abone', 'التقويم مشترك'],
  'Kalender: unter „Meine Woche“ abonnieren (freiwillig)': ['Calendar: subscribe under "My week" (optional)', 'Takvim: „Haftam“ altında abone ol (isteğe bağlı)', 'التقويم: اشترك في „أسبوعي“ (اختياري)'],
  'Meine PIN habe ich mir gemerkt': ['I have memorised my PIN', 'PIN kodumu ezberledim', 'حفظت رمز PIN الخاص بي'],
  'Ausgleich bis {by}: {h}.': ['To settle by {by}: {h}.', '{by} tarihine kadar denkleştirilecek: {h}.', 'للتسوية حتى {by}: {h}.'],
  // his contract in short (D-634)
  'Eintritt {d}': ['Started {d}', 'Giriş {d}', 'بدء العمل {d}'],
  'Probezeit bis {d}': ['Probation until {d}', 'Deneme süresi {d} tarihine kadar', 'فترة التجربة حتى {d}'],
  'befristet bis {d}': ['fixed term until {d}', '{d} tarihine kadar süreli', 'محدد المدة حتى {d}'],
  'Austritt {d}': ['Leaving {d}', 'Ayrılış {d}', 'المغادرة {d}'],
  '{h} pro Woche vereinbart': ['{h} a week agreed', 'haftada {h} kararlaştırıldı', '{h} أسبوعيًا متفق عليها'],
  // his wage, leave and the youth law (D-664, D-672, D-673)
  'Stundenlohn {w}': ['Hourly wage {w}', 'Saatlik ücret {w}', 'الأجر بالساعة {w}'],
  'ab {d}: {w}': ['from {d}: {w}', '{d} itibarıyla: {w}', 'من {d}: {w}'],
  'Urlaub mindestens {n} Tage (Jugendarbeitsschutzgesetz)': ['Leave at least {n} days (Youth Employment Protection Act)', 'En az {n} gün izin (Genç İşçileri Koruma Kanunu)', 'إجازة {n} يومًا على الأقل (قانون حماية الشباب العاملين)'],
  'Für dich gilt das Jugendarbeitsschutzgesetz.': ['The Youth Employment Protection Act applies to you.', 'Genç İşçileri Koruma Kanunu senin için geçerli.', 'ينطبق عليك قانون حماية الشباب العاملين.'],
  'Gesetz lesen': ['Read the law', 'Kanunu oku', 'اقرأ القانون'],
  'Aufsichtsbehörde: {a}': ['Supervisory authority: {a}', 'Denetim makamı: {a}', 'جهة الرقابة: {a}'],
  // looking for work, free weeks and the protection in his month (D-683, D-693, D-694)
  'Dein Vertrag endet am {end}. Melde dich bis {by} bei der Agentur für Arbeit arbeitsuchend, sonst kann es beim Arbeitslosengeld eine Sperrzeit geben.': [
    'Your contract ends on {end}. Register as looking for work with the Agentur für Arbeit by {by}, or the unemployment benefit may be suspended for a while.',
    'Sözleşmen {end} tarihinde bitiyor. {by} tarihine kadar Agentur für Arbeit’e iş arayan olarak kaydol, yoksa işsizlik parasında bekleme süresi olabilir.',
    'ينتهي عقدك في {end}. سجّل كباحث عن عمل لدى Agentur für Arbeit حتى {by}، وإلا قد تُوقف إعانة البطالة لفترة.',
  ],
  'Dein Vertrag endet am {end}. Melde dich innerhalb von drei Tagen bei der Agentur für Arbeit arbeitsuchend, sonst kann es beim Arbeitslosengeld eine Sperrzeit geben.': [
    'Your contract ends on {end}. Register as looking for work with the Agentur für Arbeit within three days, or the unemployment benefit may be suspended for a while.',
    'Sözleşmen {end} tarihinde bitiyor. Üç gün içinde Agentur für Arbeit’e iş arayan olarak kaydol, yoksa işsizlik parasında bekleme süresi olabilir.',
    'ينتهي عقدك في {end}. سجّل كباحث عن عمل لدى Agentur für Arbeit خلال ثلاثة أيام، وإلا قد تُوقف إعانة البطالة لفترة.',
  ],
  'Online melden': ['Register online', 'Çevrimiçi kaydol', 'التسجيل عبر الإنترنت'],
  'Für Schwangere und Stillende gilt das Mutterschutzgesetz.': ['The Maternity Protection Act applies to pregnant and breastfeeding women.', 'Hamile ve emziren kadınlar için Annelik Koruma Kanunu geçerlidir.', 'ينطبق قانون حماية الأمومة على الحوامل والمرضعات.'],
  'Berufsschule:': ['Vocational school:', 'Meslek okulu:', 'المدرسة المهنية:'],
  'bis {t}': ['until {t}', '{t} saatine kadar', 'حتى {t}'],
  'ganzer Tag frei': ['whole day off', 'tüm gün izinli', 'يوم كامل إجازة'],
  Notruf: ['Emergency', 'Acil durum', 'طوارئ'],
  'Rettung/Feuerwehr': ['Ambulance/fire', 'Ambulans/itfaiye', 'الإسعاف/الإطفاء'],
  Polizei: ['Police', 'Polis', 'الشرطة'],
  Schließen: ['Close', 'Kapat', 'إغلاق'],
  'Die Disposition hat deinen Notruf gesehen und ruft dich an.': ['Dispatch has seen your emergency call and will call you.', 'Sevk merkezi acil çağrını gördü ve seni arayacak.', 'رأى قسم الإرسال نداء الطوارئ وسيتصل بك.'],
  'Stillpause beenden (seit {t})': ['End nursing break (since {t})', 'Emzirme molasını bitir ({t} itibarıyla)', 'إنهاء استراحة الرضاعة (منذ {t})'],
  'Stillpause beginnen': ['Start nursing break', 'Emzirme molasını başlat', 'بدء استراحة الرضاعة'],
  'Probe-Alarm gesendet – wartet auf Quittung der Disposition.': ['Test alarm sent – waiting for dispatch to acknowledge.', 'Deneme alarmı gönderildi – sevk merkezinin onayı bekleniyor.', 'تم إرسال إنذار تجريبي – بانتظار تأكيد الإرسال.'],
  'NOTRUF Liefo – bitte sofort anrufen.': ['EMERGENCY Liefo – please call at once.', 'ACİL Liefo – lütfen hemen ara.', 'طوارئ Liefo – يرجى الاتصال فوراً.'],
  'SMS an die Disposition': ['Text dispatch', 'Sevk merkezine SMS', 'رسالة نصية إلى الإرسال'],
  'Disposition anrufen': ['Call dispatch', 'Sevk merkezini ara', 'اتصل بالإرسال'],
  'Prüft, ob der Notruf ankommt; die Disposition quittiert nur.': ['Checks that the emergency call arrives; dispatch only acknowledges.', 'Acil çağrının ulaştığını kontrol eder; sevk merkezi yalnızca onaylar.', 'يتحقق من وصول نداء الطوارئ؛ الإرسال يؤكد فقط.'],
  'Probe-Alarm': ['Test alarm', 'Deneme alarmı', 'إنذار تجريبي'],
  'Arbeitsunfall': ['Work accident', 'İş kazası', 'حادث عمل'],
  'Musst du deshalb zum Arzt oder kannst nicht arbeiten: geh zum Durchgangsarzt (D-Arzt), nicht zum Hausarzt, und sag dort, dass es ein Arbeitsunfall war. Die Kosten trägt die Berufsgenossenschaft.': ['If you need a doctor or cannot work because of it: go to a Durchgangsarzt (D-Arzt), not your family doctor, and say it was a work accident. The accident insurance pays.', 'Bu yüzden doktora gitmen gerekiyorsa veya çalışamıyorsan: aile hekimine değil, bir D-Arzt doktoruna git ve bunun iş kazası olduğunu söyle. Masrafları kaza sigortası öder.', 'إذا احتجت إلى طبيب أو لا تستطيع العمل بسبب ذلك: اذهب إلى طبيب الحوادث (D-Arzt) وليس إلى طبيب الأسرة، وقل إنه حادث عمل. يتحمل تأمين الحوادث التكاليف.'],
  'D-Arzt in der Nähe suchen': ['Find a D-Arzt nearby', 'Yakında D-Arzt ara', 'ابحث عن طبيب حوادث قريب'],
  'Dein Notruf am {day}': ['Your emergency call on {day}', '{day} tarihli acil çağrın', 'نداء الطوارئ الخاص بك في {day}'],
  'War es ein Arbeits- oder Wegeunfall? Dann meldet die Disposition ihn der Berufsgenossenschaft.': ['Was it an accident at work or on the way to or from work? Then the dispatch reports it to the accident insurance.', 'İşte veya iş yolunda bir kaza mıydı? O zaman sevkiyat bunu kaza sigortasına bildirir.', 'هل كان حادث عمل أو حادثاً في طريق العمل؟ عندها تبلغ الإدارة تأمين الحوادث.'],
  'Ja, Arbeitsunfall': ['Yes, work accident', 'Evet, iş kazası', 'نعم، حادث عمل'],
  'Nein': ['No', 'Hayır', 'لا'],
  'Meine Unterlagen': ['My papers', 'Belgelerim', 'مستنداتي'],
  'Urlaubsbescheinigung': ['Leave certificate', 'İzin belgesi', 'شهادة الإجازة'],
  'Zeugnis': ['Reference', 'Bonservis', 'شهادة العمل'],
  'Arbeitsbescheinigung': ['Employment certificate for the job centre', 'İş ajansı için çalışma belgesi', 'شهادة العمل لوكالة التوظيف'],
  'Lohnsteuerbescheinigung': ['Wage tax certificate', 'Ücret vergisi belgesi', 'شهادة ضريبة الأجور'],
  'Bescheinigung über die Elternzeit': ['Parental leave certificate', 'Ebeveyn izni belgesi', 'شهادة إجازة الوالدين'],
  'Zwischenzeugnis': ['Interim reference', 'Ara bonservis', 'شهادة عمل مؤقتة'],
  'Kopie der Unfallanzeige': ['Copy of the accident report', 'Kaza bildiriminin kopyası', 'نسخة من بلاغ الحادث'],
  'Du kannst eine Kopie der Unfallanzeige verlangen (§ 193 Abs. 4 SGB VII).': ['You can ask for a copy of the accident report (§ 193 Abs. 4 SGB VII).', 'Kaza bildiriminin bir kopyasını isteyebilirsin (§ 193 Abs. 4 SGB VII).', 'يمكنك طلب نسخة من بلاغ الحادث (§ 193 Abs. 4 SGB VII).'],
  'Kopie anfordern': ['Ask for a copy', 'Kopya iste', 'اطلب نسخة'],
  'Angefordert: du findest die Kopie unter „Meine Unterlagen“, sobald die Anzeige raus ist.': ['Requested: you will find the copy under “My papers” once the report is sent.', 'İstendi: bildirim gönderilince kopyayı „Belgelerim“ altında bulursun.', 'تم الطلب: ستجد النسخة في „مستنداتي“ بعد إرسال البلاغ.'],
  'erhalten': ['received', 'alındı', 'تم الاستلام'],
  'Erhalten': ['Received', 'Aldım', 'استلمت'],
  'Ersatzruhetage': ['Replacement rest days', 'Telafi dinlenme günleri', 'أيام الراحة البديلة'],
  'Frei als Ersatz: {days}': ['Off in lieu: {days}', 'Telafi olarak izinli: {days}', 'إجازة بديلة: {days}'],
  'Für den Sonntag {day} steht dir noch ein freier Tag zu, spätestens bis {by}.': ['For Sunday {day} you are still owed a day off, by {by} at the latest.', '{day} pazarı için sana hâlâ bir izin günü var, en geç {by} tarihine kadar.', 'عن يوم الأحد {day} لا يزال لك يوم راحة، في موعد أقصاه {by}.'],
  'Für den Feiertag {day} steht dir noch ein freier Tag zu, spätestens bis {by}.': ['For the holiday {day} you are still owed a day off, by {by} at the latest.', '{day} tatili için sana hâlâ bir izin günü var, en geç {by} tarihine kadar.', 'عن العطلة {day} لا يزال لك يوم راحة، في موعد أقصاه {by}.'],
  'Unter 18 zählt eine Pause erst ab 15 Minuten (§ 11 JArbSchG) – noch {m} min.': ['Under 18 a break only counts from 15 minutes (§ 11 JArbSchG) – {m} min to go.', '18 yaş altında mola ancak 15 dakikadan itibaren sayılır (§ 11 JArbSchG) – {m} dk kaldı.', 'تحت 18 عاماً لا تُحتسب الاستراحة إلا من 15 دقيقة (§ 11 JArbSchG) – بقي {m} دقيقة.'],
  'Trotzdem beenden': ['End anyway', 'Yine de bitir', 'إنهاء على أي حال'],
  'Pause {m} min, sobald die Tour fertig ist – dann auf „Pause“ tippen.': ['Break {m} min as soon as the tour is done – then tap “Break”.', 'Tur biter bitmez {m} dk mola – sonra „Mola“ya dokun.', 'استراحة {m} دقيقة فور انتهاء الجولة – ثم اضغط „استراحة“.'],
  'Pause {m} min begonnen.': ['Break of {m} min started.', '{m} dk mola başladı.', 'بدأت استراحة {m} دقيقة.'],
  'Pause nicht begonnen:': ['Break not started:', 'Mola başlamadı:', 'لم تبدأ الاستراحة:'],
  'Fehlt etwas oder brauchst du eine Kopie, frag die Disposition.': ['Something missing or need a copy? Ask the dispatch.', 'Eksik bir şey mi var ya da kopya mı lazım? Sevkiyata sor.', 'هل ينقص شيء أو تحتاج نسخة؟ اسأل الإدارة.'],
  'Wann passt es dir? Bis zu zwei Termine:': ['When suits you? Up to two dates:', 'Ne zaman uygun? En fazla iki tarih:', 'متى يناسبك؟ حتى موعدين:'],
  'Termin {n}': ['Date {n}', 'Tarih {n}', 'الموعد {n}'],
  'Notruf seit 30 Tagen nicht geprobt – einmal testen, ob er ankommt?': ['Emergency call not tested for 30 days – test once that it arrives?', 'Acil çağrı 30 gündür denenmedi – ulaştığını bir kez test et?', 'لم يُختبر نداء الطوارئ منذ 30 يوماً – اختبره مرة للتأكد من وصوله؟'],
  'Meinen Standort 15 Minuten lang jede Minute teilen': ['Share my location every minute for 15 minutes', 'Konumumu 15 dakika boyunca her dakika paylaş', 'مشاركة موقعي كل دقيقة لمدة 15 دقيقة'],
  'Probe angekommen: die Disposition hat quittiert.': ['Test arrived: dispatch acknowledged.', 'Deneme ulaştı: sevk merkezi onayladı.', 'وصل الاختبار: أكد الإرسال.'],
  'Seit über 4 Stunden keine Stillpause – sie steht dir bezahlt zu (§ 7 MuSchG).': ['No nursing break for over 4 hours – you are entitled to one, paid (§ 7 MuSchG).', '4 saatten fazla emzirme molası yok – ücretli hakkın (§ 7 MuSchG).', 'لا استراحة رضاعة منذ أكثر من 4 ساعات – يحق لك ذلك مدفوع الأجر (§ 7 MuSchG).'],
  'Heute {m} min · bezahlt, nicht nacharbeiten': ['Today {m} min · paid, no making up', 'Bugün {m} dk · ücretli, telafi yok', 'اليوم {m} دقيقة · مدفوعة، بلا تعويض'],
  'Kein Alarm-Handy erreicht – ruf 112/110 oder die Disposition direkt an.': ['No alarm phone reached – call 112/110 or dispatch directly.', 'Hiçbir alarm telefonuna ulaşılamadı – 112/110 veya sevk merkezini doğrudan ara.', 'لم يتم الوصول إلى أي هاتف إنذار – اتصل بـ 112/110 أو بالإرسال مباشرة.'],
  'Disposition alarmieren': ['Alert dispatch', 'Sevk merkezini uyar', 'تنبيه الإرسال'],
  'Notruf mit Standort an die Disposition gesendet.': ['Emergency call with your location sent to dispatch.', 'Konumunla birlikte acil çağrı sevk merkezine gönderildi.', 'تم إرسال نداء الطوارئ مع موقعك إلى الإرسال.'],
  'Notruf an die Disposition gesendet (ohne Standort).': ['Emergency call sent to dispatch (without location).', 'Acil çağrı sevk merkezine gönderildi (konumsuz).', 'تم إرسال نداء الطوارئ إلى الإرسال (بدون موقع).'],
  'Freizeitausgleich {from}–{to}': ['Time off in lieu {from}–{to}', 'Serbest zaman telafisi {from}–{to}', 'إجازة تعويضية {from}–{to}'],
  'Mutterschutz {from}–{to}': ['Maternity protection {from}–{to}', 'Annelik koruması {from}–{to}', 'حماية الأمومة {from}–{to}'],
  'Schutz (nicht 20–6 Uhr, sonntags nur auf deinen Wunsch) bis {d}': [
    'Protection (not 8 pm–6 am, Sundays only if you wish) until {d}',
    'Koruma (20–6 arası değil, pazar günleri sadece isteğinle) {d} tarihine kadar',
    'الحماية (ليس من 8 مساءً إلى 6 صباحًا، والأحد فقط برغبتك) حتى {d}',
  ],
  'Stillzeit bis {d}: in jeder Schicht bezahlt frei zum Stillen': ['Nursing until {d}: paid time off to nurse in every shift', 'Emzirme {d} tarihine kadar: her vardiyada emzirmek için ücretli izin', 'الرضاعة حتى {d}: وقت مدفوع للإرضاع في كل نوبة'],
};

const COL: Record<Exclude<Lang, 'de'>, 0 | 1 | 2> = { en: 0, tr: 1, ar: 2 };

export function isLang(x: unknown): x is Lang {
  return x === 'de' || x === 'en' || x === 'tr' || x === 'ar';
}

function load(): Lang {
  try {
    const v = localStorage.getItem(KEY);
    return isLang(v) ? v : 'de';
  } catch {
    return 'de';
  }
}

let current: Lang = load();
const subs = new Set<() => void>();

export function setLang(l: Lang): void {
  current = l;
  try {
    localStorage.setItem(KEY, l);
  } catch {
    // kept for this page only
  }
  for (const f of subs) f();
}

export function currentLang(): Lang {
  return current;
}

export function useLang(): Lang {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    () => current,
    () => 'de',
  );
}

/** Arabic right to left (D-282). */
export function dirOf(lang: Lang): 'ltr' | 'rtl' {
  return lang === 'ar' ? 'rtl' : 'ltr';
}

/** The text in the chosen language; German, or without a translation, the German. */
export function tr(de: string, lang: Lang = current): string {
  return lang === 'de' ? de : (TEXTS[de]?.[COL[lang]] ?? de);
}

/** tr with {x} filled in. */
export function trf(de: string, vars: Record<string, string | number>, lang: Lang = current): string {
  return tr(de, lang).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** All German texts with a translation, for the tests. */
export const TRANSLATED = Object.keys(TEXTS);
