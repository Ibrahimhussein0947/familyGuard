import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/websites/websites_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeWeb {
  FakeWeb([List<Map<String, String>>? rules, this.devices = 1]) : rules = rules ?? [];
  List<Map<String, String>> rules;
  int devices;
  final bodies = <Map<String, dynamic>>[];
  final protBodies = <Map<String, dynamic>>[];
  Map<String, dynamic> prot = {'adult': false, 'gambling': false, 'harmful': false, 'dangerous': false, 'safeSearch': false, 'aiCheck': false, 'aiAvailable': true, 'blockedAlertsLast7Days': 0};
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
    if (p == '/children/c1/policy') return j({'limits': [], 'schedules': [], 'websiteRules': rules});
    if (p == '/children/c1/websites' && r.method == 'PUT') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      bodies.add(b);
      rules = [for (final x in (b['rules'] as List)) {'mode': x['mode'] as String, 'domain': x['domain'] as String}];
      return j({'commands': List.generate(devices, (i) => {'id': 'k$i', 'type': 'UPDATE_WEBSITE_RULE', 'status': 'PENDING', 'createdAt': DateTime.now().toIso8601String(), 'expiresAt': DateTime.now().add(const Duration(days: 1)).toIso8601String()})});
    }
    if (p == '/children/c1/web-protection') {
      if (r.method == 'GET') return j(prot);
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      protBodies.add(b);
      prot = {...prot, 'adult': b['blockAdult'], 'gambling': b['blockGambling'], 'harmful': b['blockHarmful'], 'dangerous': b['blockDangerous'], 'safeSearch': b['safeSearch'], 'aiCheck': b['aiCheck']};
      return j({'commands': List.generate(devices, (i) => {'id': 'p$i', 'type': 'UPDATE_WEBSITE_RULE', 'status': 'PENDING', 'createdAt': DateTime.now().toIso8601String(), 'expiresAt': DateTime.now().add(const Duration(days: 1)).toIso8601String()})});
    }
    if (p.startsWith('/children/c1/commands')) return j([]);
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, FakeWeb fb) async {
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
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const WebsitesScreen())));
  await settle(t);
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 40; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  test('normalizeDomain reduces what a guardian types to a bare domain', () {
    expect(normalizeDomain('https://www.TikTok.com/@someone?x=1'), 'tiktok.com');
    expect(normalizeDomain('  m.example.com:8080/path '), 'm.example.com');
    expect(normalizeDomain('example.co.uk.'), 'example.co.uk');
    expect(normalizeDomain('http://user:pw@example.com/'), 'example.com');
    expect(normalizeDomain('youtube'), isNull);
    expect(normalizeDomain(''), isNull);
    expect(normalizeDomain('exa mple.com'), isNull);
    expect(normalizeDomain('192.168.0.1'), isNull);
    expect(normalizeDomain('bad_name.com'), isNull);
  });

  testWidgets('Websites: nothing set says the child can open any website', (t) async {
    await boot(t, FakeWeb());
    expect(find.text('Nothing blocked'), findsOneWidget);
    expect(find.textContaining('can open any website'), findsOneWidget);
    expect(find.text('No blocked websites.'), findsOneWidget);
    expect(find.textContaining('Allowing a site turns on'), findsOneWidget);
    expect(find.textContaining('cannot block a single page'), findsOneWidget);
  });

  testWidgets('Websites: blocking a site cleans the input, saves the full list and says it was sent', (t) async {
    final fb = FakeWeb([{'mode': 'BLOCK', 'domain': 'tiktok.com'}]);
    await boot(t, fb);
    expect(find.text('tiktok.com'), findsOneWidget);
    expect(find.text('Some blocked'), findsOneWidget);
    await t.tap(find.text('Block a site'));
    await settle(t);
    await t.enterText(find.byType(TextFormField), 'https://www.Roblox.com/games');
    await t.tap(find.widgetWithText(FilledButton, 'Block'));
    await settle(t);
    expect(fb.bodies.single['rules'], [
      {'mode': 'BLOCK', 'domain': 'tiktok.com'},
      {'mode': 'BLOCK', 'domain': 'roblox.com'},
    ]);
    expect(find.text('roblox.com'), findsOneWidget);
    expect(find.textContaining('Sent to 1 device'), findsOneWidget);
  });

  testWidgets('Websites: an invalid or duplicate site is refused without calling the server', (t) async {
    final fb = FakeWeb([{'mode': 'BLOCK', 'domain': 'tiktok.com'}]);
    await boot(t, fb);
    await t.tap(find.text('Block a site'));
    await settle(t);
    await t.enterText(find.byType(TextFormField), 'notasite');
    await t.tap(find.widgetWithText(FilledButton, 'Block'));
    await settle(t);
    expect(find.text('Enter a website like example.com'), findsOneWidget);
    await t.enterText(find.byType(TextFormField), 'www.tiktok.com');
    await t.tap(find.widgetWithText(FilledButton, 'Block'));
    await settle(t);
    expect(find.text('Already on the list'), findsOneWidget);
    expect(fb.bodies, isEmpty);
  });

  testWidgets('Websites: the first allowed site warns that everything else gets blocked, and turns on "only these"', (t) async {
    final fb = FakeWeb();
    await boot(t, fb);
    await t.tap(find.text('Allow a site'));
    await settle(t);
    expect(find.textContaining('every website that is not allowed is blocked'), findsOneWidget);
    await t.enterText(find.byType(TextFormField), 'wikipedia.org');
    await t.tap(find.widgetWithText(FilledButton, 'Allow'));
    await settle(t);
    expect(fb.bodies.single['rules'], [{'mode': 'ALLOW', 'domain': 'wikipedia.org'}]);
    expect(find.text('Only allowed sites'), findsOneWidget);
    expect(find.textContaining('can only open the websites in "Allowed"'), findsOneWidget);
  });

  testWidgets('Websites: removing the last allowed site asks first, because it opens the web again', (t) async {
    final fb = FakeWeb([{'mode': 'ALLOW', 'domain': 'wikipedia.org'}]);
    await boot(t, fb);
    await t.tap(find.byTooltip('Remove wikipedia.org'));
    await settle(t);
    expect(find.textContaining('can open any website again'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await settle(t);
    expect(fb.bodies, isEmpty);
    await t.tap(find.byTooltip('Remove wikipedia.org'));
    await settle(t);
    await t.tap(find.widgetWithText(FilledButton, 'Remove'));
    await settle(t);
    expect(fb.bodies.single['rules'], isEmpty);
    expect(find.text('Nothing blocked'), findsOneWidget);
  });

  testWidgets('Websites: with no paired device the saved rule says it applies later', (t) async {
    final fb = FakeWeb([], 0);
    await boot(t, fb);
    await t.tap(find.text('Block a site'));
    await settle(t);
    await t.enterText(find.byType(TextFormField), 'x.com');
    await t.tap(find.widgetWithText(FilledButton, 'Block'));
    await settle(t);
    expect(find.textContaining('apply when a device is paired'), findsOneWidget);
  });

  testWidgets('Internet protection: everything starts off; one switch saves all six values and says it was sent', (t) async {
    final fb = FakeWeb();
    await boot(t, fb);
    expect(find.text('Internet protection'), findsOneWidget);
    expect(find.text('Off'), findsOneWidget);
    await t.tap(find.widgetWithText(SwitchListTile, 'Adult websites'));
    await settle(t);
    expect(fb.protBodies.single, {'blockAdult': true, 'blockGambling': false, 'blockHarmful': false, 'blockDangerous': false, 'safeSearch': false, 'aiCheck': false});
    expect(find.textContaining('Sent to 1 device'), findsOneWidget);
    expect(find.text('1 on'), findsOneWidget);
  });

  testWidgets('Internet protection: the AI check needs a block turned on first, and asks before sending names anywhere', (t) async {
    final fb = FakeWeb();
    await boot(t, fb);
    expect(find.textContaining('turn one on first'), findsOneWidget);
    await t.tap(find.widgetWithText(SwitchListTile, 'AI check for unknown websites'), warnIfMissed: false);
    await settle(t);
    expect(fb.protBodies, isEmpty); // disabled: nothing was sent
    await t.tap(find.widgetWithText(SwitchListTile, 'Gambling websites'));
    await settle(t);
    await t.tap(find.widgetWithText(SwitchListTile, 'AI check for unknown websites'));
    await settle(t);
    expect(find.text('Turn on the AI check?'), findsOneWidget);
    expect(find.textContaining('only its name'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await settle(t);
    expect(fb.protBodies.length, 1); // cancelling sends nothing
    await t.tap(find.widgetWithText(SwitchListTile, 'AI check for unknown websites'));
    await settle(t);
    await t.tap(find.text('Turn on'));
    await settle(t);
    expect(fb.protBodies.last['aiCheck'], true);
    expect(fb.protBodies.last['blockGambling'], true);
  });

  testWidgets('Internet protection: with no AI on the server the switch says so and stays off', (t) async {
    final fb = FakeWeb();
    fb.prot['aiAvailable'] = false;
    await boot(t, fb);
    expect(find.textContaining('needs an AI key'), findsOneWidget);
    await t.tap(find.widgetWithText(SwitchListTile, 'Adult websites'));
    await settle(t);
    await t.tap(find.widgetWithText(SwitchListTile, 'AI check for unknown websites'), warnIfMissed: false);
    await settle(t);
    expect(find.text('Turn on the AI check?'), findsNothing);
  });

  testWidgets('Internet protection: "allow despite protection" saves its own rule and does not turn on "only these websites"', (t) async {
    final fb = FakeWeb();
    await boot(t, fb);
    expect(find.textContaining('does not limit Ali to only these sites'), findsOneWidget);
    await t.tap(find.text('Add a site'));
    await settle(t);
    await t.enterText(find.byType(TextFormField), 'https://www.Good-Site.com/x');
    await t.tap(find.widgetWithText(FilledButton, 'Allow'));
    await settle(t);
    expect(fb.bodies.single['rules'], [{'mode': 'UNBLOCK', 'domain': 'good-site.com'}]);
    expect(find.text('Only allowed sites'), findsNothing);
    expect(find.text('good-site.com'), findsOneWidget);
  });
}
