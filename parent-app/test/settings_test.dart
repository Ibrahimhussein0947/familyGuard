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
  final patches = <Map<String, dynamic>>[];
  bool failPatch = false;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me' && r.method == 'GET') {
      return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': [], if (weeklySummary != null) 'weeklySummary': weeklySummary});
    }
    if (p == '/me' && r.method == 'PATCH') {
      if (failPatch) return j({'message': 'Server is busy'}, 500);
      final body = jsonDecode(r.body) as Map<String, dynamic>;
      patches.add(body);
      if (body['weeklySummary'] is bool) weeklySummary = body['weeklySummary'] as bool;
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

Switch _switch(WidgetTester t) => t.widget<Switch>(find.byType(Switch));

void main() {
  testWidgets('Settings: weekly summary is on by default (older servers send no field)', (t) async {
    await boot(t, FakeAccount());
    expect(find.text('Weekly summary'), findsOneWidget);
    expect(_switch(t).value, isTrue);
  });

  testWidgets('Settings: turning it off sends the choice to the server and the switch stays off', (t) async {
    final fb = FakeAccount()..weeklySummary = true;
    await boot(t, fb);
    await t.tap(find.byType(Switch));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches, [{'weeklySummary': false}]);
    expect(_switch(t).value, isFalse);

    await t.tap(find.byType(Switch));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.patches.last, {'weeklySummary': true});
    expect(_switch(t).value, isTrue);
  });

  testWidgets('Settings: if saving fails the switch does not pretend it worked', (t) async {
    final fb = FakeAccount()..weeklySummary = true..failPatch = true;
    await boot(t, fb);
    await t.tap(find.byType(Switch));
    await t.pump(const Duration(milliseconds: 200));
    await t.pump(const Duration(milliseconds: 200));
    expect(_switch(t).value, isTrue); // still the stored value
    expect(find.textContaining('Server is busy'), findsOneWidget);
  });
}
