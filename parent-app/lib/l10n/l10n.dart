import 'am.dart';
import 'om.dart';

/// Languages the app speaks. English is the source: every user-facing string is written in English in the code and looked up
/// with [tr]; a language without that string falls back to English, so a missing translation is never blank.
enum AppLang {
  en('en', 'English'),
  am('am', 'አማርኛ'),
  om('om', 'Afaan Oromoo');

  const AppLang(this.code, this.nativeName);
  final String code;
  final String nativeName;

  static AppLang fromCode(String? c) => AppLang.values.firstWhere((l) => l.code == c, orElse: () => AppLang.en);
}

/// The language in use. Set by the language controller; read by [tr].
class L10n {
  static AppLang current = AppLang.en;

  /// All translations, for tests that check coverage.
  static Map<String, String> table(AppLang l) => switch (l) { AppLang.am => amharic, AppLang.om => oromo, AppLang.en => const {} };
}

const _monthsEn = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const _monthsAm = ['ጃንዋሪ', 'ፌብሩዋሪ', 'ማርች', 'ኤፕሪል', 'ሜይ', 'ጁን', 'ጁላይ', 'ኦገስት', 'ሴፕቴምበር', 'ኦክቶበር', 'ኖቬምበር', 'ዲሴምበር'];
const _monthsOm = ['Amajjii', 'Guraandhala', 'Bitootessa', 'Eebila', 'Caamsaa', 'Waxabajjii', 'Adooleessa', 'Hagayya', 'Fuulbana', 'Onkololeessa', 'Sadaasa', 'Muddee'];
const _dayInitialsEn = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const _dayInitialsAm = ['ሰ', 'ማ', 'ረ', 'ሐ', 'አ', 'ቅ', 'እ'];
const _dayInitialsOm = ['W', 'K', 'R', 'K', 'J', 'S', 'D'];

/// Month name (1 to 12) in the current language. Full names; [short] keeps three letters in English only.
String monthName(int month, {bool short = false}) {
  final i = (month - 1).clamp(0, 11);
  return switch (L10n.current) {
    AppLang.am => _monthsAm[i],
    AppLang.om => _monthsOm[i],
    AppLang.en => short ? _monthsEn[i].substring(0, 3) : _monthsEn[i],
  };
}

/// One-letter weekday for chart labels; [weekday] is DateTime.weekday (1 = Monday).
String weekdayInitial(int weekday) {
  final i = (weekday - 1).clamp(0, 6);
  return switch (L10n.current) { AppLang.am => _dayInitialsAm[i], AppLang.om => _dayInitialsOm[i], AppLang.en => _dayInitialsEn[i] };
}

final RegExp _ph = RegExp(r'\{(\w+)\}');

/// Looks up [en] in the current language and fills `{name}` placeholders from [args]. Write the English text exactly once,
/// here: it is also the key. Keep placeholders as `{name}` so translators can move them.
String tr(String en, [Map<String, Object?>? args]) {
  final t = L10n.table(L10n.current)[en] ?? en;
  if (args == null || args.isEmpty) return t;
  return t.replaceAllMapped(_ph, (m) => args.containsKey(m[1]) ? '${args[m[1]]}' : m[0]!);
}
