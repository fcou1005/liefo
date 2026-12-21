import type { Lang } from './lang';

/**
 * Tracking page in English, Turkish and Arabic (D-877). German stays the default; a browser in one of the other
 * languages gets a one-tap suggestion. The choice stays in this browser. Only the page's own texts; restaurant names,
 * items and driver messages stay as they are.
 */
const KEY = 'liefo-track-lang';

/** German text → [English, Turkish, Arabic]; {x} are filled in by ttf. */
const TEXTS: Record<string, [string, string, string]> = {
  Sendungsverfolgung: ['Order tracking', 'Sipariş takibi', 'تتبع الطلب'],
  'Bestellung {id}': ['Order {id}', 'Sipariş {id}', 'الطلب {id}'],
  'Bestellung eingegangen': ['Order received', 'Sipariş alındı', 'تم استلام الطلب'],
  'Vom Restaurant angenommen': ['Accepted by the restaurant', 'Restoran kabul etti', 'قبل المطعم الطلب'],
  'Wird zubereitet': ['Being prepared', 'Hazırlanıyor', 'قيد التحضير'],
  'Fertig zur Abholung': ['Ready for pickup', 'Teslim almaya hazır', 'جاهز للاستلام'],
  'Fahrer ist unterwegs zu dir': ['Driver is on the way to you', 'Sürücü sana doğru yolda', 'السائق في الطريق إليك'],
  Zugestellt: ['Delivered', 'Teslim edildi', 'تم التوصيل'],
  'Ankunft voraussichtlich': ['Expected arrival', 'Tahmini varış', 'الوصول المتوقع'],
  'noch etwa {n} min': ['about {n} min left', 'yaklaşık {n} dk kaldı', 'حوالي {n} دقيقة متبقية'],
  'Zugestellt um {at}. Guten Appetit!': ['Delivered at {at}. Enjoy your meal!', '{at} saatinde teslim edildi. Afiyet olsun!', 'تم التوصيل في {at}. بالهناء والشفاء!'],
  'Dein Fahrer:': ['Your driver:', 'Sürücün:', 'سائقك:'],
  'Position siehst du ab der Abholung': ['you see the position after pickup', 'konumu teslim alındıktan sonra görürsün', 'سترى الموقع بعد الاستلام'],
  'Dein Übergabe-Code:': ['Your handover code:', 'Teslim kodun:', 'رمز التسليم الخاص بك:'],
  'Kontaktlose Lieferung: Der Fahrer stellt dein Essen an der Tür ab und schickt ein Foto.': [
    'Contactless delivery: the driver leaves your food at the door and sends a photo.',
    'Temassız teslimat: sürücü yemeğini kapıya bırakır ve fotoğraf gönderir.',
    'توصيل بدون تلامس: يترك السائق طعامك عند الباب ويرسل صورة.',
  ],
  'Deine Bestellung': ['Your order', 'Siparişin', 'طلبك'],
  Summe: ['Total', 'Toplam', 'المجموع'],
  'Hinweis für den Fahrer (Klingel, Hinterhaus, Etage)': ['Note for the driver (bell, back building, floor)', 'Sürücü için not (zil, arka bina, kat)', 'ملاحظة للسائق (الجرس، المبنى الخلفي، الطابق)'],
  'An den Fahrer senden': ['Send to the driver', 'Sürücüye gönder', 'أرسل إلى السائق'],
  'Benachrichtigen, wenn der Fahrer kommt': ['Notify me when the driver comes', 'Sürücü gelince bildir', 'أعلمني عند وصول السائق'],
  'Bitte ruf mich an': ['Please call me', 'Lütfen beni ara', 'يرجى الاتصال بي'],
  'Die Disposition ruft dich gleich an. Deine Nummer sieht der Fahrer nicht.': [
    'Dispatch will call you shortly. The driver does not see your number.',
    'Sevkiyat seni birazdan arayacak. Sürücü numaranı görmez.',
    'سيتصل بك قسم التوزيع قريبًا. لا يرى السائق رقمك.',
  ],
  'Deine Bestellung verspätet sich. Wir sind dran und melden uns, falls du etwas tun musst.': [
    'Your order is running late. We are on it and will let you know if you need to do anything.',
    'Siparişin gecikiyor. İlgileniyoruz, bir şey yapman gerekirse haber veririz.',
    'طلبك متأخر. نحن نتابع الأمر وسنخبرك إذا احتجت إلى فعل شيء.',
  ],
  'Wie war es?': ['How was it?', 'Nasıldı?', 'كيف كانت التجربة؟'],
  Restaurant: ['Restaurant', 'Restoran', 'المطعم'],
  Fahrer: ['Driver', 'Sürücü', 'السائق'],
  'Möchtest du noch etwas sagen? (freiwillig)': ['Anything else to say? (optional)', 'Söylemek istediğin başka bir şey var mı? (isteğe bağlı)', 'هل تريد إضافة شيء؟ (اختياري)'],
  'Bewertung senden': ['Send review', 'Değerlendirmeyi gönder', 'أرسل التقييم'],
  'Danke für deine Bewertung!': ['Thanks for your review!', 'Değerlendirmen için teşekkürler!', 'شكرًا على تقييمك!'],
  'Foto vom Ablageort': ['Photo of the drop-off place', 'Bırakma yerinin fotoğrafı', 'صورة مكان الترك'],
  'Zeig dem Fahrer, wo er das Essen abstellen soll.': ['Show the driver where to leave the food.', 'Sürücüye yemeği nereye bırakacağını göster.', 'أرِ السائق أين يترك الطعام.'],
  'Der Fahrer sieht dein Foto.': ['The driver sees your photo.', 'Sürücü fotoğrafını görüyor.', 'السائق يرى صورتك.'],
  'Adresse korrigieren': ['Correct the address', 'Adresi düzelt', 'تصحيح العنوان'],
  'Bis das Restaurant annimmt, kannst du den Punkt um bis zu 150 m verschieben.': [
    'Until the restaurant accepts, you can move the point by up to 150 m.',
    'Restoran kabul edene kadar noktayı 150 m’ye kadar kaydırabilirsin.',
    'حتى يقبل المطعم يمكنك تحريك النقطة حتى 150 م.',
  ],
  'Meinen Standort nehmen': ['Use my location', 'Konumumu kullan', 'استخدم موقعي'],
  Speichern: ['Save', 'Kaydet', 'حفظ'],
  Dunkel: ['Dark', 'Koyu', 'داكن'],
  'Große Schrift': ['Large text', 'Büyük yazı', 'خط كبير'],
  'Diese Bestellung ist abgeschlossen. Karte und Fahrer sind nicht mehr sichtbar.': [
    'This order is complete. Map and driver are no longer shown.',
    'Bu sipariş tamamlandı. Harita ve sürücü artık gösterilmiyor.',
    'اكتمل هذا الطلب. لم تعد الخريطة والسائق ظاهرين.',
  ],
  'Status: {s}': ['Status: {s}', 'Durum: {s}', 'الحالة: {s}'],
  'Diese Bestellung wurde storniert.': ['This order was cancelled.', 'Bu sipariş iptal edildi.', 'تم إلغاء هذا الطلب.'],
};

