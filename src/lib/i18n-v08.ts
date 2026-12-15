import type { LangCode, MsgParams } from "./i18n";
import { fmtNum } from "./i18n";

export type V08Key =
  | "caseBoardTitle"
  | "provFact"
  | "provSuggested"
  | "provPersonal"
  | "gradeSahih"
  | "gradeHasan"
  | "gradeDaifStudy"
  | "gradeUngraded"
  | "classicalTafsir"
  | "modernReflection"
  | "notAFatwa"
  | "enFallbackPill"
  | "navBooks"
  | "navCaseBoard"
  | "viewBoard"
  | "viewMap"
  | "viewList"
  | "quickPin"
  | "evidenceDrawer"
  | "fitAll"
  | "fullscreen"
  | "exitFullscreen"
  | "wireColor"
  | "userWireBadge"
  | "contrastWarn"
  | "aiOptInLabel"
  | "safeModeBanner"
  | "exitSafeMode"
  | "checkUpdates"
  | "lastChecked"
  | "autoCheckOptIn"
  | "exportBackup"
  | "restoreBackup"
  | "translationsDisclosure"
  | "offlinePackRequired"
  | "downloadPack"
  | "parallelNarrations"
  | "boardToMap"
  | "myConnectionsOverlay"
  | "fullRenderGpu"
  | "resetDefaults";

export type V08Dict = Record<V08Key, string>;

const en: V08Dict = {
  caseBoardTitle: "Case Board",
  provFact: "Fact (Verified Link)",
  provSuggested: "Theme / Keyword Match (Auto)",
  provPersonal: "Personal Study Note",
  gradeSahih: "Sahih",
  gradeHasan: "Hasan",
  gradeDaifStudy: "Da'if · Kept for study",
  gradeUngraded: "Grade pending",
  classicalTafsir: "Classical Tafsir",
  modernReflection: "Modern Reflection · Not Proof",
  notAFatwa: "Study & reflection workspace — consult qualified scholars for religious rulings.",
  enFallbackPill: "EN",
  navBooks: "Books",
  navCaseBoard: "Case Board",
  viewBoard: "Board",
  viewMap: "Map",
  viewList: "List",
  quickPin: "+ Quick Pin",
  evidenceDrawer: "Evidence Drawer",
  fitAll: "Fit All",
  fullscreen: "Fullscreen",
  exitFullscreen: "Exit Fullscreen",
  wireColor: "Wire Colour",
  userWireBadge: "User",
  contrastWarn: "Low contrast (< 3:1) — halo enabled",
  aiOptInLabel: "Local keyword suggestions (opt-in, off on rulings)",
  safeModeBanner: "Safe Mode active (GPU & heavy effects off)",
  exitSafeMode: "Exit & Reload Normal",
  checkUpdates: "Check for Updates",
  lastChecked: "Last checked: {time}",
  autoCheckOptIn: "Auto-check updates (opt-in)",
  exportBackup: "Export All Backup",
  restoreBackup: "Restore Backup",
  translationsDisclosure: "12 core provenance & grade terms verified across 14 languages; non-core UI labels in community review.",
  offlinePackRequired: "Offline preview · Download {book} pack to verify",
  downloadPack: "Download Pack",
  parallelNarrations: "Also narrated in ({n})",
  boardToMap: "Board-to-Map",
  myConnectionsOverlay: "My Connections",
  fullRenderGpu: "Full 40K GPU View",
  resetDefaults: "Reset to OS Defaults",
};

