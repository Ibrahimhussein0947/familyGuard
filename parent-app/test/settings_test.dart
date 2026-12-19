import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/settings/settings_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeAccount {
  bool? weeklySummary; // null = field absent (older server)
  bool? dailySummary;
  bool? monthlySummary;
  int? quietFrom, quietTo;
  final patches = <Map<String, dynamic>>[];
  bool failPatch = false;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me' && r.method == 'GET') {
      return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': [], if (weeklySummary != null) 'weeklySummary': weeklySummary, if (dailySummary != null) 'dailySummary': dailySummary, if (monthlySummary != null) 'monthlySummary': monthlySummary, 'quietFromMinute': quietFrom, 'quietToMinute': quietTo});
    }
    if (p == '/me' && r.method == 'PATCH') {
      if (failPatch) return j({'message': 'Server is busy'}, 500);
      final body = jsonDecode(r.body) as Map<String, dynamic>;
      patches.add(body);
      if (body['weeklySummary'] is bool) weeklySummary = body['weeklySummary'] as bool;
      if (body['dailySummary'] is bool) dailySummary = body['dailySummary'] as bool;
      if (body['monthlySummary'] is bool) monthlySummary = body['monthlySummary'] as bool;
      if (body.containsKey('quietFromMinute')) { quietFrom = body['quietFromMinute'] as int?; quietTo = body['quietToMinute'] as int?; }
      return j({'id': 'u'});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<ProviderContainer> boot(WidgetTester t, FakeAccount fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 1400));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(
    container: container,
    child: MaterialApp(theme: buildTheme(Brightness.light), home: const SettingsScreen()),
  ));
  await t.pump(const Duration(milliseconds: 100));
  return container;
}

Finder _tile(String title) => find.widgetWithText(SwitchListTile, title);
Switch _switchOf(WidgetTester t, String title) => t.widget<Switch>(find.descendant(of: _tile(title), matching: find.byType(Switch)));
Switch _switch(WidgetTester t) => _switchOf(t, 'Weekly summary');

void main() {
  testWidgets('Settings: weekly summary is on by default (older servers send no field)', (t) async {
    await boot(t, FakeAccount());
    expect(find.text('Weekly summary'), findsOneWidget);
    expect(_switch(t).value, isTrue);
  });

  testWidgets('Settings: turning it off sends the choice to the server and the switch stays off', (t) async {
    final fb = FakeAccount()..weeklySummary = true;
    await boot(t, fb);
    await t.tap(find.descendant(of: _tile('Weekly summary'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches, [{'weeklySummary': false}]);
    expect(_switch(t).value, isFalse);

    await t.tap(find.descendant(of: _tile('Weekly summary'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches.last, {'weeklySummary': true});
    expect(_switch(t).value, isTrue);
  });

  testWidgets('Settings: if saving fails the switch does not pretend it worked', (t) async {
    final fb = FakeAccount()..weeklySummary = true..failPatch = true;
    await boot(t, fb);
    await t.tap(find.descendant(of: _tile('Weekly summary'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(_switch(t).value, isTrue); // still the stored value
    expect(find.textContaining('Server is busy'), findsOneWidget);
  });

  testWidgets('Settings: daily summary is off and monthly is on by default (older servers send no field)', (t) async {
    await boot(t, FakeAccount());
    expect(find.text('Daily summary'), findsOneWidget);
    expect(find.text('Monthly report'), findsOneWidget);
    expect(_switchOf(t, 'Daily summary').value, isFalse);
    expect(_switchOf(t, 'Monthly report').value, isTrue);
  });

  testWidgets('Settings: turning the daily summary on and the monthly report off sends each choice', (t) async {
    final fb = FakeAccount();
    await boot(t, fb);
    await t.tap(find.descendant(of: _tile('Daily summary'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    await t.tap(find.descendant(of: _tile('Monthly report'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches, [{'dailySummary': true}, {'monthlySummary': false}]);
    expect(_switchOf(t, 'Daily summary').value, isTrue);
    expect(_switchOf(t, 'Monthly report').value, isFalse);
    expect(_switchOf(t, 'Weekly summary').value, isTrue); // untouched
  });

  testWidgets('Settings: quiet hours are off by default; turning them on sends a night window, and off clears both', (t) async {
    final fb = FakeAccount();
    await boot(t, fb);
    expect(find.text('From'), findsNothing);
    await t.ensureVisible(find.widgetWithText(SwitchListTile, 'Quiet hours'));
    await t.tap(find.descendant(of: find.widgetWithText(SwitchListTile, 'Quiet hours'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches.last, {'quietFromMinute': 22 * 60, 'quietToMinute': 7 * 60});
    expect(find.text('10:00 PM'), findsOneWidget);
    expect(find.text('7:00 AM'), findsOneWidget);
    expect(find.textContaining('An SOS or protection being switched off always rings'), findsOneWidget);

    await t.tap(find.descendant(of: find.widgetWithText(SwitchListTile, 'Quiet hours'), matching: find.byType(Switch)));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches.last, {'quietFromMinute': null, 'quietToMinute': null});
    expect(find.text('From'), findsNothing);
  });
}
