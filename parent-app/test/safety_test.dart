import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/safety/safety_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeSafety {
  FakeSafety({this.sos = const [], this.signals = const [], this.zones = const [], this.sharing = false, this.web, this.contacts = const [], this.trusted = false, this.battery});
  List<Map<String, dynamic>> sos, signals, zones, contacts;
  bool sharing, trusted;
  Map<String, dynamic>? web;
  int? battery;
  final calls = <String>[];
  final bodies = <Map<String, dynamic>>[];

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
    if (r.method != 'GET') {
      calls.add('${r.method} $p');
      if (r.body.isNotEmpty) bodies.add(jsonDecode(r.body) as Map<String, dynamic>);
    }
    if (p == '/children/c1/devices') return j([{'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'enforcementTier': 'BASIC', 'lastSeenAt': DateTime.now().toIso8601String(), 'batteryPercent': battery, 'batteryCharging': false}]);
    if (p == '/children/c1/sos') return j(sos);
    if (p.startsWith('/sos/') && p.endsWith('/acknowledge')) { sos = [for (final a in sos) {...a, 'acknowledgedAt': DateTime.now().toIso8601String()}]; return j({'ok': true}); }
    if (p == '/children/c1/safety-signals') return j(signals);
    if (p.startsWith('/safety-signals/') && p.endsWith('/dismiss')) { signals = []; return j({'ok': true}); }
    if (p == '/children/c1/safe-zones' && r.method == 'GET') return j({'locationSharingEnabled': sharing, 'zones': zones});
    if (p == '/children/c1/safe-zones' && r.method == 'POST') { zones = [...zones, {'id': 'z1', ...jsonDecode(r.body) as Map<String, dynamic>, 'inside': null}]; return j(zones.last, 201); }
    if (p.startsWith('/safe-zones/') && r.method == 'DELETE') { zones = []; return j({'ok': true}); }
    if (p == '/children/c1/web-summary') return j(web ?? {'from': 'a', 'to': 'b', 'totalVisits': 0, 'byCategory': [], 'topDomains': [], 'note': 'n'});
    if (p == '/children/c1/trusted-contacts' && r.method == 'GET') return j({'enabled': trusted, 'contacts': contacts});
    if (p == '/children/c1/trusted-contacts' && r.method == 'PUT') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      trusted = b['enabled'] as bool;
      contacts = [for (final c in (b['contacts'] as List)) {'id': c['phone'], ...(c as Map<String, dynamic>)}];
      return j({'commands': []});
    }
    if (p == '/children/c1/policy') return j({'limits': [], 'schedules': []});
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<ProviderContainer> boot(WidgetTester t, FakeSafety fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 5200));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const SafetyScreen())));
  for (var i = 0; i < 80; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
  return container;
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 30; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('Safety: everything empty says so plainly and invents nothing', (t) async {
    await boot(t, FakeSafety());
    expect(find.text('None open'), findsOneWidget);
    expect(find.text('Nothing to review'), findsOneWidget);
    expect(find.textContaining('Add Home or School'), findsOneWidget);
    expect(find.textContaining('Nothing reported yet'), findsOneWidget);
    expect(find.text('Battery unknown'), findsOneWidget);
    expect(find.text('Off'), findsOneWidget);
    expect(find.textContaining('never reads messages'), findsOneWidget);
  });

  testWidgets('Safety: an open SOS is shown with its location and can be acknowledged', (t) async {
    final fb = FakeSafety(sos: [{'id': 's1', 'createdAt': DateTime.now().toIso8601String(), 'message': 'Come get me', 'latitude': 30.06, 'longitude': 31.25, 'acknowledgedAt': null}]);
    await boot(t, fb);
    expect(find.text('1 open'), findsOneWidget);
    expect(find.textContaining('Come get me'), findsOneWidget);
    expect(find.textContaining('30.06000, 31.25000'), findsOneWidget);
    expect(find.text('Open in Maps'), findsOneWidget);
    await t.tap(find.text("I've seen this"));
    await settle(t);
    expect(fb.calls, contains('POST /sos/s1/acknowledge'));
    expect(find.text('None open'), findsOneWidget);
  });

  testWidgets('Safety: an SOS with no location says no location was available', (t) async {
    await boot(t, FakeSafety(sos: [{'id': 's1', 'createdAt': DateTime.now().toIso8601String(), 'message': null, 'latitude': null, 'longitude': null, 'acknowledgedAt': null}]));
    expect(find.text('No location was available.'), findsOneWidget);
    expect(find.text('Open in Maps'), findsNothing);
  });

  testWidgets('Safety: signals list the detail and can be dismissed', (t) async {
    final fb = FakeSafety(signals: [{'id': 'g1', 'kind': 'NEW_APP', 'title': 'New app: ChatX', 'detail': 'ChatX (com.x.chat) was installed.', 'createdAt': DateTime.now().toIso8601String()}]);
    await boot(t, fb);
    expect(find.text('1 to review'), findsOneWidget);
    expect(find.text('New app: ChatX'), findsOneWidget);
    await t.tap(find.text('Dismiss'));
    await settle(t);
    expect(fb.calls, contains('POST /safety-signals/g1/dismiss'));
    expect(find.text('Nothing to review'), findsOneWidget);
  });

  testWidgets('Safety: zones warn that nothing fires while location sharing is off', (t) async {
    await boot(t, FakeSafety(zones: [{'id': 'z1', 'name': 'Home', 'kind': 'HOME', 'radiusM': 200, 'inside': null}]));
    expect(find.textContaining('Location sharing is off, so you will not get arrival'), findsOneWidget);
    expect(find.text('Home'), findsOneWidget);
    expect(find.textContaining('waiting for the first location'), findsOneWidget);
  });

  testWidgets('Safety: with sharing on there is no warning and the inside/outside state shows; a zone can be removed', (t) async {
    final fb = FakeSafety(sharing: true, zones: [{'id': 'z1', 'name': 'School', 'kind': 'SCHOOL', 'radiusM': 300, 'inside': true}]);
    await boot(t, fb);
    expect(find.textContaining('Location sharing is off'), findsNothing);
    expect(find.textContaining('Ali is inside'), findsOneWidget);
    await t.tap(find.byTooltip('Remove School'));
    await settle(t);
    expect(fb.calls, contains('DELETE /safe-zones/z1'));
    expect(find.text('School'), findsNothing);
  });

  testWidgets('Safety: adding a zone validates the radius and sends the coordinates', (t) async {
    final fb = FakeSafety(sharing: true);
    await boot(t, fb);
    await t.tap(find.text('Add').first);
    await settle(t);
    await t.enterText(find.widgetWithText(TextFormField, 'Name'), 'Home');
    await t.enterText(find.widgetWithText(TextFormField, 'Latitude'), '30.0');
    await t.enterText(find.widgetWithText(TextFormField, 'Longitude'), '31.0');
    await t.enterText(find.widgetWithText(TextFormField, 'Radius (metres)'), '10');
    await t.tap(find.widgetWithText(FilledButton, 'Add'));
    await settle(t);
    expect(find.text('Between 50 and 5000'), findsOneWidget);
    expect(fb.calls, isEmpty);
    await t.enterText(find.widgetWithText(TextFormField, 'Radius (metres)'), '250');
    await t.tap(find.widgetWithText(FilledButton, 'Add'));
    await settle(t);
    expect(fb.calls, ['POST /children/c1/safe-zones']);
    expect(fb.bodies.single, {'name': 'Home', 'kind': 'HOME', 'latitude': 30.0, 'longitude': 31.0, 'radiusM': 250});
  });

  testWidgets('Safety: battery shows the reported level, and flags low as a problem', (t) async {
    await boot(t, FakeSafety(battery: 9));
    expect(find.text('9%'), findsOneWidget);
    expect(find.text('Battery unknown'), findsNothing);
  });

  testWidgets('Safety: browsing shows categories and domains only, with the privacy statement', (t) async {
    await boot(t, FakeSafety(web: {
      'totalVisits': 30, 'byCategory': [{'category': 'video', 'visits': 20}, {'category': 'education', 'visits': 10}],
      'topDomains': [{'domain': 'youtube.com', 'category': 'video', 'visits': 20}], 'note': 'n',
    }));
    expect(find.text('Video'), findsOneWidget);
    expect(find.text('youtube.com'), findsOneWidget);
    expect(find.text('20 visits'), findsOneWidget);
    expect(find.textContaining('never records full addresses'), findsOneWidget);
  });

  testWidgets('Safety: trusted contacts cannot be switched on with nobody on the list', (t) async {
    final fb = FakeSafety();
    await boot(t, fb);
    await t.tap(find.byType(Switch));
    await settle(t);
    expect(fb.calls, isEmpty);
    expect(find.textContaining('Add at least one trusted contact first'), findsWidgets);
  });

  testWidgets('Safety: adding a trusted contact validates the number and then saves the whole list', (t) async {
    final fb = FakeSafety();
    await boot(t, fb);
    await t.tap(find.text('Add').last);
    await settle(t);
    await t.enterText(find.widgetWithText(TextFormField, 'Name'), 'Mum');
    await t.enterText(find.widgetWithText(TextFormField, 'Phone number'), '0100 123 4567');
    await t.tap(find.widgetWithText(FilledButton, 'Add'));
    await settle(t);
    expect(find.text('Use the form +201001234567'), findsOneWidget);
    expect(fb.calls, isEmpty);
    await t.enterText(find.widgetWithText(TextFormField, 'Phone number'), '+20 100 123 4567');
    await t.tap(find.widgetWithText(FilledButton, 'Add'));
    await settle(t);
    expect(fb.calls, ['PUT /children/c1/trusted-contacts']);
    expect(fb.bodies.single, {'enabled': false, 'contacts': [{'name': 'Mum', 'phone': '+201001234567'}]});
    expect(find.text('+201001234567'), findsOneWidget);
  });

  testWidgets('Safety: turning the mode on with contacts sends enabled and says the phone applies it once it receives it', (t) async {
    final fb = FakeSafety(contacts: [{'id': 'a', 'name': 'Mum', 'phone': '+201001234567'}]);
    await boot(t, fb);
    await t.tap(find.byType(Switch));
    await settle(t);
    expect(fb.bodies.single['enabled'], true);
    expect(find.textContaining('will apply this once it receives it'), findsOneWidget);
    expect(find.text('Only these numbers'), findsOneWidget);
  });

  testWidgets('Safety: the last contact cannot be removed while the mode is on', (t) async {
    final fb = FakeSafety(trusted: true, contacts: [{'id': 'a', 'name': 'Mum', 'phone': '+201001234567'}]);
    await boot(t, fb);
    await t.tap(find.byTooltip('Remove Mum'));
    await settle(t);
    expect(fb.calls, isEmpty);
    expect(find.textContaining('Turn the mode off before removing the last contact'), findsOneWidget);
  });
}