const ar: V08Dict = {
  caseBoardTitle: "لوحة الدراسة والربط",
  provFact: "حقيقة (رابط موثّق)",
  provSuggested: "تطابق موضوعي / لفظي (تلقائي)",
  provPersonal: "ملاحظة دراسة شخصية",
  gradeSahih: "صحيح",
  gradeHasan: "حسن",
  gradeDaifStudy: "ضعيف · مُبقى للدراسة",
  gradeUngraded: "بانتظار التصنيف",
  classicalTafsir: "التفسير المأثور",
  modernReflection: "تأمّل معاصر · ليس دليلاً علمياً قطعياً",
  notAFatwa: "مساحة دراسة وتأمّل — استشر أهل العلم في الأحكام الشرعية.",
  enFallbackPill: "EN",
  navBooks: "الكتب",
  navCaseBoard: "لوحة الربط",
  viewBoard: "اللوحة",
  viewMap: "الخريطة",
  viewList: "القائمة",
  quickPin: "+ تثبيت سريع",
  evidenceDrawer: "درج الأدلة",
  fitAll: "ملاءمة الكل",
  fullscreen: "ملء الشاشة",
  exitFullscreen: "إنهاء ملء الشاشة",
  wireColor: "لون الخيط",
  userWireBadge: "مستخدم",
  contrastWarn: "تباين منخفض (< 3:1) — تم تفعيل الهالة",
  aiOptInLabel: "اقتراحات لفظية محلية (اختياري، معطّل للأحكام)",
  safeModeBanner: "الوضع الآمن نشط (تعطيل الرسوميات الثقيلة)",
  exitSafeMode: "خروج وإعادة تحميل",
  checkUpdates: "التحقق من التحديثات",
  lastChecked: "آخر فحص: {time}",
  autoCheckOptIn: "فحص تلقائي للتحديثات (اختياري)",
  exportBackup: "تصدير نسخة احتياطية",
  restoreBackup: "استعادة نسخة احتياطية",
  translationsDisclosure: "تم التحقق من ١٢ مصطلحاً أساسياً عبر ١٤ لغة؛ التسميات الثانوية قيد المراجعة المجتمعية.",
  offlinePackRequired: "معاينة دون اتصال · نزّل حزمة {book} للتحقق",
  downloadPack: "تنزيل الحزمة",
  parallelNarrations: "روي أيضاً في ({n})",
  boardToMap: "عرض كخريطة",
  myConnectionsOverlay: "روابطي",
  fullRenderGpu: "عرض ٤٠ ألف بالمعالج الرسومي",
  resetDefaults: "استعادة افتراضيات النظام",
};

const bn: V08Dict = {
  caseBoardTitle: "স্টাডি বোর্ড",
  provFact: "তথ্য (যাচাইকৃত সূত্র)",
  provSuggested: "বিষয় / শব্দ মিল (স্বয়ংক্রিয়)",
  provPersonal: "ব্যক্তিগত অধ্যয়ন নোট",
  gradeSahih: "সহীহ",
  gradeHasan: "হাসান",
  gradeDaifStudy: "যঈফ · অধ্যয়নের জন্য রাখা",
  gradeUngraded: "মান নির্ধারণ বাকি",
  classicalTafsir: "ক্লাসিক্যাল তাফসীর",
  modernReflection: "আধুনিক চিন্তা · চূড়ান্ত প্রমাণ নয়",
  notAFatwa: "অধ্যয়ন ও চিন্তার স্থান — শরয়ী বিধানের জন্য আলেমদের পরামর্শ নিন।",
  enFallbackPill: "EN",
  navBooks: "কিতাবসমূহ",
  navCaseBoard: "স্টাডি বোর্ড",
  viewBoard: "বোর্ড",
  viewMap: "মানচিত্র",
  viewList: "তালিকা",
  quickPin: "+ দ্রুত পিন",
  evidenceDrawer: "সূত্র ড্রয়ার",
  fitAll: "সব ফিট করুন",
  fullscreen: "পূর্ণ স্ক্রিন",
  exitFullscreen: "পূর্ণ স্ক্রিন ছাড়ুন",
  wireColor: "তারের রঙ",
  userWireBadge: "ব্যবহারকারী",
  contrastWarn: "কম কনট্রাস্ট (< 3:1) — হ্যালো চালু",
  aiOptInLabel: "স্থানীয় শব্দ পরামর্শ (ঐচ্ছিক, ফতোয়ায় বন্ধ)",
  safeModeBanner: "সেফ মোড চালু (GPU ও ভারী প্রভাব বন্ধ)",
  exitSafeMode: "স্বাভাবিক মোডে ফিরুন",
  checkUpdates: "আপডেট পরীক্ষা করুন",
  lastChecked: "সর্বশেষ পরীক্ষা: {time}",
  autoCheckOptIn: "স্বয়ংক্রিয় আপডেট পরীক্ষা (ঐচ্ছিক)",
  exportBackup: "সম্পূর্ণ ব্যাকআপ রপ্তানি",
  restoreBackup: "ব্যাকআপ পুনরুদ্ধার",
  translationsDisclosure: "১৪টি ভাষায় ১২টি মূল পরিভাষা যাচাইকৃত; অন্যান্য UI লেবেল পর্যালোচনাধীন।",
  offlinePackRequired: "অফলাইন প্রিভিউ · যাচাই করতে {book} প্যাক ডাউনলোড করুন",
  downloadPack: "প্যাক ডাউনলোড",
  parallelNarrations: "আরও বর্ণিত ({n})",
  boardToMap: "বোর্ড থেকে ম্যাপ",
  myConnectionsOverlay: "আমার সংযোগ",
  fullRenderGpu: "সম্পূর্ণ ৪০ হাজার GPU ভিউ",
  resetDefaults: "সিস্টেম ডিফল্ট রিসেট",
};

