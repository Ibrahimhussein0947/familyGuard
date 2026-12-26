import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/home/learning_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

void main() {
  testWidgets('Learning progress shows results and saves a goal and kind words', (t) async {
    final sent = <String>[];
    final asked = <String>[];
    final store = MemoryTokenStore();
    await store.write(const Tokens('a', 'r'));
    http.Response j(Object o) => http.Response(jsonEncode(o), 200, headers: {'content-type': 'application/json'});
    // a narrow phone, so a line that does not fit fails the test
    await t.binding.setSurfaceSize(const Size(360, 3000));
    addTearDown(() => t.binding.setSurfaceSize(null));
    const topic = {'subject': 'math', 'topic': 'Ratios'};
    await t.pumpWidget(ProviderScope(
      overrides: [
        apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
              final p = r.url.path.replaceFirst('/v1', '');
              if (r.method != 'GET') sent.add('${r.method} $p ${r.body}');
              final child = {'id': 'c', 'displayName': 'Ali', 'birthYear': 2014, 'devices': []};
              if (p == '/families') return j([{'id': 'f', 'name': 'F', 'role': 'OWNER', 'children': [child]}]);
              if (p == '/families/f/children') return j([child]);
              if (p.endsWith('/dashboard')) asked.add(r.url.query);
              return j({
                'grade': 6, 'enabled': true,
                'overview': {'sets': 4, 'percent': 75, 'percentBefore': 60, 'daysStudied': 3, 'questionsAsked': 2, 'minutesEarned': 20},
                'subjects': [
                  {'subject': 'math', 'sets': 4, 'percent': 75, 'topics': [{'topic': 'Ratios', 'sets': 4, 'percent': 75, 'level': 'GETTING_THERE'}]},
                  {'subject': 'english', 'sets': 0, 'percent': null, 'topics': []},
                  {'subject': 'science', 'sets': 0, 'percent': null, 'topics': []},
                ],
                'improved': [topic], 'strong': [], 'revise': [],
                'goals': [{'subject': 'math', 'target': 3, 'done': 1, 'agreed': true}],
                'cheer': null, 'screenMinutesPerDay': 95,
                'understanding': [{'subject': 'math', 'skill': {'en': 'Equal fractions'}, 'level': 'SECURE'}],
                'mistakes': [{'subject': 'math', 'skill': {'en': 'Adding fractions'}, 'description': {'en': 'Adds the bottom numbers'}, 'advice': {'en': 'Cut a bread into halves and thirds.'}}],
                'exams': [{'subject': 'math', 'topic': null, 'score': 8, 'outOf': 10, 'late': false, 'day': '2026-03-02'}],
                'upcomingExams': [{'subject': 'science', 'date': '2026-03-09'}], 'badges': ['FIRST_EXAM', 'EXAM_80'],
              });
            }))),
      ],
      child: MaterialApp(theme: buildTheme(Brightness.light), home: const LearningScreen()),
    ));
    Future<void> settle() async {
      for (var i = 0; i < 10; i++) {
        await t.pump(const Duration(milliseconds: 100));
      }
    }

    await settle();
    expect(find.text('Right answers: 75%'), findsOneWidget);
    expect(find.text('Math: Adding fractions'), findsOneWidget);
    expect(find.text('Understands well'), findsOneWidget);
    expect(find.text('Math: Equal fractions'), findsOneWidget);
    expect(find.text('Try this: Cut a bread into halves and thirds.'), findsOneWidget);
    expect(find.text('Improving: Math: Ratios'), findsOneWidget);
    expect(find.text('Coming exam: General Science on 2026-03-09'), findsOneWidget);
    expect(find.text('Achievements: First exam, 80% in an exam'), findsOneWidget);
    expect(find.textContaining('1 of 3 this week'), findsOneWidget);
    await t.tap(find.text('Math').last);
    await settle();
    expect(find.text('Ratios: 75% (Getting there)'), findsOneWidget);
    await t.tap(find.text('5').first);
    await settle();
    await t.enterText(find.byType(TextField), 'Well done');
    await t.tap(find.text('Send to my child'));
    await settle();
    await t.tap(find.text('Last 30 days'));
    await settle();
    expect(sent, ['PUT /children/c/learn/goals {"subject":"math","setsPerWeek":5}', 'PUT /children/c/learn/cheer {"message":"Well done"}']);
    expect(asked.last, 'period=month');
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(seconds: 10));
  });
}
