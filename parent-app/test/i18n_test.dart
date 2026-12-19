import 'dart:convert';
import 'dart:io';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/google_auth.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/auth/auth_screens.dart';
import 'package:familyguard_parent/l10n/am.dart';
import 'package:familyguard_parent/l10n/l10n.dart';
import 'package:familyguard_parent/l10n/om.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

import 'settings_test.dart' show FakeAccount, boot;

/// Every English string passed to tr('…') in lib/, read straight from the source so a new string without a
/// translation fails this test instead of silently showing English.
Set<String> _keysInSource() {
  final keys = <String>{};
  final lit = RegExp(r"""(?<![\w.])tr\(\s*((?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*")(?:\s*(?:'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"))*)""");
  final one = RegExp(r"""'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)" """.trim());
  for (final f in Directory('lib').listSync(recursive: true).whereType<File>()) {
    if (!f.path.endsWith('.dart') || f.path.contains('${Platform.pathSeparator}l10n${Platform.pathSeparator}')) continue;
    final src = f.readAsStringSync();
    for (final m in lit.allMatches(src)) {
      final sb = StringBuffer();
      for (final p in one.allMatches(m.group(1)!)) {
        final raw = p.group(1) ?? p.group(2)!;
        sb.write(raw.replaceAllMapped(RegExp(r'\\(.)'), (e) => e[1] == 'n' ? '\n' : (e[1] == 't' ? '\t' : e[1]!)));
      }
      keys.add(sb.toString());
    }
  }
  return keys;
}

List<String> _placeholders(String s) => (RegExp(r'\{(\w+)\}').allMatches(s).map((m) => m[1]!).toList()..sort());

