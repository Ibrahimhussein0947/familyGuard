import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/alerts/alerts_screen.dart';
import 'package:familyguard_parent/features/devices/devices_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeFamily {
  FakeFamily(this.protections);
  final List<String> protections; // one device per entry
  final deleted = <String>[];
  List<Map<String, dynamic>> notifications = [];

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  List<Map<String, dynamic>> get devices => [
        for (var i = 0; i < protections.length; i++)
          {'id': 'd$i', 'name': 'Phone $i', 'status': 'ACTIVE', 'enforcementTier': protections[i] == 'LOCKED' ? 'STRONG' : 'BASIC', 'removalProtection': protections[i], 'lastSeenAt': DateTime.now().toIso8601String()}
      ];

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') return j([{'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [{'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': devices}]}]);
    if (p == '/children/c1/devices') return j(devices);
    if (p.startsWith('/devices/') && r.method == 'DELETE') { deleted.add(p.split('/').last); return j({'ok': true}); }
    if (p == '/notifications') return j(notifications);
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, FakeFamily fb, Widget home) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 1800));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: home)));
  for (var i = 0; i < 80; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('Devices: each protection level is shown honestly, with advice when it is not locked', (t) async {
    await boot(t, FakeFamily(['LOCKED', 'ADMIN', 'NONE']), const DevicesScreen());
    expect(find.text('Removal blocked by the phone'), findsOneWidget);
    expect(find.text('Removal needs admin switched off first'), findsOneWidget);
    expect(find.text('Can be uninstalled freely'), findsOneWidget);
    expect(find.textContaining('You are alerted the moment that happens'), findsOneWidget); // ADMIN advice
    expect(find.textContaining('Ask Ali to turn on Removal protection'), findsOneWidget);    // NONE advice
    expect(find.text('Allow removal'), findsNWidgets(3));
  });

  testWidgets('Devices: keeping protection on sends nothing; allowing removal asks first and then releases the device', (t) async {
    final fb = FakeFamily(['LOCKED']);
    await boot(t, fb, const DevicesScreen());

    await t.tap(find.text('Allow removal'));
    await t.pump(const Duration(milliseconds: 300));
    expect(find.textContaining('Allow removing FamilyGuard from Phone 0?'), findsOneWidget);
    expect(find.textContaining('your child can then uninstall the app'), findsOneWidget);
    await t.tap(find.text('Keep protection on'));
    await t.pump(const Duration(milliseconds: 300));
    expect(fb.deleted, isEmpty);

    await t.tap(find.text('Allow removal'));
    await t.pump(const Duration(milliseconds: 300));
    await t.tap(find.widgetWithText(FilledButton, 'Allow removal'));
    await t.pump(const Duration(milliseconds: 300));
    expect(fb.deleted, ['d0']);
  });

  testWidgets('Alerts: a removal request and a protection-lost alert are labelled clearly', (t) async {
    final fb = FakeFamily(['NONE']);
    fb.notifications = [
      {'id': 'n1', 'type': 'SYSTEM', 'title': 'Ali asked to remove FamilyGuard', 'body': 'Ali asked to remove FamilyGuard from Phone 0.', 'createdAt': DateTime.now().toIso8601String(), 'readAt': null, 'data': {'kind': 'REMOVAL_REQUEST', 'childId': 'c1', 'deviceId': 'd0'}},
      {'id': 'n2', 'type': 'RESTRICTION_FAILED', 'title': 'Removal protection turned off', 'body': 'Phone 0 can now be uninstalled.', 'createdAt': DateTime.now().toIso8601String(), 'readAt': null, 'data': {'kind': 'PROTECTION_LOST', 'childId': 'c1'}},
      {'id': 'n3', 'type': 'RESTRICTION_FAILED', 'title': 'Permission turned off', 'body': 'x', 'createdAt': DateTime.now().toIso8601String(), 'readAt': null, 'data': {'deviceId': 'd0'}},
    ];
    await boot(t, fb, const AlertsScreen());
    expect(find.text('Removal request'), findsOneWidget);
    expect(find.text('Protection off'), findsOneWidget);
    expect(find.text('Failed'), findsOneWidget); // an ordinary failure keeps its normal label
    expect(find.textContaining('asked to remove FamilyGuard'), findsWidgets);
  });
}
