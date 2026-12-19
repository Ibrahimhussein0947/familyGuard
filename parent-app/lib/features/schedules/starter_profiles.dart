import '../../l10n/l10n.dart';
/// A common starting point for a child's age: a first set of limits to adjust, not a rule and not medical advice.
/// Every value is a multiple of 15 minutes so it fits the sliders on the Limits screen.
class StarterProfile {
  const StarterProfile({
    required this.label, required this.weekday, required this.weekend, required this.social, required this.games,
    required this.bedStart, required this.bedEnd,
  });
  final String label;
  final int weekday, weekend; // daily minutes for the whole phone
  final int social, games; // 0 = no limit set for this category
  final int bedStart, bedEnd; // minute of the day

  List<String> get summary => [
        tr('Whole phone: {weekday} on school days, {weekend} at weekends', {'weekday': _fmt(weekday), 'weekend': _fmt(weekend)}),
        if (social > 0) tr('Social media: {social} a day', {'social': _fmt(social)}) else tr('Social media: no separate limit'),
        if (games > 0) tr('Games: {games} a day', {'games': _fmt(games)}) else tr('Games: no separate limit'),
        tr('Bedtime: {bedStart} to {bedEnd}', {'bedStart': _clock(bedStart), 'bedEnd': _clock(bedEnd)}),
      ];
}

String _fmt(int m) => m < 60 ? tr('{m} min', {'m': m}) : (m % 60 == 0 ? tr('{h} h', {'h': m ~/ 60}) : tr('{m} h {m2} min', {'m': m ~/ 60, 'm2': m % 60}));
String _clock(int m) {
  final h = m ~/ 60, mm = m % 60;
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:${mm.toString().padLeft(2, '0')} ${h < 12 ? tr('AM') : tr('PM')}';
}

/// Null when the age is unknown or implausible (a birth year of 0 or in the future).
StarterProfile? starterProfileFor(int birthYear, {DateTime? now}) {
  final year = (now ?? DateTime.now()).year;
  final age = year - birthYear;
  if (birthYear <= 0 || age < 3 || age > 21) return null;
  if (age <= 8) {
    return StarterProfile(label: tr('Ages up to 8'), weekday: 60, weekend: 90, social: 0, games: 30, bedStart: 19 * 60 + 30, bedEnd: 7 * 60);
  }
  if (age <= 12) {
    return StarterProfile(label: tr('Ages 9 to 12'), weekday: 120, weekend: 180, social: 30, games: 45, bedStart: 20 * 60 + 30, bedEnd: 6 * 60 + 30);
  }
  if (age <= 15) {
    return StarterProfile(label: tr('Ages 13 to 15'), weekday: 180, weekend: 240, social: 60, games: 60, bedStart: 22 * 60, bedEnd: 6 * 60 + 30);
  }
  return StarterProfile(label: tr('Ages 16 and over'), weekday: 240, weekend: 300, social: 90, games: 90, bedStart: 23 * 60, bedEnd: 6 * 60 + 30);
}
