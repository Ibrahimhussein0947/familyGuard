import '../l10n/l10n.dart';
/// "2h 05m", "48m", "<1m"
String fmtMs(num ms) {
  if (ms > 0 && ms < 60000) return tr('<1m');
  final m = (ms / 60000).round();
  final h = m ~/ 60;
  final r = m % 60;
  if (h == 0) return tr('{m}m', {'m': r});
  return tr('{h}h {m}m', {'h': h, 'm': r.toString().padLeft(2, '0')});
}

String fmtMinutes(int m) => fmtMs(m * 60000);

String fmtClock(int minuteOfDay) {
  final h = minuteOfDay ~/ 60;
  final m = minuteOfDay % 60;
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:${m.toString().padLeft(2, '0')} ${h < 12 ? tr('AM') : tr('PM')}';
}

String ago(DateTime? t, {DateTime? now}) {
  if (t == null) return tr('never');
  final d = (now ?? DateTime.now()).difference(t.toLocal());
  if (d.inSeconds < 60) return tr('just now');
  if (d.inMinutes < 60) return tr('{inMinutes} min ago', {'inMinutes': d.inMinutes});
  if (d.inHours < 24) return tr('{inHours} h ago', {'inHours': d.inHours});
  return tr('{inDays} d ago', {'inDays': d.inDays});
}

String isoDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
