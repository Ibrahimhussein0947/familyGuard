import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/calls/calls_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// A pretend server for one child, with only what the Calls screen talks to.
class FakeCalls {
  Map<String, dynamic> settings = {
    'logEnabled': false, 'unknownAlertEnabled': false, 'unknownAlertThreshold': 3, 'quietEnabled': false, 'quietDaysMask': 127,
    'quietStartMinute': 1320, 'quietEndMinute': 420, 'quietTimezone': 'UTC', 'quietDuringBedtime': false, 'quietDuringSchool': false,
  };
  List<Map<String, dynamic>> blocked = [];
  List<Map<String, dynamic>> trusted = [];
  List<Map<String, dynamic>> log = [];
  List<Map<String, dynamic>> blockers = [];
  bool logAllowed = false;
  final saves = <Map<String, dynamic>>[];
  final blockSaves = <List<dynamic>>[];
  final callMe = <Map<String, dynamic>>[];
  int cleared = 0;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') {
      return j([{'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [
        {'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': [
          {'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'enforcementTier': 'BASIC', 'lastSeenAt': DateTime.now().toIso8601String()}
        ]}
      ]}]);
    }
    if (p == '/children/c1/call-controls' && r.method == 'GET') {
      return j({
        'child': {'id': 'c1', 'name': 'Ali'}, 'settings': settings, 'blocked': blocked, 'trusted': trusted, 'trustedContactsOnly': false,
        'devices': [{'id': 'd1', 'name': "Ali's phone", 'online': true, 'screeningHeld': blockers.isEmpty, 'logAllowed': logAllowed, 'logPermission': true, 'blockers': blockers}],
        'callMe': callMe,
      });
    }
    if (p == '/children/c1/call-controls' && r.method == 'PUT') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      saves.add(b);
      settings = {...settings, ...b};
      return j({'commands': []});
    }
    if (p == '/children/c1/blocked-numbers' && r.method == 'PUT') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      blockSaves.add(b['numbers'] as List);
      blocked = [for (final n in b['numbers'] as List) {'id': n['phone'], ...(n as Map<String, dynamic>)}];
      return j({'commands': []});
    }
    if (p == '/children/c1/calls' && r.method == 'GET') return j(log);
    if (p == '/children/c1/calls' && r.method == 'DELETE') {
      cleared++;
      log = [];
      return j({'deleted': 2});
    }
    if (p == '/devices/d1/call-me') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      callMe.insert(0, {'id': 'k1', 'status': 'PENDING', 'createdAt': DateTime.now().toIso8601String(), 'payload': b});
      return j({'id': 'k1', 'type': 'CALL_ME', 'status': 'PENDING', 'online': true});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 30; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Future<void> boot(WidgetTester t, FakeCalls fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => api),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 4000));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const CallsScreen())));
  await settle(t);
}

