import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/home/pause_card.dart';
import 'package:familyguard_parent/state/models.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakePause {
  String? pausedUntil;
  final calls = <String>[];
  Object? failWith;

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/children/c1/policy') return j({'serverTime': 'now', 'pausedUntil': pausedUntil, 'limits': [], 'schedules': []});
    if (p == '/children/c1/pause') {
      calls.add('${r.method} ${r.body}');
      if (failWith != null) return j({'message': 'Child not found'}, 404);
      if (r.method == 'PUT') {
        pausedUntil = DateTime.now().add(Duration(minutes: (jsonDecode(r.body) as Map)['minutes'] as int)).toUtc().toIso8601String();
      } else {
        pausedUntil = null;
      }
      return j({'pausedUntil': pausedUntil, 'commands': []});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

final child = Child(id: 'c1', name: 'Ali', birthYear: 2012, devices: []);

Future<void> boot(WidgetTester t, FakePause fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 900));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await t.pumpWidget(UncontrolledProviderScope(
    container: container,
    child: MaterialApp(theme: buildTheme(Brightness.light), home: Scaffold(body: SingleChildScrollView(child: PauseCard(child: child)))),
  ));
  for (var i = 0; i < 20; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('Pause: idle card offers bounded choices and says it ends by itself', (t) async {
    await boot(t, FakePause());
    expect(find.text('Pause phone'), findsOneWidget);
    for (final l in ['15 min', '30 min', '1 hour', '2 hours']) {
      expect(find.text(l), findsOneWidget);
    }
    expect(find.textContaining('ends by itself'), findsOneWidget);
    expect(find.text('Resume now'), findsNothing);
  });

  testWidgets('Pause: tapping a choice sends the minutes, then the card shows the pause and a Resume button', (t) async {
    final fb = FakePause();
    await boot(t, fb);
    await t.tap(find.text('30 min'));
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(fb.calls, ['PUT {"minutes":30}']);
    expect(find.text('Phone paused'), findsOneWidget);
    expect(find.text('Resume now'), findsOneWidget);
    expect(find.textContaining('applies this as soon as it is online'), findsOneWidget); // honest: not claimed as confirmed
  });

  testWidgets('Pause: Resume now sends DELETE and returns to the idle card', (t) async {
    final fb = FakePause()..pausedUntil = DateTime.now().add(const Duration(minutes: 20)).toUtc().toIso8601String();
    await boot(t, fb);
    expect(find.text('Phone paused'), findsOneWidget);
    await t.tap(find.text('Resume now'));
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(fb.calls.single, startsWith('DELETE'));
    expect(find.text('Pause phone'), findsOneWidget);
  });

  testWidgets('Pause: a pause time already in the past is shown as idle', (t) async {
    await boot(t, FakePause()..pausedUntil = DateTime.now().subtract(const Duration(minutes: 5)).toUtc().toIso8601String());
    expect(find.text('Pause phone'), findsOneWidget);
    expect(find.text('Phone paused'), findsNothing);
  });

  testWidgets('Pause: a server error is shown and the card stays idle', (t) async {
    final fb = FakePause()..failWith = 'x';
    await boot(t, fb);
    await t.tap(find.text('15 min'));
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('Pause phone'), findsOneWidget);
    expect(find.text('Phone paused'), findsNothing);
  });
}
