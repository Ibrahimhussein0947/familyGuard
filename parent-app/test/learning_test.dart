import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/learning/learning_screens.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

class FakeLearning {
  FakeLearning({this.fail = false});
  bool fail; // make the answer request fail once, to test retry
  final answers = <Map<String, dynamic>>[];

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') {
      return j([{'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [{'id': 'c1', 'displayName': 'Ali', 'birthYear': 2012, 'devices': []}]}]);
    }
    if (p == '/learning/subjects') return j([{'id': 's1', 'code': 'math', 'name': 'Mathematics (sample)', 'level': 'grade-10'}]);
    if (p == '/children/c1/learning/subjects/s1/mastery') {
      return j({'subjectId': 's1', 'masteredCount': 1, 'total': 2, 'concepts': [
        {'conceptId': 'k1', 'name': 'One-step equations', 'topic': 'Linear equations', 'p': 0.986, 'evidence': 3, 'mastered': true},
        {'conceptId': 'k2', 'name': 'Two-step equations', 'topic': 'Linear equations', 'p': 0.3, 'evidence': 0, 'mastered': false},
      ]});
    }
    if (p == '/children/c1/learning/subjects/s1/next') {
      return j({
        'kind': 'START', 'conceptId': 'k2',
        'reason': 'Two-step equations (Linear equations) has not been tried yet. Its prerequisites (One-step equations) are mastered.',
        'question': {'id': 'q1', 'conceptId': 'k2', 'stem': 'Solve: 2x + 3 = 11', 'options': ['4', '7', '5', '14'], 'difficulty': 1},
      });
    }
    if (p == '/children/c1/learning/answers' && r.method == 'POST') {
      answers.add(jsonDecode(r.body) as Map<String, dynamic>);
      if (fail) {
        fail = false;
        return j({'message': 'try again'}, 500);
      }
      final idx = answers.last['chosenIndex'] as int;
      return j({'isCorrect': idx == 0, 'correctIndex': 0, 'explanation': 'Subtract 3: 2x = 8. Divide by 2: x = 4.', 'mastery': {'conceptId': 'k2', 'p': 0.71, 'evidence': 1, 'mastered': false}});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<void> boot(WidgetTester t, FakeLearning fb, Widget home) async {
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
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: home)));
  for (var i = 0; i < 80; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

void main() {
  testWidgets('Learn lists the subjects', (t) async {
    await boot(t, FakeLearning(), const LearnScreen());
    expect(find.text('Mathematics (sample)'), findsOneWidget);
    expect(find.text('grade 10'), findsOneWidget);
  });

  testWidgets('a subject shows the next step with its reason and the mastery per concept', (t) async {
    await boot(t, FakeLearning(), const LearnSubjectScreen(subjectId: 's1'));
    expect(find.text('Next step'), findsOneWidget);
    expect(find.textContaining('prerequisites (One-step equations) are mastered'), findsOneWidget);
    expect(find.text('Practice now'), findsOneWidget);
    expect(find.text('1 of 2 mastered'), findsOneWidget);
    expect(find.text('99%'), findsOneWidget);
    expect(find.text('Not started'), findsOneWidget);
    expect(find.textContaining('Time spent never counts'), findsOneWidget);
  });

  testWidgets('practice: the options are shown, an answer is sent with a client id, and feedback appears', (t) async {
    final fb = FakeLearning();
    await boot(t, fb, const PracticeScreen(subjectId: 's1'));
    expect(find.text('Solve: 2x + 3 = 11'), findsOneWidget);
    expect(find.textContaining('Subtract 3'), findsNothing); // the answer is not shown before answering
    await t.tap(find.text('4'));
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(fb.answers, hasLength(1));
    expect(fb.answers.single['questionId'], 'q1');
    expect(fb.answers.single['chosenIndex'], 0);
    expect(fb.answers.single['clientId'], matches(RegExp(r'^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$')));
    expect(find.text('Correct'), findsWidgets);
    expect(find.textContaining('Subtract 3'), findsOneWidget);
    expect(find.textContaining('71%'), findsOneWidget);
    expect(find.text('Next question'), findsOneWidget);
  });

  testWidgets('a failed save can be retried and resends the same option and id, so it counts once', (t) async {
    final fb = FakeLearning(fail: true);
    await boot(t, fb, const PracticeScreen(subjectId: 's1'));
    await t.tap(find.text('7'));
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(find.text('Next question'), findsNothing);
    await t.tap(find.text('4')); // a different tap on retry: the first choice stays fixed
    for (var i = 0; i < 20; i++) {
      await t.pump(const Duration(milliseconds: 50));
    }
    expect(fb.answers, hasLength(2));
    expect(fb.answers[1]['chosenIndex'], fb.answers[0]['chosenIndex']);
    expect(fb.answers[1]['clientId'], fb.answers[0]['clientId']);
    expect(find.text('Next question'), findsOneWidget);
  });
}
