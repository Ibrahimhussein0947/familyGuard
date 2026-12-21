import 'dart:async';
import 'dart:convert';

import 'package:familyguard_parent/app.dart';
import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/push.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakePush implements Push {
  String? token = 'phone-token-1234567890';
  final tokens = StreamController<String>.broadcast();
  final incoming = StreamController<PushMessage>.broadcast();
  final taps = StreamController<PushMessage>.broadcast();
  int forgotten = 0;
  @override
  Future<String?> start() async => token;
  @override
  Stream<String> get tokenChanges => tokens.stream;
  @override
  Stream<PushMessage> get received => incoming.stream;
  @override
  Stream<PushMessage> get opened => taps.stream;
  @override
  Future<void> forget() async => forgotten++;
}

void main() {
  late List<String> calls;
  late FakePush push;

  Future<ProviderContainer> boot(WidgetTester t) async {
    final store = MemoryTokenStore();
    await store.write(const Tokens('a', 'r'));
    final client = MockClient((r) async {
      final p = r.url.path.replaceFirst('/v1', '');
      calls.add('${r.method} $p ${r.body}');
      final Object body = p == '/me'
          ? {'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []}
          : (p == '/families' || p == '/notifications') ? [] : {};
      return http.Response(jsonEncode(body), 200, headers: {'content-type': 'application/json'});
    });
    final c = ProviderContainer(overrides: [
      tokenStoreProvider.overrideWithValue(store),
      pushProvider.overrideWithValue(push),
      apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: client)),
    ]);
    addTearDown(c.dispose);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const FamilyGuardApp()));
    await t.pumpAndSettle();
    return c;
  }

  setUp(() {
    calls = [];
    push = FakePush();
  });

  testWidgets('signing in registers this phone once, and a new token is sent too', (t) async {
    final c = await boot(t);
    await c.read(authProvider.notifier).refreshMe();
    await t.pumpAndSettle();
    expect(calls.where((x) => x.startsWith('PUT /notifications/push-token')), hasLength(1));
    push.tokens.add('phone-token-rotated-999');
    await t.pumpAndSettle();
    expect(calls.last, contains('phone-token-rotated-999'));
  });

  testWidgets('logging out removes the phone from the server and drops the token', (t) async {
    final c = await boot(t);
    await c.read(authProvider.notifier).logout();
    await t.pumpAndSettle();
    final removed = calls.indexWhere((x) => x.startsWith('DELETE /notifications/push-token') && x.contains('phone-token-1234567890'));
    expect(removed, greaterThanOrEqualTo(0));
    expect(removed, lessThan(calls.indexWhere((x) => x.startsWith('POST /auth/logout'))));
    expect(push.forgotten, 1);
  });

  testWidgets('a forced sign-out keeps the token, so an SOS can still arrive', (t) async {
    final c = await boot(t);
    c.read(authProvider.notifier).sessionExpired();
    await t.pumpAndSettle();
    expect(calls.where((x) => x.startsWith('DELETE')), isEmpty);
    expect(push.forgotten, 0);
  });

  testWidgets('an SOS that arrives while the app is open is shown and opens the Safety screen', (t) async {
    await boot(t);
    push.incoming.add(const PushMessage(title: 'SOS from Ali', body: 'Ali needs help', data: {'kind': 'SOS'}));
    await t.pumpAndSettle();
    expect(find.textContaining('SOS from Ali'), findsOneWidget);
    await t.tap(find.widgetWithText(SnackBarAction, 'Open'));
    await t.pumpAndSettle();
    expect(find.text('Safety'), findsWidgets);
  });

  testWidgets('a build without alerts registers nothing', (t) async {
    push.token = null;
    await boot(t);
    expect(calls.where((x) => x.contains('push-token')), isEmpty);
  });
}
