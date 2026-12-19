import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/devices/devices_screen.dart';
import 'package:familyguard_parent/features/devices/removal_pin_card.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class Fake {
  Fake({this.isSet = false, this.withDevice = true});
  bool isSet;
  final bool withDevice;
  final puts = <Map<String, dynamic>>[];
  var deletes = 0;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  List<Map<String, dynamic>> get devices => withDevice
      ? [{'id': 'd0', 'name': 'Phone', 'status': 'ACTIVE', 'enforcementTier': 'STRONG', 'removalProtection': 'LOCKED', 'lastSeenAt': DateTime.now().toIso8601String()}]
      : [];

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') return j([{'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [{'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': devices}]}]);
    if (p == '/children/c1/devices') return j(devices);
    if (p == '/children/c1/removal-pin') {
      if (r.method == 'PUT') { puts.add(jsonDecode(r.body) as Map<String, dynamic>); isSet = true; return j({'set': true, 'commands': []}); }
      if (r.method == 'DELETE') { deletes++; isSet = false; return j({'set': false, 'commands': []}); }
      return j({'set': isSet, 'setAt': isSet ? DateTime.now().toIso8601String() : null});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, Fake f) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(f.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 1800));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const DevicesScreen())));
  for (var i = 0; i < 80; i++) { await t.pump(const Duration(milliseconds: 50)); }
}

Future<void> settle(WidgetTester t) async { for (var i = 0; i < 30; i++) { await t.pump(const Duration(milliseconds: 50)); } }

void main() {
  group('validateRemovalPin', () {
    test('accepts 6 to 8 matching digits that are not a simple pattern', () {
      expect(validateRemovalPin('482915', '482915'), isNull);
      expect(validateRemovalPin('90317264', '90317264'), isNull);
    });
    test('says what is wrong in plain words', () {
      expect(validateRemovalPin('1234', '1234'), 'Use 6 to 8 digits.');
      expect(validateRemovalPin('123456789', '123456789'), 'Use 6 to 8 digits.');
      expect(validateRemovalPin('12ab56', '12ab56'), 'Use 6 to 8 digits.');
      expect(validateRemovalPin('123456', '123456'), contains('simple pattern'));
      expect(validateRemovalPin('000000', '000000'), contains('simple pattern'));
      expect(validateRemovalPin('482915', '482916'), 'The two passwords do not match.');
    });
  });

  testWidgets('Devices: with no password it offers to set one and explains the limit honestly', (t) async {
    await boot(t, Fake());
    expect(find.text('Removal password'), findsOneWidget);
    expect(find.text('Off'), findsOneWidget);
    expect(find.text('Set a password'), findsOneWidget);
    expect(find.textContaining('On a phone set up in managed mode this is a real lock'), findsOneWidget);
    expect(find.textContaining('without this password'), findsOneWidget);
  });

  testWidgets('Devices: no active phone means no password card', (t) async {
    await boot(t, Fake(withDevice: false));
    expect(find.text('Removal password'), findsNothing);
  });

  testWidgets('setting a password checks it first, then sends only the digits to the server', (t) async {
    final f = Fake();
    await boot(t, f);
    await t.tap(find.text('Set a password'));
    await settle(t);
    final fields = find.byType(TextField);
    expect(fields, findsNWidgets(2));

    await t.enterText(fields.at(0), '482915');
    await t.enterText(fields.at(1), '482916');
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.text('The two passwords do not match.'), findsOneWidget);
    expect(f.puts, isEmpty);

    await t.enterText(fields.at(0), '123456');
    await t.enterText(fields.at(1), '123456');
    await t.tap(find.text('Save'));
    await settle(t);
    expect(find.textContaining('simple pattern'), findsOneWidget);
    expect(f.puts, isEmpty);

    await t.enterText(fields.at(0), '482915');
    await t.enterText(fields.at(1), '482915');
    await t.tap(find.text('Save'));
    await settle(t);
    expect(f.puts, [{'pin': '482915'}]);
    expect(find.text('On'), findsOneWidget);
    expect(find.text('Change password'), findsOneWidget);
    expect(find.textContaining('Five wrong tries lock removal for 15 minutes'), findsOneWidget);
    expect(find.textContaining('482915'), findsNothing); // the password is never shown again
  });

  testWidgets('the password field hides what is typed and accepts digits only', (t) async {
    await boot(t, Fake());
    await t.tap(find.text('Set a password'));
    await settle(t);
    final first = t.widget<TextField>(find.byType(TextField).at(0));
    expect(first.obscureText, isTrue);
    await t.enterText(find.byType(TextField).at(0), '12ab34cd5678999');
    expect((t.widget<TextField>(find.byType(TextField).at(0))).controller!.text, '12345678');
  });

  testWidgets('turning it off asks first; keeping it sends nothing', (t) async {
    final f = Fake(isSet: true);
    await boot(t, f);
    expect(find.text('On'), findsOneWidget);
    await t.tap(find.text('Turn off'));
    await settle(t);
    await t.tap(find.text('Keep it'));
    await settle(t);
    expect(f.deletes, 0);
    expect(find.text('On'), findsOneWidget);

    await t.tap(find.text('Turn off'));
    await settle(t);
    await t.tap(find.widgetWithText(FilledButton, 'Turn off'));
    await settle(t);
    expect(f.deletes, 1);
    expect(find.text('Off'), findsOneWidget);
  });
}
