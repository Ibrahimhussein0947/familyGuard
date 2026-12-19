import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/location/location_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeLocation {
  FakeLocation({this.sharing = false, this.device});
  bool sharing;
  Map<String, dynamic>? device; // null = no device, else {locationPermission, latitude, longitude, accuracyM, capturedAt}
  final puts = <Map<String, dynamic>>[];
  final checkinPuts = <Map<String, dynamic>>[];
  int? minutes;
  int from = 420, to = 1260;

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
    if (p == '/children/c1/policy') return j({'serverTime': 'now', 'locationSharingEnabled': sharing, 'limits': [], 'schedules': []});
    if (p == '/children/c1/location-sharing' && r.method == 'PUT') {
      puts.add(jsonDecode(r.body) as Map<String, dynamic>);
      sharing = (jsonDecode(r.body) as Map)['enabled'] as bool;
      return j({'commands': []});
    }
    if (p == '/children/c1/location/checkins') {
      if (r.method == 'PUT') {
        final b = jsonDecode(r.body) as Map<String, dynamic>;
        checkinPuts.add(b);
        minutes = b['minutes'] as int?;
        if (b['fromMinute'] != null) from = b['fromMinute'] as int;
        if (b['toMinute'] != null) to = b['toMinute'] as int;
      }
      return j({'sharingEnabled': sharing, 'minutes': minutes, 'fromMinute': from, 'toMinute': to});
    }
    if (p == '/children/c1/location/latest') {
      return j({'sharingEnabled': sharing, 'devices': device == null ? [] : [{'deviceId': 'd1', 'deviceName': "Ali's phone", ...device!}]});
    }
    if (p == '/children/c1/location/history') {
      final fix = device;
      return j(fix == null || fix['latitude'] == null ? [] : [{'deviceId': 'd1', 'latitude': fix['latitude'], 'longitude': fix['longitude'], 'accuracyM': fix['accuracyM'], 'capturedAt': fix['capturedAt']}]);
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, FakeLocation fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 3200));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const LocationScreen())));
  for (var i = 0; i < 80; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('Location: off by default, and says so plainly with no device state shown', (t) async {
    await boot(t, FakeLocation());
    expect(find.text('Off'), findsOneWidget);
    expect(find.textContaining('Turn sharing on above'), findsOneWidget);
    expect(find.text('Open in Maps'), findsNothing);
  });

  testWidgets('Location: turning the switch on calls the API and explains nothing is shared until the child agrees', (t) async {
    final fb = FakeLocation();
    await boot(t, fb);
    await t.tap(find.byType(Switch));
    await t.pump(const Duration(milliseconds: 300));
    await t.pump(const Duration(milliseconds: 300));
    expect(fb.puts, [{'enabled': true}]);
    expect(find.textContaining('starts once they agree'), findsOneWidget);
  });

  testWidgets('Location: sharing on but no permission yet shows "waiting for permission", not a fake location', (t) async {
    await boot(t, FakeLocation(sharing: true, device: {'locationPermission': false, 'latitude': null, 'longitude': null, 'accuracyM': null, 'capturedAt': null}));
    expect(find.text('Waiting for permission'), findsOneWidget);
    expect(find.textContaining('Waiting for the location permission'), findsOneWidget);
    expect(find.text('Open in Maps'), findsNothing);
  });

  testWidgets('Location: permission granted but no fix yet shows "waiting for first update"', (t) async {
    await boot(t, FakeLocation(sharing: true, device: {'locationPermission': true, 'latitude': null, 'longitude': null, 'accuracyM': null, 'capturedAt': null}));
    expect(find.text('Waiting for first update'), findsOneWidget);
    expect(find.text('Open in Maps'), findsNothing);
  });

  testWidgets('Location: a real fix shows coordinates, accuracy, an Open in Maps button, and appears in recent history', (t) async {
    final now = DateTime.now().toIso8601String();
    await boot(t, FakeLocation(sharing: true, device: {'locationPermission': true, 'latitude': 30.06, 'longitude': 31.25, 'accuracyM': 12, 'capturedAt': now}));
    expect(find.textContaining('30.06000'), findsWidgets);
    expect(find.textContaining('±12 m'), findsOneWidget);
    expect(find.text('Open in Maps'), findsWidgets);
    expect(find.text('Last 24 hours'), findsOneWidget);
    expect(find.text('No locations recorded yet.'), findsNothing);
  });

  testWidgets('Check-ins: hidden while sharing is off', (t) async {
    await boot(t, FakeLocation());
    expect(find.text('Location check-ins'), findsNothing);
  });

  testWidgets('Check-ins: offered once sharing is on, and off by default', (t) async {
    await boot(t, FakeLocation(sharing: true));
    expect(find.text('Location check-ins'), findsOneWidget);
    expect(find.textContaining('never shows coordinates'), findsOneWidget);
    expect(find.text('Only after'), findsNothing); // the hours only matter once a frequency is chosen
  });

  testWidgets('Check-ins: choosing a frequency saves it and then shows the hours; Off clears it', (t) async {
    final fb = FakeLocation(sharing: true);
    await boot(t, fb);
    await t.ensureVisible(find.text('Every 2 hours'));
    await t.tap(find.text('Every 2 hours'));
    for (var i = 0; i < 10; i++) { await t.pump(const Duration(milliseconds: 100)); }
    expect(fb.checkinPuts.last, {'minutes': 120});
    expect(find.text('Only after'), findsOneWidget);
    expect(find.text('7:00 AM'), findsOneWidget);
    expect(find.text('9:00 PM'), findsOneWidget);

    await t.ensureVisible(find.text('Off'));
    await t.tap(find.text('Off'));
    for (var i = 0; i < 10; i++) { await t.pump(const Duration(milliseconds: 100)); }
    expect(fb.checkinPuts.last, {'minutes': null});
    expect(find.text('Only after'), findsNothing);
  });
}
