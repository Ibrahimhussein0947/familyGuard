import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/find/find_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeFind {
  FakeFind({this.canLocate = true, this.fix, this.lost, this.erase, this.locate, this.online = true});
  bool canLocate, online;
  Map<String, dynamic>? fix, lost, erase, locate;
  final calls = <String>[];
  final bodies = <Map<String, dynamic>>[];

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (r.method != 'GET') {
      calls.add('${r.method} $p');
      if (r.body.isNotEmpty) bodies.add(jsonDecode(r.body) as Map<String, dynamic>);
    }
    if (p == '/devices/d1/find' && r.method == 'GET') {
      return j({
        'device': {'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'lastSeenAt': DateTime.now().subtract(const Duration(minutes: 3)).toIso8601String(), 'batteryPercent': 4, 'batteryCharging': false, 'online': online},
        'sharingEnabled': canLocate,
        'canLocate': canLocate,
        'locationNote': canLocate ? null : 'Location sharing is off, so FamilyGuard does not show or collect this phone\'s location. Turn on lost mode if the phone is lost or stolen.',
        'lastFix': canLocate ? fix : null,
        'lostMode': lost,
        'locate': locate,
        'ring': null,
        'erase': erase,
      });
    }
    if (p == '/devices/d1/find/locate') { locate = {'id': 'c1', 'status': 'PENDING'}; return j(locate!, 201); }
    if (p == '/devices/d1/find/ring') return j({'id': 'c2', 'status': 'PENDING'}, 201);
    if (p == '/devices/d1/lost-mode') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      lost = b['enabled'] == true ? {'since': DateTime.now().toIso8601String(), 'until': DateTime.now().add(const Duration(hours: 24)).toIso8601String(), 'message': b['message'], 'contactPhone': b['contactPhone']} : null;
      return j({'enabled': b['enabled']});
    }
    if (p == '/devices/d1/erase' && r.method == 'POST') { erase = {'requestedAt': DateTime.now().toIso8601String(), 'command': {'id': 'c3', 'status': 'PENDING'}}; return j(erase!, 201); }
    if (p == '/devices/d1/erase' && r.method == 'DELETE') { erase = null; return j({'ok': true}); }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, FakeFind fb) async {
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
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const FindScreen(deviceId: 'd1'))));
  await settle(t);
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 40; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Map<String, dynamic> aFix() => {
      'latitude': 30.0626, 'longitude': 31.2497, 'accuracyM': 18, 'capturedAt': DateTime.now().subtract(const Duration(minutes: 12)).toIso8601String(),
      'batteryPercent': 4, 'reason': 'LOW_BATTERY', 'zoneName': 'School',
    };

