import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/home/extras_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  testWidgets('Family extras shows all three and sends each choice', (t) async {
    final sent = <String>[];
    final store = MemoryTokenStore();
    await store.write(const Tokens('a', 'r'));
    http.Response j(Object o) => http.Response(jsonEncode(o), 200, headers: {'content-type': 'application/json'});
    await t.binding.setSurfaceSize(const Size(500, 3000));
    addTearDown(() => t.binding.setSurfaceSize(null));
    await t.pumpWidget(ProviderScope(
      overrides: [
        apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
              final p = r.url.path.replaceFirst('/v1', '');
              if (r.method != 'GET') sent.add('${r.method} $p ${r.body}');
              if (p == '/families') return j([{'id': 'f', 'name': 'F', 'role': 'OWNER', 'children': [{'id': 'c', 'displayName': 'Ali', 'birthYear': 2015, 'devices': []}]}]);
              if (p == '/families/f/children') return j([{'id': 'c', 'displayName': 'Ali', 'birthYear': 2015, 'devices': []}]);
              if (p.startsWith('/families/f/phone-free')) return j({'startMinute': 1140, 'endMinute': 1200, 'keptToday': null, 'parents': [{'name': 'Sara', 'kept': 5, 'answered': 7}]});
              return j({'quizEnabled': false, 'sosSmsPhone': null, 'dataLimitMb': null, 'learnEnabled': false});
            }))),
      ],
      child: MaterialApp(theme: buildTheme(Brightness.light), home: const ExtrasScreen()),
    ));
    for (var i = 0; i < 10; i++) {
      await t.pump(const Duration(milliseconds: 100));
    }
    expect(find.text('Sara: kept it 5 of 7 days'), findsOneWidget);
    await t.tap(find.text('I kept it'));
    await t.pump(const Duration(milliseconds: 200));
    await t.tap(find.byType(Switch).first);
    await t.pump(const Duration(milliseconds: 200));
    await t.tap(find.text('Show the Learn button'));
    await t.pump(const Duration(milliseconds: 200));
    await t.tap(find.text('100 MB a day'));
    await t.pump(const Duration(milliseconds: 200));
    await t.enterText(find.byType(TextField), '+251 911 234567');
    await t.tap(find.text('Save'));
    await t.pump(const Duration(seconds: 1));
    expect(sent, [
      'POST /families/f/phone-free/today {"kept":true}',
      'PUT /children/c/extras {"quizEnabled":true}',
      'PUT /children/c/extras {"learnEnabled":true}',
      'PUT /children/c/extras {"dataLimitMb":100}',
      'PUT /children/c/extras {"sosSmsPhone":"+251911234567"}',
    ]);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 10));
  });
}
