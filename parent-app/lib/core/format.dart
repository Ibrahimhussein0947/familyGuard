/// "2h 05m", "48m", "<1m"
String fmtMs(num ms) {
  if (ms > 0 && ms < 60000) return '<1m';
  final m = (ms / 60000).round();
  final h = m ~/ 60;
  final r = m % 60;
  if (h == 0) return '${r}m';
  return '${h}h ${r.toString().padLeft(2, '0')}m';
}

String fmtMinutes(int m) => fmtMs(m * 60000);

String fmtClock(int minuteOfDay) {
  final h = minuteOfDay ~/ 60;
  final m = minuteOfDay % 60;
  final h12 = h % 12 == 0 ? 12 : h % 12;
  return '$h12:${m.toString().padLeft(2, '0')} ${h < 12 ? 'AM' : 'PM'}';
}

String ago(DateTime? t, {DateTime? now}) {
  if (t == null) return 'never';
  final d = (now ?? DateTime.now()).difference(t.toLocal());
  if (d.inSeconds < 60) return 'just now';
  if (d.inMinutes < 60) return '${d.inMinutes} min ago';
  if (d.inHours < 24) return '${d.inHours} h ago';
  return '${d.inDays} d ago';
}

String isoDay(DateTime d) =>
    '${d.year.toString().padLeft(4, '0')}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
