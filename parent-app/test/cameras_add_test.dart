import 'dart:convert';

import 'package:familyguard_parent/features/cameras/cameras_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'apps_flow_test.dart' show FakeBackend, boot, pumpUntil;

class _Cameras extends FakeBackend {
  @override
  Future<http.Response> handle(http.Request r) async {
    if (r.url.path.endsWith('/families/f1/cameras')) {
      if (r.method != 'POST') return j([]);
      posts.add(r.body);
      return j({'camera': {'name': 'front door'}, 'connectToken': 'setup-key'});
    }
    return super.handle(r);
  }
}

void main() {
  testWidgets('the Add button turns on once the camera has a name, and adds it', (t) async {
    final fb = _Cameras();
    await boot(t, fb, const CamerasScreen(), waitFor: find.text('Add a camera'));
    await t.tap(find.text('Add a camera'));
    await t.pumpAndSettle();
    FilledButton add() => t.widget<FilledButton>(find.widgetWithText(FilledButton, 'Add'));
    expect(add().onPressed, isNull);

    await t.enterText(find.byType(TextField).first, 'front door');
    await t.pump();
    expect(add().onPressed, isNotNull);

    await t.tap(find.widgetWithText(FilledButton, 'Add'));
    await pumpUntil(t, find.text('setup-key'));
    expect(jsonDecode(fb.posts.single), {'name': 'front door'});
    expect(find.text('setup-key'), findsOneWidget);
  });
}