void main() {
  tearDown(() => L10n.current = AppLang.en);

  group('translations', () {
    final keys = _keysInSource();

    test('the source scan finds the strings', () {
      expect(keys.length, greaterThan(400));
      expect(keys, contains('Continue with Google'));
    });

    for (final entry in {'Amharic': amharic, 'Afaan Oromo': oromo}.entries) {
      test('${entry.key} has every string in the app', () {
        final missing = keys.where((k) => !entry.value.containsKey(k)).toList()..sort();
        expect(missing, isEmpty, reason: 'Add these to the ${entry.key} map:\n${missing.join('\n')}');
      });

      test('${entry.key} has no stale strings', () {
        final stale = entry.value.keys.where((k) => !keys.contains(k)).toList()..sort();
        expect(stale, isEmpty, reason: 'No longer used in the app:\n${stale.join('\n')}');
      });

      test('${entry.key} keeps every {placeholder} and adds none', () {
        final bad = [for (final e in entry.value.entries) if (_placeholders(e.key).join(',') != _placeholders(e.value).join(',')) e.key];
        expect(bad, isEmpty, reason: bad.join('\n'));
      });

      test('${entry.key} has no empty or untranslated-copy entries for sentences', () {
        for (final e in entry.value.entries) {
          expect(e.value.trim(), isNotEmpty, reason: e.key);
        }
        // A long sentence identical to its English source was almost certainly not translated.
        final copied = [for (final e in entry.value.entries) if (e.key.length > 40 && e.key == e.value) e.key];
        expect(copied, isEmpty);
      });
    }
  });

  group('tr', () {
    test('English is the source and fills placeholders', () {
      expect(tr('Hello {name}', {'name': 'Sam'}), 'Hello Sam');
      expect(tr('Games'), 'Games');
    });

    test('translates and fills placeholders in Amharic and Afaan Oromo', () {
      L10n.current = AppLang.am;
      expect(tr('Language'), 'ቋንቋ');
      expect(tr('{child} is inside', {'child': 'Sam'}), 'Sam ውስጥ ነው');
      L10n.current = AppLang.om;
      expect(tr('Language'), 'Afaan');
      expect(tr('{child} is inside', {'child': 'Sam'}), 'Sam keessa jira');
    });

    test('a string with no translation falls back to English, never blank', () {
      L10n.current = AppLang.am;
      expect(tr('A brand new sentence nobody translated yet'), 'A brand new sentence nobody translated yet');
    });

    test('an unknown placeholder is left visible, not dropped', () {
      expect(tr('Hello {name}', {'other': 1}), 'Hello {name}');
    });

    test('language codes round-trip and unknown codes mean English', () {
      expect(AppLang.fromCode('am'), AppLang.am);
      expect(AppLang.fromCode('om'), AppLang.om);
      expect(AppLang.fromCode('xx'), AppLang.en);
      expect(AppLang.fromCode(null), AppLang.en);
    });

    test('month names and weekday letters follow the language', () {
      expect(monthName(1), 'January');
      expect(monthName(2, short: true), 'Feb');
      expect(weekdayInitial(1), 'M');
      L10n.current = AppLang.om;
      expect(monthName(1), 'Amajjii');
      expect(weekdayInitial(1), 'W');
      L10n.current = AppLang.am;
      expect(monthName(12), 'ዲሴምበር');
      expect(weekdayInitial(7), 'እ');
    });
  });

  group('language setting', () {
    testWidgets('choosing Afaan Oromo switches the screen and tells the server', (t) async {
      final fb = FakeAccount();
      final c = await boot(t, fb);
      expect(find.text('Language'), findsOneWidget);
      await t.tap(find.text('Afaan Oromoo'));
      await t.pump(const Duration(milliseconds: 100));
      expect(c.read(langProvider), AppLang.om);
      expect(L10n.current, AppLang.om);
      expect(fb.patches.where((p) => p['locale'] == 'om'), isNotEmpty);
    });

    testWidgets('the choice is remembered on this phone', (t) async {
      final fb = FakeAccount();
      final c = await boot(t, fb);
      await t.tap(find.text('አማርኛ'));
      await t.pump(const Duration(milliseconds: 100));
      expect(await c.read(tokenStoreProvider).readLang(), 'am');
    });
  });

  group('Google sign-in button', () {
    Future<List<http.Request>> pumpLogin(WidgetTester t, {required bool available, Future<String?> Function()? token, List<http.Response>? replies}) async {
      final store = MemoryTokenStore();
      final seen = <http.Request>[];
      final queue = [...?replies];
      final c = ProviderContainer(overrides: [
        tokenStoreProvider.overrideWithValue(store),
        googleAuthProvider.overrideWithValue(_FakeGoogle(available, token ?? () async => 'google-token')),
        apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
              seen.add(r);
              if (r.url.path.endsWith('/me')) {
                return http.Response(jsonEncode({'id': 'u', 'email': 'a@b.co', 'displayName': 'Sara', 'timezone': 'UTC', 'families': []}), 200, headers: {'content-type': 'application/json'});
              }
              return queue.isEmpty ? http.Response('{}', 404) : queue.removeAt(0);
            }))),
      ]);
      addTearDown(c.dispose);
      await t.binding.setSurfaceSize(const Size(500, 1200));
      addTearDown(() => t.binding.setSurfaceSize(null));
      await t.pumpWidget(UncontrolledProviderScope(container: c, child: MaterialApp(theme: buildTheme(Brightness.light), home: const LoginScreen())));
      await t.pump(const Duration(milliseconds: 100));
      return seen;
    }

    testWidgets('is hidden when this build has no Google client id', (t) async {
      await pumpLogin(t, available: false);
      expect(find.text('Continue with Google'), findsNothing);
    });

    testWidgets('is shown when Google is set up', (t) async {
      await pumpLogin(t, available: true);
      expect(find.text('Continue with Google'), findsOneWidget);
    });

    testWidgets('closing the Google chooser sends nothing to the server', (t) async {
      final seen = await pumpLogin(t, available: true, token: () async => null);
      await t.tap(find.text('Continue with Google'));
      await t.pump(const Duration(milliseconds: 100));
      expect(seen, isEmpty);
    });

    testWidgets('a new Google account asks for the guardian declaration, then retries with it', (t) async {
      final seen = await pumpLogin(t, available: true, replies: [
        http.Response(jsonEncode({'error': 'GUARDIAN_CONSENT_REQUIRED', 'message': 'Confirm you are a parent or legal guardian.'}), 400, headers: {'content-type': 'application/json'}),
        http.Response(jsonEncode({'accessToken': 'a', 'refreshToken': 'r', 'expiresIn': 900}), 200, headers: {'content-type': 'application/json'}),
      ]);
      await t.tap(find.text('Continue with Google'));
      await t.pump(const Duration(milliseconds: 200));
      expect(find.text('I confirm'), findsOneWidget);
      await t.tap(find.text('I confirm'));
      await t.pump(const Duration(milliseconds: 300));
      final posts = seen.where((r) => r.url.path.endsWith('/auth/google')).toList();
      expect(posts.length, 2);
      expect(jsonDecode(posts[0].body), {'idToken': 'google-token'});
      expect(jsonDecode(posts[1].body), {'idToken': 'google-token', 'guardianConfirmed': true});
    });

    testWidgets('declining the declaration creates no account', (t) async {
      final seen = await pumpLogin(t, available: true, replies: [
        http.Response(jsonEncode({'error': 'GUARDIAN_CONSENT_REQUIRED', 'message': 'Confirm.'}), 400, headers: {'content-type': 'application/json'}),
      ]);
      await t.tap(find.text('Continue with Google'));
      await t.pump(const Duration(milliseconds: 200));
      await t.tap(find.text('Cancel'));
      await t.pump(const Duration(milliseconds: 200));
      expect(seen.where((r) => r.url.path.endsWith('/auth/google')).length, 1);
    });
  });
}

class _FakeGoogle implements GoogleAuth {
  _FakeGoogle(this.available, this._token);
  @override
  final bool available;
  final Future<String?> Function() _token;
  @override
  Future<String?> idToken() => _token();
  @override
  Future<void> signOut() async {}
}
