import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/apps/apps_screen.dart';
import 'package:familyguard_parent/state/models.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:familyguard_parent/widgets/common.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'apps_flow_test.dart' show pumpUntil;

/// Three children with different apps on their phones.
class _Family {
  static const apps = {
    'c1': ['TikTok', 'Smart Tutor', 'Smart Switch', 'Slack'],
    'c2': ['Minecraft'],
    'c3': <String>[],
  };
  static const names = {'c1': 'Ali', 'c2': 'Hana', 'c3': 'Abdurrahman Mohammed'};

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/me') return j({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []});
    if (p == '/families') {
      return j([
        {'id': 'f1', 'name': 'F', 'role': 'OWNER', 'children': [
          for (final e in names.entries) {'id': e.key, 'displayName': e.value, 'birthYear': 2012, 'devices': []}
        ]}
      ]);
    }
    final m = RegExp(r'^/children/(c\d)/(apps|restrictions|usage|commands)$').firstMatch(p);
    if (m == null) return j({'message': 'not found: $p'}, 404);
    return switch (m[2]) {
      'apps' => j([for (final label in apps[m[1]]!) {'packageName': 'com.example.${label.replaceAll(' ', '').toLowerCase()}', 'label': label}]),
      'restrictions' => j({'apps': [], 'websites': []}),
      'usage' => j({'days': [], 'apps': []}),
      _ => j([]),
    };
  }
}

Future<ProviderContainer> _boot(WidgetTester t) async {
  // a narrow phone, so anything that would overflow fails the test
  t.view.physicalSize = const Size(360, 800);
  t.view.devicePixelRatio = 1;
  addTearDown(t.view.reset);
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final c = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(_Family().handle))),
  ]);
  addTearDown(c.dispose);
  await t.pumpWidget(UncontrolledProviderScope(container: c, child: MaterialApp(theme: buildTheme(Brightness.dark), home: const AppsScreen())));
  await pumpUntil(t, find.text('TikTok'));
  return c;
}

Finder _search() => find.widgetWithText(TextField, 'Search apps');

/// The child chip with this name (the name also appears in the header for the selected child).
Finder _chip(String name) => find.descendant(of: find.byType(ChildSwitcher), matching: find.text(name));

Future<void> _type(WidgetTester t, String text) async {
  await t.enterText(find.byType(TextField).first, text);
  await t.pump();
}

void main() {
  test('appsMatching ignores case and surrounding spaces, and an empty query keeps everything', () {
    final apps = [AppEntry(packageName: 'a.b', label: 'Smart Tutor'), AppEntry(packageName: 'c.d', label: 'Slack')];
    expect(appsMatching(apps, ' tUTo ').map((a) => a.label), ['Smart Tutor']);
    expect(appsMatching(apps, ''), hasLength(2));
    expect(appsMatching(apps, 'zoom'), isEmpty);
  });

  testWidgets('search filters as you type and the clear button brings every app back', (t) async {
    await _boot(t);
    expect(_search(), findsOneWidget);
    expect(find.byTooltip('Clear search'), findsNothing);

    await _type(t, 'SMART');
    expect(find.text('Smart Tutor'), findsOneWidget);
    expect(find.text('Smart Switch'), findsOneWidget);
    expect(find.text('Slack'), findsNothing);
    expect(find.text('TikTok'), findsNothing);

    await _type(t, 'smart tu');
    expect(find.text('Smart Switch'), findsNothing);

    await t.tap(find.byTooltip('Clear search'));
    await t.pump();
    expect(find.text('Slack'), findsOneWidget);
    expect(find.text('TikTok'), findsOneWidget);
  });

  testWidgets('search says when no app matches', (t) async {
    await _boot(t);
    await _type(t, 'zoom');
    expect(find.text('No apps match "zoom"'), findsOneWidget);
    expect(find.text('TikTok'), findsNothing);
    await t.tap(find.widgetWithText(TextButton, 'Clear search'));
    await t.pump();
    expect(find.text('TikTok'), findsOneWidget);
  });

  testWidgets('the child buttons stay on screen while the app list scrolls', (t) async {
    final c = await _boot(t);
    final before = t.getTopLeft(_chip('Hana'));
    final list = t.getTopLeft(find.text('TikTok'));

    await t.drag(find.byType(ListView), const Offset(0, -500));
    await t.pumpAndSettle();
    expect(find.text('TikTok').evaluate().isEmpty || t.getTopLeft(find.text('TikTok')).dy < list.dy, isTrue);
    expect(t.getTopLeft(_chip('Hana')), before);

    await t.tap(_chip('Hana'));
    await pumpUntil(t, find.text('Minecraft'));
    expect(c.read(currentChildProvider)!.name, 'Hana');
  });

  testWidgets('picking another child shows only their apps and marks them as selected', (t) async {
    final c = await _boot(t);
    final semantics = t.ensureSemantics();
    expect(t.getSemantics(_chip('Ali')), containsSemantics(isSelected: true));
    expect(t.getSemantics(_chip('Hana')), containsSemantics(isSelected: false));
    expect(_chip('Abdurrahman Mohammed'), findsOneWidget);

    await t.tap(_chip('Hana'));
    await pumpUntil(t, find.text('Minecraft'));
    expect(c.read(currentChildProvider)!.name, 'Hana');
    expect(find.text('Minecraft'), findsOneWidget);
    expect(find.text('TikTok'), findsNothing);
    expect(find.textContaining('Hana · '), findsOneWidget); // the header names the child too
    expect(t.getSemantics(_chip('Hana')), containsSemantics(isSelected: true));
    expect(t.getSemantics(_chip('Ali')), containsSemantics(isSelected: false));

    await t.tap(_chip('Abdurrahman Mohammed'));
    await pumpUntil(t, find.text('No apps yet'));
    expect(find.text('No apps yet'), findsOneWidget);
    expect(find.text('Minecraft'), findsNothing);
    semantics.dispose();
  });
}
