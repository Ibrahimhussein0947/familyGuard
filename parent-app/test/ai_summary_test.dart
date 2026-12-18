import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/ai/ai_summary_card.dart';
import 'package:familyguard_parent/state/models.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeAiApi {
  FakeAiApi({this.enabled = false, this.configured = true, this.role = 'OWNER', this.summary, this.note});
  bool enabled, configured;
  String role;
  Map<String, dynamic>? summary;
  String? note;
  final calls = <String>[];
  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') return j([{'id': 'f1', 'name': 'F', 'role': role, 'children': [{'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': []}]}]);
    if (p == '/families/f1/ai-summaries' && r.method == 'GET') return j({'enabled': enabled, 'configured': configured, 'model': 'm'});
    if (p == '/families/f1/ai-summaries' && r.method == 'PUT') {
      calls.add('PUT $p ${r.body}');
      enabled = (jsonDecode(r.body) as Map)['enabled'] as bool;
      return j({'enabled': enabled, 'configured': configured, 'model': 'm'});
    }
    if (p == '/children/c1/ai-summary') {
      return j({'enabled': enabled, 'configured': configured, 'available': summary != null, 'summary': summary, 'note': note});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, FakeAiApi fb) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 2400));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await container.read(familiesProvider.future);
  final child = Child(id: 'c1', name: 'Ali', birthYear: 2012, devices: const []);
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: Scaffold(body: SingleChildScrollView(child: AiSummaryCard(child: child))))));
  await settle(t);
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 40; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('AI card: off by default says nothing is sent and offers to turn on', (t) async {
    await boot(t, FakeAiApi());
    expect(find.textContaining('nothing is sent anywhere'), findsOneWidget);
    expect(find.text('Turn on'), findsOneWidget);
    expect(find.textContaining('written by an AI'), findsNothing);
  });

  testWidgets('AI card: a non-owner cannot turn it on', (t) async {
    await boot(t, FakeAiApi(role: 'GUARDIAN'));
    expect(find.text('Turn on'), findsNothing);
    expect(find.textContaining('Only the family owner'), findsOneWidget);
  });

  testWidgets('AI card: turning on first shows exactly what is and is not sent, and only then calls the server', (t) async {
    final fb = FakeAiApi();
    await boot(t, fb);
    await t.tap(find.text('Turn on'));
    await settle(t);
    expect(find.textContaining('Never sent'), findsOneWidget);
    expect(find.textContaining('your child\'s name'), findsOneWidget);
    expect(find.textContaining('location'), findsOneWidget);
    expect(fb.calls, isEmpty);
    await t.tap(find.text('Not now'));
    await settle(t);
    expect(fb.calls, isEmpty);
    await t.tap(find.text('Turn on'));
    await settle(t);
    await t.tap(find.widgetWithText(FilledButton, 'Turn on'));
    await settle(t);
    expect(fb.calls, ['PUT /families/f1/ai-summaries {"enabled":true}']);
  });

  testWidgets('AI card: a summary is shown with its questions and an AI label', (t) async {
    await boot(t, FakeAiApi(enabled: true, summary: {
      'text': 'Screen time was 11 hours 40 minutes this week.', 'talkingPoints': ['What was the best part of your week online?'],
      'window': {'from': '2026-03-02', 'to': '2026-03-08'}, 'model': 'm', 'label': 'Written by an AI from the numbers above. It can be wrong.',
    }));
    expect(find.text('Screen time was 11 hours 40 minutes this week.'), findsOneWidget);
    expect(find.textContaining('What was the best part'), findsOneWidget);
    expect(find.textContaining('Written by an AI'), findsOneWidget);
    expect(find.text('Turn off'), findsOneWidget);
  });

  testWidgets('AI card: when there is no summary it shows the server\'s note, never invented text', (t) async {
    await boot(t, FakeAiApi(enabled: true, note: 'Not enough usage this week to write a summary yet.'));
    expect(find.text('Not enough usage this week to write a summary yet.'), findsOneWidget);
    expect(find.textContaining('Things you could ask'), findsNothing);
  });

  testWidgets('AI card: turning off asks first and says the saved summaries are deleted', (t) async {
    final fb = FakeAiApi(enabled: true, note: 'x');
    await boot(t, fb);
    await t.tap(find.text('Turn off'));
    await settle(t);
    expect(find.textContaining('saved summaries are deleted'), findsOneWidget);
    await t.tap(find.widgetWithText(FilledButton, 'Turn off'));
    await settle(t);
    expect(fb.calls, ['PUT /families/f1/ai-summaries {"enabled":false}']);
    expect(find.textContaining('nothing is sent anywhere'), findsOneWidget);
  });
}