const ur: V08Dict = {
  caseBoardTitle: "تحقیقی بورڈ",
  provFact: "ثابت شدہ (مستند ربط)",
  provSuggested: "موضوع / لفظی مطابقت (خودکار)",
  provPersonal: "ذاتی مطالعہ نوٹ",
  gradeSahih: "صحیح",
  gradeHasan: "حسن",
  gradeDaifStudy: "ضعیف · مطالعہ کے لیے محفوظ",
  gradeUngraded: "درجہ بندی زیر التوا",
  classicalTafsir: "قدیم تفسیر",
  modernReflection: "عصری غور و فکر · قطعی دلیل نہیں",
  notAFatwa: "مطالعہ و غور کی جگہ — شرعی احکام کے لیے مستند علماء سے رجوع کریں۔",
  enFallbackPill: "EN",
  navBooks: "کتب",
  navCaseBoard: "تحقیقی بورڈ",
  viewBoard: "بورڈ",
  viewMap: "نقشہ",
  viewList: "فہرست",
  quickPin: "+ فوری پن",
  evidenceDrawer: "حوالہ جات دراز",
  fitAll: "سب فٹ کریں",
  fullscreen: "فل اسکرین",
  exitFullscreen: "فل اسکرین بند",
  wireColor: "تار کا رنگ",
  userWireBadge: "صارف",
  contrastWarn: "کم کنٹراسٹ (< 3:1) — ہالہ فعال",
  aiOptInLabel: "مقامی لفظی تجاویز (اختیاری، احکام پر بند)",
  safeModeBanner: "سیف موڈ فعال (بھاری گرافکس بند)",
  exitSafeMode: "نارمل موڈ میں لوڈ کریں",
  checkUpdates: "اپ ڈیٹس چیک کریں",
  lastChecked: "آخری جانچ: {time}",
  autoCheckOptIn: "خودکار اپ ڈیٹ جانچ (اختیاری)",
  exportBackup: "مکمل بیک اپ برآمد",
  restoreBackup: "بیک اپ بحال کریں",
  translationsDisclosure: "14 زبانوں میں 12 بنیادی اصطلاحات کی تصدیق ہو چکی؛ دیگر لیبلز نظرثانی کے مراحل میں ہیں۔",
  offlinePackRequired: "آف لائن پیش نظارہ · تصدیق کے لیے {book} پیک ڈاؤن لوڈ کریں",
  downloadPack: "پیک ڈاؤن لوڈ",
  parallelNarrations: "مزید روایات ({n})",
  boardToMap: "بورڈ تا نقشہ",
  myConnectionsOverlay: "میرے روابط",
  fullRenderGpu: "مکمل 40K GPU منظر",
  resetDefaults: "سسٹم ڈیفالٹس بحال کریں",
};