void main() {
  testWidgets('Find: sharing off disables Locate, explains why, and shows no location', (t) async {
    await boot(t, FakeFind(canLocate: false, fix: aFix()));
    expect(find.textContaining('Location sharing is off'), findsOneWidget);
    expect(find.textContaining('30.06'), findsNothing);
    final btn = t.widget<FilledButton>(find.ancestor(of: find.text('Locate now'), matching: find.byWidgetPredicate((w) => w is FilledButton)));
    expect(btn.onPressed, isNull);
  });

  testWidgets('Find: shows the last fix with zone, accuracy, battery and why it was sent', (t) async {
    await boot(t, FakeFind(fix: aFix()));
    expect(find.text('At School'), findsOneWidget);
    expect(find.textContaining('30.06260, 31.24970'), findsOneWidget);
    expect(find.textContaining('±18 m'), findsOneWidget);
    expect(find.textContaining('battery 4%'), findsWidgets);
    expect(find.textContaining('just before the battery ran low'), findsOneWidget);
    expect(find.text('Open in Maps'), findsOneWidget);
    expect(find.textContaining('not necessarily where it is now'), findsOneWidget);
  });

  testWidgets('Find: a fix sent as the phone was switched off says so', (t) async {
    await boot(t, FakeFind(fix: {...aFix(), 'reason': 'SHUTDOWN'}));
    expect(find.textContaining('as the phone was switched off'), findsOneWidget);
  });

  testWidgets('Find: no fix yet says so instead of inventing one', (t) async {
    await boot(t, FakeFind());
    expect(find.textContaining('No location has been reported'), findsOneWidget);
    expect(find.text('Open in Maps'), findsNothing);
  });

  testWidgets('Find: Locate now and Ring call the API and show Queued', (t) async {
    final fb = FakeFind(fix: aFix());
    await boot(t, fb);
    await t.tap(find.text('Locate now'));
    await settle(t);
    expect(fb.calls, contains('POST /devices/d1/find/locate'));
    expect(find.text('Queued'), findsOneWidget);
    await t.tap(find.text('Ring for 30 s'));
    await settle(t);
    expect(fb.calls, contains('POST /devices/d1/find/ring'));
    expect(fb.bodies.last['seconds'], 30);
  });

  testWidgets('Find: an unanswered request is shown as no answer, never as done', (t) async {
    await boot(t, FakeFind(fix: aFix(), locate: {'id': 'c1', 'status': 'EXPIRED'}));
    expect(find.text('No answer from the phone'), findsOneWidget);
    expect(find.text('Phone answered'), findsNothing);
  });

  testWidgets('Find: lost mode dialog sends the message and contact, validates the number', (t) async {
    final fb = FakeFind(fix: aFix());
    await boot(t, fb);
    await t.tap(find.text('Turn on lost mode').last);
    await settle(t);
    await t.enterText(find.byType(TextFormField).first, 'Please call my mum');
    await t.enterText(find.byType(TextFormField).last, '12345');
    await t.tap(find.text('Turn on'));
    await settle(t);
    expect(find.textContaining('Use the form +201001234567'), findsOneWidget);
    expect(fb.calls, isEmpty);
    await t.enterText(find.byType(TextFormField).last, '+201001234567');
    await t.tap(find.text('Turn on'));
    await settle(t);
    expect(fb.calls, contains('PUT /devices/d1/lost-mode'));
    expect(fb.bodies.last, {'enabled': true, 'message': 'Please call my mum', 'contactPhone': '+201001234567'});
    expect(find.text('On'), findsOneWidget);
    expect(find.textContaining('Ends automatically'), findsOneWidget);
  });

  testWidgets('Find: lost mode can be turned off', (t) async {
    final fb = FakeFind(lost: {'since': DateTime.now().toIso8601String(), 'until': DateTime.now().add(const Duration(hours: 20)).toIso8601String(), 'message': 'Call mum', 'contactPhone': '+201001234567'});
    await boot(t, fb);
    expect(find.textContaining('Call mum'), findsOneWidget);
    await t.tap(find.text('Turn off'));
    await settle(t);
    expect(fb.bodies.last, {'enabled': false});
    expect(find.text('Off'), findsOneWidget);
  });

  testWidgets('Find: erase needs the checkbox, then shows pending with Cancel', (t) async {
    final fb = FakeFind(fix: aFix());
    await boot(t, fb);
    await t.tap(find.text('Erase FamilyGuard data…'));
    await settle(t);
    expect(find.textContaining('photos, messages and accounts are not touched'), findsOneWidget);
    final erase = find.widgetWithText(FilledButton, 'Erase');
    expect(t.widget<FilledButton>(erase).onPressed, isNull);
    await t.tap(find.text('I understand'));
    await settle(t);
    await t.tap(erase);
    await settle(t);
    expect(fb.calls, contains('POST /devices/d1/erase'));
    expect(fb.bodies.last, {'confirm': true});
    expect(find.text('Cancel the erase'), findsOneWidget);
    await t.tap(find.text('Cancel the erase'));
    await settle(t);
    expect(fb.calls, contains('DELETE /devices/d1/erase'));
    expect(find.text('Erase FamilyGuard data…'), findsOneWidget);
  });
}
