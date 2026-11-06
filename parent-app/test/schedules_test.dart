import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/schedules/schedules_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeSchedules {
  FakeSchedules(this.schedules);
  final List<Map<String, dynamic>> schedules;
  Map<String, dynamic>? savedSchedules;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'Africa/Cairo', 'families': []});
    if (p == '/families') {
      return j([
        {'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [
          {'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': [
            {'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'enforcementTier': 'BASIC', 'lastSeenAt': DateTime.now().toIso8601String()}
          ]}
        ]}
      ]);
    }
    if (p == '/children/c1/policy') return j({'serverTime': 'now', 'limits': [], 'schedules': schedules});
    if (p == '/children/c1/limits' && r.method == 'PUT') return j({'commands': []});
    if (p == '/children/c1/schedules' && r.method == 'PUT') {
      savedSchedules = jsonDecode(r.body) as Map<String, dynamic>;
      return j({'commands': []});
    }
    return j({'message': 'not found: $p'}, 404);
  }

  List<Map<String, dynamic>> get saved => (savedSchedules!['schedules'] as List).cast<Map<String, dynamic>>();
}

Future<void> boot(WidgetTester t, FakeSchedules fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 3000));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(
    container: container,
    child: MaterialApp(theme: buildTheme(Brightness.light), home: const SchedulesScreen()),
  ));
  for (var i = 0; i < 80 && find.text('Entertainment hours').evaluate().isEmpty; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Future<void> save(WidgetTester t) async {
  await t.tap(find.text('Save and send to device'));
  await t.pump(const Duration(milliseconds: 300));
  await t.pump(const Duration(milliseconds: 300));
}

void main() {
  testWidgets('Entertainment hours: off by default, nothing is sent for them', (t) async {
    final fb = FakeSchedules([]);
    await boot(t, fb);
    expect(find.text('Entertainment hours'), findsOneWidget);
    expect(find.text('Every day'), findsNothing); // day choice only appears when enabled
    await save(t);
    expect(fb.saved.where((s) => s['type'] == 'ENTERTAINMENT'), isEmpty);
    expect(fb.saved.single['type'], 'BEDTIME');
  });

  testWidgets('Entertainment hours: enabling it sends an ENTERTAINMENT schedule with the chosen days and the parent timezone', (t) async {
    final fb = FakeSchedules([]);
    await boot(t, fb);
    await t.tap(find.text('Only allow games, social and video during these hours'));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.textContaining('At all other times, including days you did not pick'), findsOneWidget);
    await t.tap(find.text('Mon-Fri'));
    await t.pump(const Duration(milliseconds: 100));
    await save(t);

    final ent = fb.saved.singleWhere((s) => s['type'] == 'ENTERTAINMENT');
    expect(ent['daysMask'], 31);
    expect(ent['startMinute'], 16 * 60);
    expect(ent['endMinute'], 18 * 60);
    expect(ent['timezone'], 'Africa/Cairo');
  });

  testWidgets('Entertainment hours: an existing window is shown and extra windows made elsewhere are kept on save', (t) async {
    Map<String, dynamic> ent(int start, int end) => {'type': 'ENTERTAINMENT', 'daysMask': 127, 'startMinute': start, 'endMinute': end, 'timezone': 'Africa/Cairo', 'enabled': true};
    final fb = FakeSchedules([ent(15 * 60, 17 * 60), ent(20 * 60, 21 * 60)]);
    await boot(t, fb);
    expect(find.text('Every day'), findsOneWidget); // switch starts on
    await save(t);
    final windows = fb.saved.where((s) => s['type'] == 'ENTERTAINMENT').map((s) => [s['startMinute'], s['endMinute']]).toList();
    expect(windows, [[15 * 60, 17 * 60], [20 * 60, 21 * 60]]);
  });

  testWidgets('Entertainment hours: turning an existing window off removes only that one', (t) async {
    Map<String, dynamic> ent(int start, int end) => {'type': 'ENTERTAINMENT', 'daysMask': 127, 'startMinute': start, 'endMinute': end, 'timezone': 'UTC', 'enabled': true};
    final fb = FakeSchedules([ent(15 * 60, 17 * 60), ent(20 * 60, 21 * 60)]);
    await boot(t, fb);
    await t.tap(find.text('Only allow games, social and video during these hours'));
    await t.pump(const Duration(milliseconds: 100));
    await save(t);
    final windows = fb.saved.where((s) => s['type'] == 'ENTERTAINMENT').map((s) => [s['startMinute'], s['endMinute']]).toList();
    expect(windows, [[20 * 60, 21 * 60]]);
  });
}
