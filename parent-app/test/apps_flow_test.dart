import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/apps/apps_screen.dart';
import 'package:familyguard_parent/features/auth/auth_screens.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// A tiny fake backend: one child, one device, one app. Block commands advance one state per poll
/// so the test can watch the honest lifecycle on screen.
class FakeBackend {
  String? commandStatus; // null = no command yet
  String? tier;
  final posts = <String>[];
  final headers = <Map<String, String>>[];
  bool blocked = false;
  var polls = 0;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') {
      return j([
        {'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [
          {'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': [
            {'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'enforcementTier': 'STRONG', 'lastSeenAt': DateTime.now().toIso8601String()}
          ]}
        ]}
      ]);
    }
    if (p == '/children/c1/apps') return j([{'packageName': 'com.zhiliaoapp.musically', 'label': 'TikTok', 'category': {'key': 'social'}, 'device': {'id': 'd1', 'name': 'x'}}]);
    if (p == '/children/c1/restrictions') return j({'apps': blocked ? [{'packageName': 'com.zhiliaoapp.musically', 'state': 'BLOCKED'}] : [], 'websites': []});
    if (p == '/children/c1/usage') return j({'days': [], 'apps': [{'packageName': 'com.zhiliaoapp.musically', 'label': 'TikTok', 'totalMs': 48 * 60000, 'launches': 3}]});
    if (p == '/children/c1/commands') {
      if (commandStatus == null) return j([]);
      // advance one step per poll, as the real device would over time
      polls++;
      if (polls > 1) {
        commandStatus = switch (commandStatus) { 'PENDING' => 'SENT', 'SENT' => 'RECEIVED', 'RECEIVED' => 'EXECUTED', _ => commandStatus };
        if (commandStatus == 'EXECUTED') tier = 'STRONG';
      }
      return j([{'id': 'cmd1', 'deviceId': 'd1', 'childId': 'c1', 'type': 'BLOCK_APPLICATION', 'targetPackage': 'com.zhiliaoapp.musically', 'status': commandStatus, 'enforcementTier': tier, 'failureCode': null, 'createdAt': DateTime.now().toIso8601String()}]);
    }
    if (p == '/children/c1/apps/block' && r.method == 'POST') {
      posts.add(r.body);
      headers.add(r.headers);
      blocked = true;
      commandStatus = 'PENDING';
      return j({'commands': [{'id': 'cmd1', 'deviceId': 'd1', 'childId': 'c1', 'type': 'BLOCK_APPLICATION', 'targetPackage': 'com.zhiliaoapp.musically', 'status': 'PENDING', 'createdAt': DateTime.now().toIso8601String()}]});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

/// Pumps in small steps until [finder] appears (async hops: auth -> families -> apps).
Future<void> pumpUntil(WidgetTester t, Finder finder, {int steps = 60}) async {
  for (var i = 0; i < steps && finder.evaluate().isEmpty; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Future<ProviderContainer> boot(WidgetTester t, FakeBackend fb, Widget home, {Finder? waitFor}) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.pumpWidget(UncontrolledProviderScope(
    container: container,
    child: MaterialApp(theme: buildTheme(Brightness.light), home: home),
  ));
  await t.pump(const Duration(milliseconds: 50));
  if (waitFor != null) await pumpUntil(t, waitFor);
  return container;
}

void main() {
  testWidgets('Apps: pressing Block shows Queued, then walks Sent -> Received -> Enforced · Strong', (t) async {
    final fb = FakeBackend();
    await boot(t, fb, const AppsScreen(), waitFor: find.text('TikTok'));
    expect(find.text('TikTok'), findsOneWidget);
    expect(find.text('Used today'), findsWidgets);
    expect(find.textContaining('Strong'), findsNothing);

    await t.tap(find.widgetWithText(FilledButton, 'Block').last);
    await t.pump(const Duration(milliseconds: 100));
    await t.pump(const Duration(milliseconds: 100));

    expect(fb.posts, hasLength(1));
    expect(jsonDecode(fb.posts.first)['packageName'], 'com.zhiliaoapp.musically');
    expect(fb.headers.first['Idempotency-Key'] ?? fb.headers.first['idempotency-key'], isNotEmpty);
    expect(find.text('Queued'), findsOneWidget);
    expect(find.text('Unblock'), findsOneWidget);
    expect(find.textContaining('Enforced'), findsNothing); // sent is not enforced

    final seen = <String>[];
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(seconds: 2));
      for (final s in ['Queued', 'Sent', 'Received', 'Enforced · Strong']) {
        if (find.text(s).evaluate().isNotEmpty && !seen.contains(s)) seen.add(s);
      }
    }
    expect(seen, ['Queued', 'Sent', 'Received', 'Enforced · Strong']);
    expect(find.text('Enforced · Strong'), findsOneWidget);
  });

  testWidgets('Apps: a double tap sends only one command', (t) async {
    final fb = FakeBackend();
    await boot(t, fb, const AppsScreen(), waitFor: find.text('TikTok'));
    final btn = find.widgetWithText(FilledButton, 'Block').last;
    await t.tap(btn);
    await t.tap(btn, warnIfMissed: false);
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.posts, hasLength(1));
  });

  testWidgets('Apps: rejects a malformed package name without calling the server', (t) async {
    final fb = FakeBackend();
    await boot(t, fb, const AppsScreen(), waitFor: find.text('TikTok'));
    await t.ensureVisible(find.text('Block an app by package name'));
    await t.tap(find.text('Block an app by package name'));
    await t.pumpAndSettle();
    final field = find.widgetWithText(TextField, 'com.example.app');
    await t.enterText(field, "x'; DROP TABLE");
    final block = find.widgetWithText(FilledButton, 'Block').last;
    await t.ensureVisible(block);
    await t.pumpAndSettle();
    await t.tap(block);
    await t.pump(const Duration(milliseconds: 200));
    expect(fb.posts, isEmpty);
    expect(find.textContaining('package name like'), findsOneWidget);
  });

  testWidgets('Login: validates empty fields and shows the server error for bad credentials', (t) async {
    final store = MemoryTokenStore();
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async => http.Response(jsonEncode({'message': 'Invalid email or password'}), 401, headers: {'content-type': 'application/json'})));
    final container = ProviderContainer(overrides: [tokenStoreProvider.overrideWithValue(store), apiProvider.overrideWithValue(api)]);
    addTearDown(container.dispose);
    await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const LoginScreen())));

    await t.tap(find.widgetWithText(FilledButton, 'Log in'));
    await t.pump();
    expect(find.text('Enter your email'), findsOneWidget);
    expect(find.text('Enter your password'), findsOneWidget);

    await t.enterText(find.widgetWithText(TextFormField, 'Email'), 'a@b.co');
    await t.enterText(find.widgetWithText(TextFormField, 'Password'), 'wrongwrong');
    await t.tap(find.widgetWithText(FilledButton, 'Log in'));
    await t.pump(const Duration(milliseconds: 100));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.text('Invalid email or password'), findsOneWidget);
  });

  testWidgets('Register: the guardian declaration is required', (t) async {
    final fb = FakeBackend();
    await boot(t, fb, const RegisterScreen());
    await t.enterText(find.widgetWithText(TextFormField, 'Your name'), 'Sara');
    await t.enterText(find.widgetWithText(TextFormField, 'Email'), 'sara@example.com');
    await t.enterText(find.widgetWithText(TextFormField, 'Password'), 'a-long-password');
    await t.ensureVisible(find.widgetWithText(FilledButton, 'Create account'));
    await t.tap(find.widgetWithText(FilledButton, 'Create account'));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.textContaining('confirm you are the parent'), findsOneWidget);
  });
}
