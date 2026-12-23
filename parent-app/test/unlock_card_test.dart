import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/home/unlock_card.dart';
import 'package:familyguard_parent/state/models.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

Future<List<String>> pump(WidgetTester t, Map<String, dynamic> policy) async {
  final sent = <String>[];
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  await t.pumpWidget(ProviderScope(
    overrides: [
      apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
            sent.add('${r.method} ${r.url.path} ${r.body}');
            return http.Response(jsonEncode({'commands': []}), 200, headers: {'content-type': 'application/json'});
          }))),
    ],
    child: MaterialApp(
      theme: buildTheme(Brightness.light),
      home: Scaffold(body: UnlockCard(child: Child.fromJson(const {'id': 'c', 'displayName': 'Ali', 'birthYear': 2015, 'devices': []}), policy: policy)),
    ),
  ));
  return sent;
}

void main() {
  testWidgets('Unlock now sends the chosen minutes', (t) async {
    final sent = await pump(t, {'parentUnlockUntil': null});
    await t.tap(find.text('30 minutes'));
    await t.pump(const Duration(milliseconds: 200));
    expect(sent, ['POST /v1/children/c/unlock {"minutes":30}']);
  });

  testWidgets('while unlocked it offers Lock again', (t) async {
    final sent = await pump(t, {'parentUnlockUntil': DateTime.now().add(const Duration(minutes: 20)).toUtc().toIso8601String()});
    expect(find.text('30 minutes'), findsNothing);
    await t.tap(find.text('Lock again'));
    await t.pump(const Duration(milliseconds: 200));
    expect(sent, ['DELETE /v1/children/c/unlock ']);
  });
}
