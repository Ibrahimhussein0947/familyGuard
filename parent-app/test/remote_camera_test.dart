import 'dart:convert';
import 'dart:typed_data';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/features/remote_camera/remote_camera_screen.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// A pretend server for one phone, with only what the Remote Camera screen talks to.
class FakeCam {
  bool enabled = false;
  bool allowed = true; // the child's own switch on the phone
  bool permission = true;
  bool front = true;
  bool back = true;
  bool online = true;
  int left = 12;
  List<Map<String, dynamic>> recent = [];
  List<Map<String, dynamic>> media = [];
  final posts = <Map<String, dynamic>>[];
  final puts = <Map<String, dynamic>>[];
  final deleted = <String>[];
  final cancelled = <String>[];

  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});

  Map<String, dynamic> status() {
    final blockers = <Map<String, String>>[
      if (!enabled) {'code': 'FEATURE_OFF'},
      if (!allowed) {'code': 'CHILD_HAS_NOT_ALLOWED'} else if (!permission) {'code': 'CAMERA_PERMISSION_MISSING'},
    ];
    return {
      'device': {'id': 'd1', 'name': "Ali's phone", 'status': 'ACTIVE', 'online': online, 'lastSeenAt': DateTime.now().toIso8601String()},
      'child': {'id': 'c1', 'name': 'Ali'},
      'settings': {'enabled': enabled, 'maxVideoSeconds': 15, 'retentionDays': 30},
      'phone': {'allowed': allowed, 'permission': permission, 'front': front, 'back': back},
      'ready': blockers.isEmpty,
      'blockers': blockers,
      'offlineNote': online ? null : 'offline',
      'requestsLeftThisHour': left,
      'recent': recent,
    };
  }

  Future<http.Response> handle(http.Request r) async {
    final p = r.url.path.replaceFirst('/v1', '');
    if (p == '/devices/d1/remote-camera') return j(status());
    if (p == '/devices/d1/remote-camera/media') return j(media);
    if (p == '/devices/d1/remote-camera/capture' && r.method == 'POST') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      posts.add(b);
      recent = [
        {'id': 'k1', 'kind': b['kind'], 'facing': b['facing'], 'seconds': b['seconds'], 'status': 'PENDING', 'createdAt': DateTime.now().toIso8601String(), 'failureCode': null, 'failureText': null, 'mediaId': null},
        ...recent,
      ];
      return j({'id': 'k1', 'type': 'CAPTURE_PHOTO', 'status': 'PENDING', 'online': online});
    }
    if (p == '/children/c1/remote-camera' && r.method == 'PUT') {
      final b = jsonDecode(r.body) as Map<String, dynamic>;
      puts.add(b);
      enabled = b['enabled'] as bool;
      return j({'commands': [{'id': 'u1', 'type': 'UPDATE_REMOTE_CAMERA', 'status': 'PENDING'}]});
    }
    if (p == '/remote-camera/requests/k1/cancel') {
      cancelled.add('k1');
      recent = [{...recent.first, 'status': 'EXPIRED', 'failureCode': 'CANCELLED_BY_GUARDIAN', 'failureText': 'it was cancelled'}, ...recent.skip(1)];
      return j({'cancelled': 1});
    }
    if (p == '/remote-camera/media/m1/file') return http.Response.bytes(Uint8List.fromList([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), 200, headers: {'content-type': 'image/jpeg'});
    if (p == '/remote-camera/media/m1' && r.method == 'DELETE') {
      deleted.add('m1');
      media = [];
      return j({'ok': true});
    }
    return j({'message': 'not found: $p'}, 404);
  }
}

Future<ProviderContainer> boot(WidgetTester t, FakeCam fb, {List<List<Object>>? saved}) async {
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient(fb.handle))),
    mediaSaverProvider.overrideWithValue((name, bytes, mime) async => saved?.add([name, bytes.length, mime])),
  ]);
  addTearDown(container.dispose);
  await t.binding.setSurfaceSize(const Size(500, 3200));
  addTearDown(() => t.binding.setSurfaceSize(null));
  await container.read(authProvider.notifier).restore();
  await t.pumpWidget(UncontrolledProviderScope(container: container, child: MaterialApp(theme: buildTheme(Brightness.light), home: const RemoteCameraScreen(deviceId: 'd1'))));
  await settle(t);
  return container;
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 30; i++) {
    await t.pump(const Duration(milliseconds: 50));
  }
}

Finder btn(String label) => find.widgetWithText(FilledButton, label);
bool enabledBtn(WidgetTester t, String label) {
  final b = t.widget<ButtonStyleButton>(find.ancestor(of: find.text(label), matching: find.bySubtype<ButtonStyleButton>()).first);
  return b.onPressed != null;
}