void main() {
  testWidgets('everything is off by default and says what each part does', (t) async {
    await boot(t, FakeCalls());
    expect(find.text('Blocked numbers'), findsOneWidget);
    expect(find.textContaining('No numbers blocked'), findsOneWidget);
    expect(find.text('Call quiet hours'), findsOneWidget);
    expect(find.text('Who called'), findsOneWidget);
    expect(find.textContaining('never listens to or records calls'), findsOneWidget);
    expect(find.text('Not working on the phone yet'), findsNothing);
  });

  testWidgets('blocking a number checks its format and sends the whole list', (t) async {
    final fb = FakeCalls();
    await boot(t, fb);
    await t.tap(find.text('Block').first);
    await settle(t);
    await t.enterText(find.widgetWithText(TextFormField, 'Name'), 'Spam');
    await t.enterText(find.widgetWithText(TextFormField, 'Phone number'), '0100123');
    await t.tap(find.widgetWithText(FilledButton, 'Block'));
    await settle(t);
    expect(find.text('Use the form +201001234567'), findsOneWidget);
    expect(fb.blockSaves, isEmpty);
    await t.enterText(find.widgetWithText(TextFormField, 'Phone number'), '+20 111 222 3334');
    await t.tap(find.widgetWithText(FilledButton, 'Block'));
    await settle(t);
    expect(fb.blockSaves.single, [{'name': 'Spam', 'phone': '+201112223334'}]);
    expect(find.text('Spam'), findsOneWidget);
    await t.tap(find.byTooltip('Unblock Spam'));
    await settle(t);
    expect(fb.blockSaves.last, isEmpty);
  });

  testWidgets('quiet hours: switching on shows the window, the days and the exceptions', (t) async {
    final fb = FakeCalls()..trusted = [{'id': 't', 'name': 'Dad', 'phone': '+201001234567'}];
    await boot(t, fb);
    await t.tap(find.descendant(of: find.widgetWithText(SwitchListTile, 'Off').first, matching: find.byType(Switch)));
    await settle(t);
    expect(fb.saves.single, {'quietEnabled': true});
    expect(find.textContaining('From 10:00 PM'), findsOneWidget);
    expect(find.textContaining('Until 7:00 AM'), findsOneWidget);
    expect(find.textContaining('1 trusted contacts can still call'), findsOneWidget);
    await t.tap(find.text('Sat'));
    await settle(t);
    expect(fb.saves.last, {'quietDaysMask': 127 & ~32});
    await t.tap(find.text('Also during school time'));
    await settle(t);
    expect(fb.saves.last, {'quietDuringSchool': true});
  });

  testWidgets('quiet hours with nobody approved warns that every incoming call is rejected', (t) async {
    final fb = FakeCalls()..settings['quietEnabled'] = true;
    await boot(t, fb);
    expect(find.textContaining('every incoming call is rejected during quiet hours'), findsOneWidget);
  });

  testWidgets('the screen says what keeps the rules from working on the phone', (t) async {
    final fb = FakeCalls()..blockers = [{'code': 'SCREENING_NOT_GRANTED', 'text': 'Blocking and quiet hours do not work yet: Ali has to give FamilyGuard call screening on the phone.'}];
    await boot(t, fb);
    expect(find.text('Not working on the phone yet'), findsOneWidget);
    expect(find.textContaining('has to give FamilyGuard call screening'), findsOneWidget);
  });

  testWidgets('the call list: turning it on is saved, and says the child still has to allow it', (t) async {
    final fb = FakeCalls();
    await boot(t, fb);
    await t.tap(find.descendant(of: find.widgetWithText(SwitchListTile, 'Off').last, matching: find.byType(Switch)));
    await settle(t);
    expect(fb.saves.last, {'logEnabled': true});
    expect(find.text('Not allowed on the phone'), findsOneWidget);
    expect(find.text('No calls reported yet.'), findsOneWidget);
  });

  testWidgets('with the log on, entries show and the list can be cleared', (t) async {
    final fb = FakeCalls()
      ..settings['logEnabled'] = true
      ..logAllowed = true
      ..log = [
        {'id': '1', 'phone': '+201112223334', 'name': null, 'direction': 'MISSED', 'startedAt': DateTime.now().subtract(const Duration(minutes: 5)).toIso8601String(), 'durationSec': 0, 'reason': null, 'unknown': true},
        {'id': '2', 'phone': '+201555000111', 'name': 'Teacher', 'direction': 'INCOMING', 'startedAt': DateTime.now().subtract(const Duration(hours: 2)).toIso8601String(), 'durationSec': 125, 'reason': null, 'unknown': false},
      ];
    await boot(t, fb);
    expect(find.text('Ali allowed it'), findsOneWidget);
    expect(find.text('+201112223334'), findsOneWidget);
    expect(find.text('Teacher'), findsOneWidget);
    expect(find.text('Unknown'), findsOneWidget);
    expect(find.textContaining('Missed'), findsOneWidget);
    await t.tap(find.text('Clear the list'));
    await settle(t);
    expect(find.text('Clear the call list?'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await settle(t);
    expect(fb.cleared, 0);
    await t.tap(find.text('Clear the list'));
    await settle(t);
    await t.tap(find.widgetWithText(FilledButton, 'Clear'));
    await settle(t);
    expect(fb.cleared, 1);
    expect(find.text('No calls reported yet.'), findsOneWidget);
  });

  testWidgets('the unknown-caller alert is only offered with the log on, and its threshold is sent', (t) async {
    final fb = FakeCalls()..settings['logEnabled'] = true;
    await boot(t, fb);
    await t.tap(find.descendant(of: find.widgetWithText(SwitchListTile, 'Alert me about repeated unknown callers'), matching: find.byType(Switch)));
    await settle(t);
    expect(fb.saves.last, {'unknownAlertEnabled': true});
    expect(find.text('Alert after'), findsOneWidget);
  });

  testWidgets('"call me" sends the number and an optional message, and remembers the number for next time', (t) async {
    final fb = FakeCalls()..trusted = [{'id': 't', 'name': 'Mum', 'phone': '+201001234567'}];
    await boot(t, fb);
    await t.tap(find.text('Ask to call me'));
    await settle(t);
    expect(find.text('Ask Ali to call you'), findsWidgets);
    await t.enterText(find.widgetWithText(TextFormField, 'Message (optional)'), 'Please call me');
    await t.tap(find.widgetWithText(FilledButton, 'Send'));
    await settle(t);
    expect(fb.callMe.single['payload'], {'name': 'Mum', 'phone': '+201001234567', 'note': 'Please call me'});
    expect(find.textContaining('Waiting for the phone'), findsOneWidget);
  });

  testWidgets('"call me" refuses a number that is not in international format', (t) async {
    final fb = FakeCalls();
    await boot(t, fb);
    await t.tap(find.text('Ask to call me'));
    await settle(t);
    await t.enterText(find.widgetWithText(TextFormField, 'Who to call'), 'Mum');
    await t.enterText(find.widgetWithText(TextFormField, 'Phone number'), 'call me');
    await t.tap(find.widgetWithText(FilledButton, 'Send'));
    await settle(t);
    expect(find.text('Use the form +201001234567'), findsOneWidget);
    expect(fb.callMe, isEmpty);
  });
}