const fa: V08Dict = {
  caseBoardTitle: "تخته پژوهش",
  provFact: "مستند (پیوند تأییدشده)",
  provSuggested: "تطبیق موضوعی / واژگانی (خودکار)",
  provPersonal: "یادداشت مطالعه شخصی",
  gradeSahih: "صحیح",
  gradeHasan: "حسن",
  gradeDaifStudy: "ضعیف · نگهداری برای پژوهش",
  gradeUngraded: "در انتظار درجه‌بندی",
  classicalTafsir: "تفسیر کلاسیک",
  modernReflection: "تأمل معاصر · نه برهان قطعی",
  notAFatwa: "فضای پژوهش و تدبر — برای احکام شرعی با عالمان دینی مشورت کنید.",
  enFallbackPill: "EN",
  navBooks: "کتاب‌ها",
  navCaseBoard: "تخته پژوهش",
  viewBoard: "تخته",
  viewMap: "نقشه",
  viewList: "فهرست",
  quickPin: "+ سنجاق سریع",
  evidenceDrawer: "کشوی شواهد",
  fitAll: "نمایش همه",
  fullscreen: "تمام‌صفحه",
  exitFullscreen: "خروج از تمام‌صفحه",
  wireColor: "رنگ رشته",
  userWireBadge: "کاربر",
  contrastWarn: "کنتراست کم (< 3:1) — هاله فعال شد",
  aiOptInLabel: "پیشنهاد واژگانی محلی (اختیاری، خاموش در احکام)",
  safeModeBanner: "حالت ایمن فعال است (GPU خاموش)",
  exitSafeMode: "خروج و بارگذاری عادی",
  checkUpdates: "بررسی به‌روزرسانی",
  lastChecked: "آخرین بررسی: {time}",
  autoCheckOptIn: "بررسی خودکار به‌روزرسانی (اختیاری)",
  exportBackup: "خروجی پشتیبان کامل",
  restoreBackup: "بازیابی پشتیبان",
  translationsDisclosure: "۱۲ اصطلاح اصلی در ۱۴ زبان تأیید شده؛ برچسب‌های فرعی در انتظار بازبینی عمومی است.",
  offlinePackRequired: "پیش‌نمایش آفلاین · بسته {book} را برای تأیید دریافت کنید",
  downloadPack: "دریافت بسته",
  parallelNarrations: "نقل‌های هم‌سنگ ({n})",
  boardToMap: "تخته به نقشه",
  myConnectionsOverlay: "پیوندهای من",
  fullRenderGpu: "نمای کامل ۴۰ هزار GPU",
  resetDefaults: "بازنشانی به پیش‌فرض سیستم",
};

const fr: V08Dict = {
  ...en,
  caseBoardTitle: "Tableau d'étude",
  provFact: "Fait (Lien vérifié)",
  provSuggested: "Correspondance thématique (Auto)",
  provPersonal: "Note d'étude personnelle",
  gradeSahih: "Sahih",
  gradeHasan: "Hasan",
  gradeDaifStudy: "Da'if · Conservé pour étude",
  gradeUngraded: "Degré en attente",
  classicalTafsir: "Tafsir classique",
  modernReflection: "Réflexion moderne · Pas une preuve",
  notAFatwa: "Espace d'étude et de réflexion — consultez un savant qualifié pour les avis religieux.",
  navBooks: "Livres",
  navCaseBoard: "Tableau",
  viewBoard: "Tableau",
  viewMap: "Carte",
  viewList: "Liste",
  quickPin: "+ Épingler",
  evidenceDrawer: "Tiroir de preuves",
  fitAll: "Tout ajuster",
  fullscreen: "Plein écran",
  exitFullscreen: "Quitter le plein écran",
  wireColor: "Couleur du fil",
  userWireBadge: "Perso",
  checkUpdates: "Vérifier les mises à jour",
  lastChecked: "Dernière vérif. : {time}",
  exportBackup: "Exporter sauvegarde",
  restoreBackup: "Restaurer sauvegarde",
  parallelNarrations: "Également rapporté ({n})",
  boardToMap: "Tableau en carte",
  myConnectionsOverlay: "Mes liens",
  resetDefaults: "Réinitialiser aux défauts OS",
};

