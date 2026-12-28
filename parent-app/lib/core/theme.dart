import 'package:flutter/foundation.dart' show defaultTargetPlatform, kIsWeb;
import 'package:flutter/material.dart';

/// The FamilyGuard look: deep indigo through violet to teal, used by every header and hero card. White text reads on all of it.
const brandGradient = LinearGradient(
  begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF3A1C8C), Color(0xFF5A35D6), Color(0xFF0B7F7A)], stops: [0, 0.55, 1],
);
const brandGlow = Color(0xFF5A35D6);

/// Design tokens from the Phase 2 design system.
class FgColors extends ThemeExtension<FgColors> {
  const FgColors({
    required this.navy900, required this.navy700, required this.ok, required this.okBg, required this.warn,
    required this.warnBg, required this.danger, required this.dangerBg, required this.accentBg, required this.muted,
    required this.border,
  });
  final Color navy900, navy700, ok, okBg, warn, warnBg, danger, dangerBg, accentBg, muted, border;

  static const light = FgColors(
    navy900: Color(0xFF22134F), navy700: Color(0xFF3A1C8C), ok: Color(0xFF12805C), okBg: Color(0xFFE3F5EE),
    warn: Color(0xFFB26A00), warnBg: Color(0xFFFFF1DB), danger: Color(0xFFC23B3B), dangerBg: Color(0xFFFBE6E6),
    accentBg: Color(0xFFEDE8FF), muted: Color(0xFF615C7A), border: Color(0xFFE6E2F2),
  );
  static const dark = FgColors(
    navy900: Color(0xFF22134F), navy700: Color(0xFF3A1C8C), ok: Color(0xFF34C38F), okBg: Color(0xFF10372C),
    warn: Color(0xFFF5B547), warnBg: Color(0xFF3A2C10), danger: Color(0xFFFF7A7A), dangerBg: Color(0xFF3C1B1B),
    accentBg: Color(0xFF2A2257), muted: Color(0xFFABA6C8), border: Color(0xFF332D58),
  );

  @override
  FgColors copyWith() => this;
  @override
  FgColors lerp(ThemeExtension<FgColors>? other, double t) => this;
}

extension FgTheme on BuildContext {
  FgColors get fg => Theme.of(this).extension<FgColors>()!;
}

ThemeData buildTheme(Brightness b) {
  final dark = b == Brightness.dark;
  final fg = dark ? FgColors.dark : FgColors.light;
  final accent = dark ? const Color(0xFFA794FF) : const Color(0xFF5A35D6);
  final scheme = ColorScheme.fromSeed(seedColor: accent, brightness: b).copyWith(
    primary: accent,
    secondary: dark ? const Color(0xFF4FD1C5) : const Color(0xFF0B7F7A),
    surface: dark ? const Color(0xFF191534) : Colors.white,
    onSurface: dark ? const Color(0xFFEDEAFB) : const Color(0xFF1C1440),
    error: fg.danger,
  );
  final base = ThemeData(brightness: b);
  final text = base.textTheme.apply(bodyColor: scheme.onSurface, displayColor: scheme.onSurface);
  OutlineInputBorder outline(Color c, [double w = 1]) =>
      OutlineInputBorder(borderRadius: BorderRadius.circular(14), borderSide: BorderSide(color: c, width: w));
  return ThemeData(
    useMaterial3: true,
    fontFamilyFallback: const ['NotoSansEthiopic'], // Amharic text; the bundled font also works where the system has none (web)
    colorScheme: scheme,
    textTheme: text,
    scaffoldBackgroundColor: dark ? const Color(0xFF100D24) : const Color(0xFFF6F4FD),
    extensions: [fg],
    // The sparkle splash needs fragment shaders: use it on Android only, as Flutter itself does, and the ripple elsewhere (web, tests).
    splashFactory: (defaultTargetPlatform == TargetPlatform.android && !kIsWeb) ? InkSparkle.splashFactory : InkRipple.splashFactory,
    appBarTheme: AppBarTheme(
      backgroundColor: fg.navy900, foregroundColor: Colors.white, elevation: 0, scrolledUnderElevation: 0, centerTitle: false,
      surfaceTintColor: Colors.transparent,
      shape: const RoundedRectangleBorder(borderRadius: BorderRadius.vertical(bottom: Radius.circular(24))),
    ),
    cardTheme: CardThemeData(
      color: scheme.surface, elevation: 1, margin: EdgeInsets.zero, surfaceTintColor: Colors.transparent,
      shadowColor: (dark ? Colors.black : const Color(0xFF3A1C8C)).withValues(alpha: dark ? 0.4 : 0.08),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(22), side: BorderSide(color: fg.border.withValues(alpha: 0.6))),
    ),
    filledButtonTheme: FilledButtonThemeData(
      style: FilledButton.styleFrom(
        minimumSize: const Size.fromHeight(54), elevation: 0,
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600, letterSpacing: 0.2),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
    ),
    outlinedButtonTheme: OutlinedButtonThemeData(
      style: OutlinedButton.styleFrom(
        minimumSize: const Size.fromHeight(54), side: BorderSide(color: fg.border, width: 1.2),
        textStyle: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600),
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
      ),
    ),
    textButtonTheme: TextButtonThemeData(style: TextButton.styleFrom(textStyle: const TextStyle(fontWeight: FontWeight.w600))),
    inputDecorationTheme: InputDecorationTheme(
      filled: true, fillColor: dark ? const Color(0xFF221D45) : const Color(0xFFF9F8FE),
      contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
      border: outline(fg.border), enabledBorder: outline(fg.border),
      focusedBorder: outline(accent, 1.8), errorBorder: outline(fg.danger), focusedErrorBorder: outline(fg.danger, 1.8),
    ),
    navigationBarTheme: NavigationBarThemeData(
      backgroundColor: scheme.surface, indicatorColor: fg.accentBg, height: 72, elevation: 8,
      indicatorShape: const StadiumBorder(),
      surfaceTintColor: Colors.transparent, shadowColor: Colors.black,
      labelTextStyle: WidgetStateProperty.resolveWith((st) => TextStyle(
          fontSize: 12, fontWeight: st.contains(WidgetState.selected) ? FontWeight.w700 : FontWeight.w500,
          color: st.contains(WidgetState.selected) ? accent : fg.muted)),
    ),
    dialogTheme: DialogThemeData(backgroundColor: scheme.surface, surfaceTintColor: Colors.transparent, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(24))),
    snackBarTheme: SnackBarThemeData(behavior: SnackBarBehavior.floating, shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14))),
    dividerTheme: DividerThemeData(color: fg.border, space: 1),
  );
}