export const TRACK_TEXTS = Object.keys(TEXTS);
const IDX: Record<Exclude<Lang, 'de'>, number> = { en: 0, tr: 1, ar: 2 };

/** First supported language in the browser's list; German otherwise. */
export function pickTrackLang(langs: readonly string[] | undefined): Lang {
  for (const l of langs ?? []) {
    const base = l.toLowerCase().split('-')[0];
    if (base === 'de' || base === 'en' || base === 'tr' || base === 'ar') return base;
  }
  return 'de';
}

/** The language chosen in this browser, or null before the first choice. */
export function storedTrackLang(): Lang | null {
  try {
    const v = localStorage.getItem(KEY);
    if (v === 'de' || v === 'en' || v === 'tr' || v === 'ar') return v;
  } catch {
    /* storage blocked */
  }
  return null;
}

/** The browser's language when it is one of the others, to offer it once (D-877). */
export function suggestedTrackLang(): Lang | null {
  const l = pickTrackLang(typeof navigator !== 'undefined' ? navigator.languages : undefined);
  return l === 'de' ? null : l;
}

/** The suggestion in its own language. */
export const SUGGEST_LABEL: Record<Exclude<Lang, 'de'>, string> = { en: 'Show in English?', tr: 'Türkçe göster?', ar: 'عرض بالعربية؟' };

export function saveTrackLang(l: Lang): void {
  try {
    localStorage.setItem(KEY, l);
  } catch {
    /* storage blocked */
  }
}

export function tt(de: string, lang: Lang): string {
  if (lang === 'de') return de;
  return TEXTS[de]?.[IDX[lang]] ?? de;
}

export function ttf(de: string, vars: Record<string, string | number>, lang: Lang): string {
  return tt(de, lang).replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Dark mode and large text on the tracking page (D-876), kept in this browser. */
export interface TrackPrefs {
  dark: boolean;
  big: boolean;
}
const PREFS = 'liefo-track-prefs';
export function loadTrackPrefs(): TrackPrefs {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) ?? 'null') as Partial<TrackPrefs> | null;
    if (p) return { dark: p.dark === true, big: p.big === true };
  } catch {
    /* storage blocked */
  }
  // off until the customer switches it on (night rule: nothing changes for customers by default)
  return { dark: false, big: false };
}
export function saveTrackPrefs(p: TrackPrefs): void {
  try {
    localStorage.setItem(PREFS, JSON.stringify(p));
  } catch {
    /* storage blocked */
  }
}

/** After this long past delivery the page shows only a summary (D-885). */
export const TRACK_SUMMARY_AFTER_SEC = 2 * 3600;
