/**
 * Pushes to drivers in their language (D-264, D-282): English, Turkish and Arabic beside the German texts, which stay
 * in handler.ts. Only the pushes a driver gets about his own shifts and requests; messages to the dispatcher and
 * error messages stay German (the driver app translates the fixed ones itself, D-283).
 */
export type Lang = 'de' | 'en' | 'tr' | 'ar';
export const LANGS: Lang[] = ['de', 'en', 'tr', 'ar'];
export type Foreign = Exclude<Lang, 'de'>;

export function isLang(x: unknown): x is Lang {
  return typeof x === 'string' && (LANGS as string[]).includes(x);
}

const hm = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

const LOCALE: Record<Foreign, string> = { en: 'en-GB', tr: 'tr-TR', ar: 'ar-u-nu-latn' };

/** "Thu 10 Dec", "10 Ara Per", "الخميس، 10 ديسمبر" for a Berlin day YYYY-MM-DD. */
export function dayIn(lang: Foreign, day: string): string {
  return new Date(`${day}T12:00:00Z`).toLocaleDateString(LOCALE[lang], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** "€3.00", "3,00 €", "3.00 €". */
export function euroIn(lang: Foreign, cents: number): string {
  const v = (cents / 100).toFixed(2);
  return lang === 'en' ? `€${v}` : lang === 'tr' ? `${v.replace('.', ',')} €` : `${v} €`;
}

/** "6 h", "6 saat", "6 ساعات" for a shift length in minutes. */
export function hoursIn(lang: Foreign, min: number): string {
  const h = String(min / 60);
  return lang === 'en' ? `${h} h` : lang === 'tr' ? `${h.replace('.', ',')} saat` : `${h} ساعات`;
}

/** An open shift (D-146, D-264). */
export function openShiftText(lang: Foreign, o: { when: string; bonusCents: number; needsApproval: boolean }) {
  const t = {
    en: {
      title: 'Liefo: Shift up for grabs',
      bonus: `, ${euroIn('en', o.bonusCents)} bonus`,
      rule: o.needsApproval ? 'Whoever says yes is scheduled after approval.' : 'First come, first served.',
      take: o.needsApproval ? 'Say yes' : 'Take it',
      rest: 'No more today',
    },
    tr: {
      title: 'Liefo: Boş vardiya var',
      bonus: `, ${euroIn('tr', o.bonusCents)} ek ödeme`,
      rule: o.needsApproval ? 'Kabul eden, onaydan sonra planlanır.' : 'İlk kabul eden alır.',
      take: o.needsApproval ? 'Kabul et' : 'Al',
      rest: 'Bugün başka istemiyorum',
    },
    ar: {
      title: 'Liefo: وردية متاحة',
      bonus: `، مكافأة ${euroIn('ar', o.bonusCents)}`,
      rule: o.needsApproval ? 'من يوافق يُجدول بعد الموافقة.' : 'من يقبل أولاً يحصل عليها.',
      take: o.needsApproval ? 'أوافق' : 'خذها',
      rest: 'لا طلبات أخرى اليوم',
    },
  }[lang];
  return { title: t.title, body: `${o.when}${o.bonusCents ? t.bonus : ''}. ${t.rule}`, take: t.take, rest: t.rest };
}

/** First on the waiting list (D-260). */
export function firstOnListText(lang: Foreign, when: string) {
  return {
    en: { title: 'Liefo: You are first on the waiting list', body: `${when}: if it becomes free, it is yours.` },
    tr: { title: 'Liefo: Bekleme listesinde birincisin', body: `${when}: Boşalırsa senin.` },
    ar: { title: 'Liefo: أنت الأول في قائمة الانتظار', body: `${when}: إذا أصبحت متاحة فهي لك.` },
  }[lang];
}

/** The dispatcher's break rule in the reminder (D-246); empty without the rule or for a shorter shift. */
export function breakNoteIn(lang: Foreign, afterMin: number | null | undefined, min: number | null | undefined, lenMin: number): string {
  if (afterMin == null || min == null || lenMin < afterMin) return '';
  const h = hoursIn(lang, afterMin);
  return {
    en: `Please plan a ${min}-minute break (dispatch rule from ${h}).`,
    tr: `Lütfen ${min} dakika mola planla (${h} üzeri vardiyalar için kural).`,
    ar: `يرجى التخطيط لاستراحة ${min} دقيقة (قاعدة الإدارة للورديات من ${h}).`,
  }[lang];
}

/** The reminder 30 minutes before a confirmed shift (D-122, D-236, D-255, D-259). */
export function reminderText(lang: Foreign, r: { from: number; to: number; rainFrom: number | null; breakNote: string; iceFrom?: number | null }) {
  const t = {
    en: {
      title: `Liefo: Your shift starts at ${hm(r.from)}`,
      body: `Confirmed until ${hm(r.to)}. Please tap “Start shift” in the app in time.`,
      rain: (h: number) => `Rain expected from ${h}:00 – take a rain jacket.`,
      ice: (h: number) => `Ice possible from ${h}:00 – ride slowly, keep your distance.`,
      checkin: "I'm in",
      late: '15 min late',
    },
    tr: {
      title: `Liefo: Vardiyan ${hm(r.from)} saatinde başlıyor`,
      body: `Onaylı, bitiş ${hm(r.to)}. Lütfen uygulamada zamanında „Vardiyayı başlat“a dokun.`,
      rain: (h: number) => `Saat ${h}:00 itibarıyla yağmur bekleniyor – yağmurluk al.`,
      ice: (h: number) => `Saat ${h}:00 itibarıyla buzlanma olabilir – yavaş sür, mesafe bırak.`,
      checkin: 'Geliyorum',
      late: '15 dk gecikeceğim',
    },
    ar: {
      title: `Liefo: تبدأ ورديتك الساعة ${hm(r.from)}`,
      body: `مؤكدة حتى ${hm(r.to)}. يرجى الضغط على „بدء الوردية“ في التطبيق في الوقت المناسب.`,
      rain: (h: number) => `يُتوقع مطر من الساعة ${h}:00 – خذ معك سترة مطر.`,
      ice: (h: number) => `احتمال جليد من الساعة ${h}:00 – قُد ببطء وحافظ على المسافة.`,
      checkin: 'أنا قادم',
      late: 'سأتأخر 15 دقيقة',
    },
  }[lang];
  const notes = [r.iceFrom != null ? t.ice(r.iceFrom) : '', r.rainFrom != null ? t.rain(r.rainFrom) : '', r.breakNote].filter(Boolean);
  return { title: t.title, body: `${t.body}${notes.length ? ` ${notes.join(' ')}` : ''}`, checkin: t.checkin, late: t.late };
}

/** The 18:00 question to drivers without a wish for tomorrow (D-125, D-243). */
export function askTomorrowText(lang: Foreign, a: { gaps: string; rainFrom: number | null }) {
  const t = {
    en: {
      title: a.rainFrom != null ? 'Liefo: Rain tomorrow – drivers needed' : 'Liefo: Drivers needed tomorrow',
      rain: `Rain expected from ${a.rainFrom}:00. `,
      body: `Mostly ${a.gaps}. Can you? Add it in the app under “When can you work”.`,
    },
    tr: {
      title: a.rainFrom != null ? 'Liefo: Yarın yağmur – sürücü eksik' : 'Liefo: Yarın için sürücü eksik',
      rain: `Saat ${a.rainFrom}:00 itibarıyla yağmur bekleniyor. `,
      body: `Özellikle ${a.gaps}. Gelebilir misin? Uygulamada „Ne zaman çalışabilirsin?“ altına ekle.`,
    },
    ar: {
      title: a.rainFrom != null ? 'Liefo: مطر غداً – نحتاج سائقين' : 'Liefo: نحتاج سائقين غداً',
      rain: `يُتوقع مطر من الساعة ${a.rainFrom}:00. `,
      body: `خاصة ${a.gaps}. هل يمكنك؟ أضف ذلك في التطبيق تحت „متى يمكنك العمل؟“`,
    },
  }[lang];
  return { title: t.title, body: `${a.rainFrom != null ? t.rain : ''}${t.body}` };
}

/** Time for the break during the shift (D-277). */
export function breakNowText(lang: Foreign, b: { since: number; afterMin: number; min: number }) {
  const h = hoursIn(lang, b.afterMin);
  return {
    en: {
      title: 'Liefo: Time for your break',
      body: `On shift since ${hm(b.since)}. Dispatch plans a ${b.min}-minute break for shifts from ${h}; tap “Break” in the app when you are free.`,
    },
    tr: {
      title: 'Liefo: Mola zamanı',
      body: `Vardiya başlangıcı ${hm(b.since)}. ${h} üzeri vardiyalarda ${b.min} dakika mola öngörülüyor; boş olduğunda uygulamada „Mola“ya dokun.`,
    },
    ar: {
      title: 'Liefo: حان وقت استراحتك',
      body: `أنت في الوردية منذ ${hm(b.since)}. تخطط الإدارة لاستراحة ${b.min} دقيقة للورديات من ${h}؛ اضغط على „استراحة“ في التطبيق عندما تكون متفرغاً.`,
    },
  }[lang];
}

/** The shift is over but still running (D-278). */
export function endShiftText(lang: Foreign, to: number, cashCents = 0) {
  // cash to hand over (D-309) and "30 min longer" (D-304)
  const cash = cashCents > 0 ? euroIn(lang, cashCents) : '';
  return {
    en: {
      title: 'Liefo: Shift still running',
      body: `Your shift was until ${hm(to)}. Done for today? Then “End shift”.${cash ? ` Please hand over ${cash} in cash.` : ''}`,
      action: 'End shift',
      longer: '30 min longer',
    },
    tr: {
      title: 'Liefo: Vardiya hâlâ açık',
      body: `Vardiyanın bitişi: ${hm(to)}. Bugünlük bitti mi? O zaman „Vardiyayı bitir“.${cash ? ` Lütfen ${cash} nakit teslim et.` : ''}`,
      action: 'Vardiyayı bitir',
      longer: '30 dk daha',
    },
    ar: {
      title: 'Liefo: الوردية لا تزال مفتوحة',
      body: `كانت ورديتك حتى ${hm(to)}. هل انتهيت لهذا اليوم؟ إذن „إنهاء الوردية“.${cash ? ` يرجى تسليم ${cash} نقدًا.` : ''}`,
      action: 'إنهاء الوردية',
      longer: '30 دقيقة إضافية',
    },
  }[lang];
}
