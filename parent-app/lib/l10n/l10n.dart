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

final RegExp _ph = RegExp(r'\{(\w+)\}');

/// Looks up [en] in the current language and fills `{name}` placeholders from [args]. Write the English text exactly once,
/// here: it is also the key. Keep placeholders as `{name}` so translators can move them.
String tr(String en, [Map<String, Object?>? args]) {
  final t = L10n.table(L10n.current)[en] ?? en;
  if (args == null || args.isEmpty) return t;
  return t.replaceAllMapped(_ph, (m) => args.containsKey(m[1]) ? '${args[m[1]]}' : m[0]!);
}