const es: V08Dict = {
  ...en,
  caseBoardTitle: "Tablero de estudio",
  provFact: "Hecho (Enlace verificado)",
  provSuggested: "Coincidencia temática (Auto)",
  provPersonal: "Nota personal de estudio",
  gradeSahih: "Sahih",
  gradeHasan: "Hasan",
  gradeDaifStudy: "Da'if · Conservado para estudio",
  gradeUngraded: "Grado pendiente",
  classicalTafsir: "Tafsir clásico",
  modernReflection: "Reflexión moderna · No es prueba",
  notAFatwa: "Espacio de estudio y reflexión — consulte a eruditos cualificados para dictámenes religiosos.",
  navBooks: "Libros",
  navCaseBoard: "Tablero",
  viewBoard: "Tablero",
  viewMap: "Mapa",
  viewList: "Lista",
  quickPin: "+ Fijar",
  fitAll: "Ajustar todo",
  fullscreen: "Pantalla completa",
  checkUpdates: "Buscar actualizaciones",
  exportBackup: "Exportar copia",
  restoreBackup: "Restaurar copia",
};

const pt: V08Dict = {
  ...en,
  caseBoardTitle: "Quadro de estudo",
  provFact: "Fato (Vínculo verificado)",
  provSuggested: "Correspondência temática (Auto)",
  provPersonal: "Nota pessoal de estudo",
  gradeSahih: "Sahih",
  gradeHasan: "Hasan",
  gradeDaifStudy: "Da'if · Mantido para estudo",
  gradeUngraded: "Grau pendente",
  classicalTafsir: "Tafsir clássico",
  modernReflection: "Reflexão moderna · Não é prova",
  notAFatwa: "Espaço de estudo e reflexão — consulte estudiosos qualificados para pareceres religiosos.",
  navBooks: "Livros",
  navCaseBoard: "Quadro",
  viewBoard: "Quadro",
  viewMap: "Mapa",
  viewList: "Lista",
  quickPin: "+ Fixar",
  fitAll: "Ajustar tudo",
  fullscreen: "Tela cheia",
  checkUpdates: "Verificar atualizações",
};

const de: V08Dict = {
  ...en,
  caseBoardTitle: "Studienboard",
  provFact: "Fakt (Verifizierter Link)",
  provSuggested: "Themen-/Worttreffer (Auto)",
  provPersonal: "Persönliche Studiennotiz",
  gradeSahih: "Sahih",
  gradeHasan: "Hasan",
  gradeDaifStudy: "Da'if · Für Studium behalten",
  gradeUngraded: "Einstufung ausstehend",
  classicalTafsir: "Klassischer Tafsir",
  modernReflection: "Moderne Reflexion · Kein Beweis",
  notAFatwa: "Studien- & Reflexionsbereich — konsultieren Sie qualifizierte Gelehrte für religiöse Urteile.",
  navBooks: "Bücher",
  navCaseBoard: "Board",
  viewBoard: "Board",
  viewMap: "Karte",
  viewList: "Liste",
  quickPin: "+ Anheften",
  fitAll: "Alles einpassen",
  fullscreen: "Vollbild",
  checkUpdates: "Nach Updates suchen",
};

const ru: V08Dict = {
  ...en,
  caseBoardTitle: "Доска изучения",
  provFact: "Факт (проверенная связь)",
  provSuggested: "Совпадение темы (авто)",
  provPersonal: "Личная заметка",
  gradeSahih: "Сахих",
  gradeHasan: "Хасан",
  gradeDaifStudy: "Даиф · для изучения",
  gradeUngraded: "Оценка ожидается",
  classicalTafsir: "Классический тафсир",
  modernReflection: "Современное размышление · не доказательство",
  notAFatwa: "Пространство для изучения — по вопросам шариатских решений обращайтесь к учёным.",
  navBooks: "Книги",
  navCaseBoard: "Доска",
  viewBoard: "Доска",
  viewMap: "Карта",
  viewList: "Список",
  checkUpdates: "Проверить обновления",
};

const zh: V08Dict = {
  ...en,
  caseBoardTitle: "研习看板",
  provFact: "事实（已验证关联）",
  provSuggested: "主题/关键词匹配（自动）",
  provPersonal: "个人研习笔记",
  gradeSahih: "Sahih（正确）",
  gradeHasan: "Hasan（良好）",
  gradeDaifStudy: "Da'if（弱传）· 仅作研习保留",
  gradeUngraded: "待定级",
  classicalTafsir: "经典古注（Tafsir）",
  modernReflection: "现代省思 · 非确证依据",
  notAFatwa: "研习与省思空间 — 教法判例请咨询合资格学者。",
  navBooks: "圣训典籍",
  navCaseBoard: "研习看板",
  viewBoard: "看板",
  viewMap: "图谱",
  viewList: "列表",
  checkUpdates: "检查更新",
};

