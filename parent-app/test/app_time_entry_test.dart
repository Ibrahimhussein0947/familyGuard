import 'dart:convert';

import 'package:familyguard_parent/features/apps/apps_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'apps_flow_test.dart' show FakeBackend, boot, pumpUntil;

class _Limits extends FakeBackend {
  String? saved;
  @override
  Future<http.Response> handle(http.Request r) async {
    if (r.url.path.endsWith('/policy')) return j({'limits': [], 'schedules': []});
    if (r.url.path.endsWith('/limits')) {
      saved = r.body;
      return j({});
    }
    return super.handle(r);
  }
}

void main() {
  testWidgets('a parent can type any daily time, up to a whole day', (t) async {
    final fb = _Limits();
    await boot(t, fb, const AppsScreen(), waitFor: find.text('TikTok'));
    await t.ensureVisible(find.text('Set daily time'));
    await t.pumpAndSettle();
    await t.tap(find.text('Set daily time'));
    await t.pumpAndSettle();

    FilledButton save() => t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Save'));
    await t.enterText(find.widgetWithText(TextField, 'Hours'), '25');
    await t.pump();
    expect(save().onPressed, isNull);

    await t.enterText(find.widgetWithText(TextField, 'Hours'), '9');
    await t.enterText(find.widgetWithText(TextField, 'Minutes'), '7');
    await t.pump();
    await t.ensureVisible(find.widgetWithText(FilledButton, 'Save'));
    await t.pumpAndSettle();
    await t.tap(find.widgetWithText(FilledButton, 'Save'));
    await pumpUntil(t, find.text('TikTok'));
    await t.pump(const Duration(seconds: 1));
    expect(jsonDecode(fb.saved!).toString(), contains('547'));
  });
}