void main() {
  testWidgets('off by default: the screen says why nothing can be asked, and the buttons are disabled', (t) async {
    await boot(t, FakeCam());
    expect(find.text('Remote camera for Ali'), findsOneWidget);
    expect(find.textContaining('Remote camera is off for Ali'), findsOneWidget);
    expect(enabledBtn(t, 'Capture photo'), isFalse);
    expect(enabledBtn(t, 'Record video'), isFalse);
  });

  testWidgets('turning it on explains what it does first, and says the child must still allow it', (t) async {
    final fb = FakeCam();
    await boot(t, fb);
    await t.tap(find.byType(Switch));
    await settle(t);
    expect(find.text('Turn on the remote camera?'), findsOneWidget);
    expect(find.descendant(of: find.byType(AlertDialog), matching: find.textContaining('camera opens on their screen')), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await settle(t);
    expect(fb.puts, isEmpty); // cancelling changes nothing
    await t.tap(find.byType(Switch));
    await settle(t);
    await t.tap(find.text('Turn on'));
    await settle(t);
    expect(fb.puts.single, {'enabled': true});
    expect(find.textContaining('still has to allow it on the phone'), findsOneWidget);
  });

  testWidgets('the guardian has it on but the child has not allowed it: a plain reason, no working buttons', (t) async {
    final fb = FakeCam()..enabled = true..allowed = false;
    await boot(t, fb);
    expect(find.textContaining('has not allowed the remote camera on the phone yet'), findsOneWidget);
    expect(find.text('Not allowed on the phone'), findsOneWidget);
    expect(enabledBtn(t, 'Capture photo'), isFalse);
  });

  testWidgets('permission missing is named as the reason', (t) async {
    final fb = FakeCam()..enabled = true..permission = false;
    await boot(t, fb);
    expect(find.textContaining('camera permission is not granted'), findsOneWidget);
    expect(find.text('Camera permission off'), findsOneWidget);
  });

  testWidgets('ready: Capture photo sends the front camera request and shows it waiting, with a way to cancel', (t) async {
    final fb = FakeCam()..enabled = true;
    await boot(t, fb);
    expect(enabledBtn(t, 'Capture photo'), isTrue);
    await t.tap(find.text('Capture photo'));
    await settle(t);
    expect(fb.posts.single, {'kind': 'PHOTO', 'facing': 'FRONT'});
    expect(find.text('Waiting to reach the phone'), findsOneWidget);
    expect(enabledBtn(t, 'Capture photo'), isFalse); // one at a time
    await t.tap(find.text('Cancel request'));
    await settle(t);
    expect(fb.cancelled, ['k1']);
    expect(find.textContaining('it was cancelled'), findsOneWidget);
  });

  testWidgets('video: the back camera and the chosen length go in the request', (t) async {
    final fb = FakeCam()..enabled = true;
    await boot(t, fb);
    await t.tap(find.text('Back camera').last);
    await settle(t);
    await t.tap(find.text('Record video'));
    await settle(t);
    expect(fb.posts.single, {'kind': 'VIDEO', 'facing': 'BACK', 'seconds': 10});
  });

  testWidgets('a phone without a front camera cannot be asked for one', (t) async {
    final fb = FakeCam()..enabled = true..front = false;
    await boot(t, fb);
    expect(find.text('No front camera'), findsOneWidget);
    expect(find.textContaining('has no front camera'), findsOneWidget);
    expect(enabledBtn(t, 'Capture photo'), isFalse);
  });

  testWidgets('a failed request shows the phone\'s reason in words', (t) async {
    final fb = FakeCam()..enabled = true;
    fb.recent = [{'id': 'k0', 'kind': 'PHOTO', 'facing': 'FRONT', 'status': 'FAILED', 'createdAt': DateTime.now().toIso8601String(), 'failureCode': 'BLOCKED_BY_ANDROID', 'failureText': 'Android did not let the app open the camera', 'mediaId': null}];
    await boot(t, fb);
    expect(find.text('Not done'), findsOneWidget);
    expect(find.textContaining('Could not do it: Android did not let the app open the camera'), findsOneWidget);
    expect(enabledBtn(t, 'Capture photo'), isTrue); // free to try again
  });

  testWidgets('an offline phone says a request will wait a few minutes', (t) async {
    final fb = FakeCam()..enabled = true..online = false;
    await boot(t, fb);
    expect(find.text('Offline'), findsOneWidget);
    expect(find.textContaining('waits up to 5 minutes'), findsOneWidget);
  });

  testWidgets('a received photo is listed, opens, can be saved, and can be deleted after a confirmation', (t) async {
    final fb = FakeCam()..enabled = true;
    fb.media = [{'id': 'm1', 'kind': 'PHOTO', 'facing': 'FRONT', 'mimeType': 'image/jpeg', 'sizeBytes': 250000, 'durationMs': null, 'createdAt': DateTime.now().toIso8601String(), 'viewedAt': null, 'expiresAt': DateTime.now().add(const Duration(days: 30)).toIso8601String()}];
    fb.recent = [{'id': 'k0', 'kind': 'PHOTO', 'facing': 'FRONT', 'status': 'EXECUTED', 'createdAt': DateTime.now().toIso8601String(), 'failureCode': null, 'failureText': null, 'mediaId': 'm1'}];
    final saved = <List<Object>>[];
    await boot(t, fb, saved: saved);
    expect(find.text('Done'), findsOneWidget);
    expect(find.text('New'), findsOneWidget);
    expect(find.text('Photo · front camera'), findsOneWidget);
    await t.tap(find.text('View it'));
    await settle(t);
    expect(find.byType(MediaViewerScreen), findsOneWidget);
    await t.tap(find.byTooltip('Save or share'));
    await settle(t);
    expect(saved.single[2], 'image/jpeg');
    expect(saved.single[0] as String, endsWith('.jpg'));
    await t.tap(find.byTooltip('Delete'));
    await settle(t);
    expect(find.text('Delete this file?'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await settle(t);
    expect(fb.deleted, isEmpty);
    await t.tap(find.byTooltip('Delete'));
    await settle(t);
    await t.tap(find.widgetWithText(FilledButton, 'Delete'));
    await settle(t);
    expect(fb.deleted, ['m1']);
    expect(find.byType(MediaViewerScreen), findsNothing); // back on the list
    expect(find.textContaining('Nothing received yet'), findsOneWidget);
  });

  testWidgets('nothing received yet says so', (t) async {
    await boot(t, FakeCam()..enabled = true);
    expect(find.textContaining('Nothing received yet'), findsOneWidget);
    expect(find.textContaining('12 requests left this hour'), findsOneWidget);
  });
}
