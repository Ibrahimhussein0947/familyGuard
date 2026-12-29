import 'dart:convert';
import 'dart:typed_data';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/reports/reports_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

const _min = 60000;

Map<String, dynamic> _period(String from, String to, int dayCount, {num? change = 42.5}) => {
      'kind': 'WEEKLY', 'childName': 'Ali', 'from': from, 'to': to, 'totalMs': 285 * _min, 'dailyAverageMs': 40 * _min, 'activeDays': 5,
      'days': [for (var i = 0; i < dayCount; i++) {'date': '2026-03-${(i + 1).toString().padLeft(2, '0')}', 'totalMs': (i % 3) * 30 * _min}],
      'busiestDay': {'date': '2026-03-03', 'totalMs': 60 * _min},
      'topApps': [{'packageName': 'a', 'label': 'Roblox', 'category': 'games', 'ms': 140 * _min, 'launches': 10}],
      'byCategory': [{'category': 'games', 'ms': 140 * _min}],
      'previous': {'from': '2026-02-23', 'to': '2026-03-01', 'totalMs': 200 * _min},
      'changePct': change, 'deviceLimitDaysExceeded': 2,
    };

class FakeReports {
  final requests = <String>[];
  int pdfStatus = 200;
  bool dismissed = false;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    requests.add('$p?${r.url.query}');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') {
      return j([
        {'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [
          {'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': [
            {'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'enforcementTier': 'STRONG', 'lastSeenAt': DateTime.now().toIso8601String()}
          ]}
        ]}
      ]);
    }
    if (p == '/children/c1/reports/daily') {
      return j({'date': 'x', 'totalMs': 30 * _min, 'topApp': null, 'apps': [], 'byCategory': [], 'blockedApps': [], 'limitViolations': [], 'devices': []});
    }
    if (p == '/children/c1/usage') return j({'days': [], 'apps': []});
    if (p == '/children/c1/insights') {
      return j({'window': {'from': '2026-03-02', 'to': '2026-03-08'}, 'enoughData': true, 'insights': dismissed ? [] : [
        {'id': 'i1', 'kind': 'EXCESSIVE_USAGE', 'severity': 'WARNING', 'message': 'Ali averaged 4 h 10 min of screen time a day over the last 7 days.', 'evidence': {}, 'createdAt': '2026-03-09T00:00:00Z'}
      ]});
    }
    if (p == '/insights/i1/dismiss' && r.method == 'POST') { dismissed = true; return j({'dismissed': true}); }
    if (p == '/children/c1/reports/weekly') return j(_period('2026-03-02', '2026-03-08', 7));
    if (p == '/children/c1/reports/monthly') return j(_period('2026-03-01', '2026-03-31', 31, change: null));
    if (p == '/children/c1/reports/day.pdf') {
      if (pdfStatus != 200) return j({'message': 'Report unavailable'}, pdfStatus);
      return http.Response.bytes(utf8.encode('%PDF-1.3 fake day'), 200, headers: {'content-type': 'application/pdf'});
    }
    if (p == '/children/c1/reports/weekly.pdf') {
      if (pdfStatus != 200) return j({'message': 'Report unavailable'}, pdfStatus);
      return http.Response.bytes(utf8.encode('%PDF-1.3 fake'), 200, headers: {'content-type': 'application/pdf'});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> pumpUntil(WidgetTester t, Finder f, {int steps = 80}) async {
  for (var i = 0; i < steps && f.evaluate().isEmpty; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Future<void> boot(WidgetTester t, FakeReports fb, {Future<void> Function(String, Uint8List)? saver}) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
    if (saver != null) pdfSaverProvider.overrideWithValue(saver),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 1800));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await t.pumpWidget(UncontrolledProviderScope(
    container: container,
    child: MaterialApp(theme: buildTheme(Brightness.light), home: const ReportsScreen()),
  ));
  await pumpUntil(t, find.text('Day'));
}