const hi: V08Dict = {
  ...en,
  caseBoardTitle: "अध्ययन बोर्ड",
  provFact: "तथ्य (सत्यापित लिंक)",
  provSuggested: "विषय / शब्द मिलान (स्वतः)",
  provPersonal: "व्यक्तिगत अध्ययन नोट",
  gradeSahih: "सहीह",
  gradeHasan: "हसन",
  gradeDaifStudy: "ज़ईफ़ · अध्ययन हेतु रखा गया",
  gradeUngraded: "श्रेणी लंबित",
  classicalTafsir: "क्लासिकल तफ़सीर",
  modernReflection: "आधुनिक चिंतन · प्रमाण नहीं",
  notAFatwa: "अध्ययन और चिंतन स्थान — धार्मिक निर्णयों के लिए योग्य विद्वानों से परामर्श करें।",
  navBooks: "किताबें",
  navCaseBoard: "बोर्ड",
  viewBoard: "बोर्ड",
  viewMap: "मानचित्र",
  viewList: "सूची",
  checkUpdates: "अपडेट जांचें",
};

const id: V08Dict = {
  ...en,
  caseBoardTitle: "Papan Studi",
  provFact: "Fakta (Tautan Terverifikasi)",
  provSuggested: "Kecocokan Tema / Kata (Otomatis)",
  provPersonal: "Catatan Studi Pribadi",
  gradeSahih: "Sahih",
  gradeHasan: "Hasan",
  gradeDaifStudy: "Da'if · Disimpan untuk studi",
  gradeUngraded: "Menunggu penilaian",
  classicalTafsir: "Tafsir Klasik",
  modernReflection: "Refleksi Modern · Bukan Bukti",
  notAFatwa: "Ruang studi & refleksi — konsultasikan dengan ulama berkompeten untuk hukum agama.",
  navBooks: "Kitab",
  navCaseBoard: "Papan",
  viewBoard: "Papan",
  viewMap: "Peta",
  viewList: "Daftar",
  checkUpdates: "Periksa Pembaruan",
};

const ja: V08Dict = {
  ...en,
  caseBoardTitle: "学習ボード",
  provFact: "事実（検証済みリンク）",
  provSuggested: "テーマ・語句一致（自動）",
  provPersonal: "個人学習ノート",
  gradeSahih: "サヒーフ",
  gradeHasan: "ハサン",
  gradeDaifStudy: "ダイーフ · 学習用に保持",
  gradeUngraded: "判定保留",
  classicalTafsir: "古典タフシール",
  modernReflection: "現代的省察 · 証明ではない",
  notAFatwa: "学習・省察用スペース — 宗教的判断は資格ある学者にご相談ください。",
  navBooks: "聖典・書籍",
  navCaseBoard: "ボード",
  viewBoard: "ボード",
  viewMap: "マップ",
  viewList: "一覧",
  checkUpdates: "アップデート確認",
};

export const V08_STRINGS: Record<LangCode, V08Dict> = {
  en, fr, ar, fa, es, pt, de, ru, zh, hi, ur, bn, id, ja,
};

export const CORE_12_PROVENANCE_KEYS: V08Key[] = [
  "caseBoardTitle",
  "provFact",
  "provSuggested",
  "provPersonal",
  "gradeSahih",
  "gradeHasan",
  "gradeDaifStudy",
  "gradeUngraded",
  "classicalTafsir",
  "modernReflection",
  "notAFatwa",
  "enFallbackPill",
];

export function tV08(code: LangCode, key: V08Key, params: MsgParams = {}): string {
  let out = V08_STRINGS[code]?.[key] ?? V08_STRINGS.en[key];
  for (const [name, value] of Object.entries(params)) {
    const rendered = typeof value === "number" ? fmtNum(code, value) : value;
    out = out.split(`{${name}}`).join(rendered);
  }
  return out;
}