void main() {
  testWidgets('Reports: Week tab shows totals, comparison, limit days, and navigates between weeks', (t) async {
    final fb = FakeReports();
    await boot(t, fb);
    await t.tap(find.text('Week'));
    await pumpUntil(t, find.textContaining('vs previous week'));

    expect(find.text('4h 45m'), findsOneWidget);
    expect(find.textContaining('+42.5% vs previous week'), findsOneWidget);
    expect(find.text('2 days over the daily limit'), findsOneWidget);
    expect(find.text('Roblox'), findsOneWidget);
    expect(find.text('This week'), findsOneWidget);
    expect(fb.requests.any((r) => r.startsWith('/children/c1/reports/weekly?date=')), isTrue);

    await t.tap(find.byTooltip('Previous week'));
    await t.pump(const Duration(milliseconds: 200));
    await pumpUntil(t, find.textContaining('–'));
    expect(find.text('This week'), findsNothing);
    final dates = fb.requests.where((r) => r.startsWith('/children/c1/reports/weekly?date=')).toSet();
    expect(dates.length, 2); // a different week was requested
    expect(find.byTooltip('Next week'), findsOneWidget);
  });

  testWidgets('Reports: Month tab with nothing to compare says so, and cannot go into the future', (t) async {
    final fb = FakeReports();
    await boot(t, fb);
    await t.tap(find.text('Month'));
    await pumpUntil(t, find.text('Nothing to compare with'));
    expect(find.text('Nothing to compare with'), findsOneWidget);
    expect(fb.requests.any((r) => RegExp(r'reports/monthly\?month=\d{4}-\d{2}$').hasMatch(r)), isTrue);
    final next = t.widget<IconButton>(find.widgetWithIcon(IconButton, Icons.chevron_right));
    expect(next.onPressed, isNull);
  });

  testWidgets('Reports: Export downloads the authenticated PDF and hands it to the saver', (t) async {
    final fb = FakeReports();
    String? savedName;
    Uint8List? savedBytes;
    await boot(t, fb, saver: (n, b) async { savedName = n; savedBytes = b; });
    await t.tap(find.text('Week'));
    await pumpUntil(t, find.text('Export as PDF'));
    await t.tap(find.text('Export as PDF'));
    for (var i = 0; i < 30 && savedName == null; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(savedName, 'familyguard-weekly-2026-03-02.pdf');
    expect(utf8.decode(savedBytes!.sublist(0, 5)), '%PDF-');
    expect(fb.requests.any((r) => r.startsWith('/children/c1/reports/weekly.pdf?date=')), isTrue);
  });

  testWidgets('Reports: Custom asks for the chosen dates and lets the parent change them', (t) async {
    final fb = FakeReports();
    await boot(t, fb);
    await t.tap(find.text('Custom'));
    await pumpUntil(t, find.text('No usage in these dates.'));
    String day(DateTime d) => d.toIso8601String().substring(0, 10);
    final now = DateTime.now();
    expect(fb.requests, contains('/children/c1/usage?from=${day(DateTime(now.year, now.month, now.day - 13))}&to=${day(now)}'));
    await t.tap(find.byIcon(Icons.date_range_rounded));
    await t.pumpAndSettle();
    expect(find.byType(DateRangePickerDialog), findsOneWidget);
  });

  testWidgets('Reports: the Day tab can export that day as a PDF', (t) async {
    final fb = FakeReports();
    String? savedName;
    Uint8List? savedBytes;
    await boot(t, fb, saver: (n, b) async { savedName = n; savedBytes = b; });
    await pumpUntil(t, find.text('Export day as PDF'));
    await t.ensureVisible(find.text('Export day as PDF'));
    await t.tap(find.text('Export day as PDF'));
    for (var i = 0; i < 30 && savedName == null; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(savedName, startsWith('familyguard-daily-'));
    expect(utf8.decode(savedBytes!.sublist(0, 5)), '%PDF-');
    expect(fb.requests.any((r) => r.startsWith('/children/c1/reports/day.pdf?date=')), isTrue);
  });

  testWidgets('Reports: a failed export shows the server message and nothing is saved', (t) async {
    final fb = FakeReports()..pdfStatus = 500;
    var saved = false;
    await boot(t, fb, saver: (n, b) async { saved = true; });
    await t.tap(find.text('Week'));
    await pumpUntil(t, find.text('Export as PDF'));
    await t.tap(find.text('Export as PDF'));
    await pumpUntil(t, find.text('Report unavailable'));
    expect(find.text('Report unavailable'), findsOneWidget);
    expect(saved, isFalse);
    expect(find.text('Export as PDF'), findsOneWidget); // button is usable again
  });

  testWidgets('Reports: Week tab shows insights with their severity and lets the parent dismiss one', (t) async {
    final fb = FakeReports();
    await boot(t, fb);
    await t.tap(find.text('Week'));
    await pumpUntil(t, find.textContaining('averaged 4 h 10 min'));
    expect(find.text('Needs attention'), findsOneWidget);
    expect(find.textContaining('observations, not judgements'), findsOneWidget);

    await t.tap(find.text('Dismiss'));
    await pumpUntil(t, find.text('Nothing unusual this week'));
    expect(find.textContaining('averaged 4 h 10 min'), findsNothing);
    expect(fb.dismissed, isTrue);
  });
}
