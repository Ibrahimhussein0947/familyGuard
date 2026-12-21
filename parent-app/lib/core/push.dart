// The server sends to registration tokens (`message.token`), so the token calls are used although Firebase now marks them
// deprecated in favour of installation IDs. Moving over means changing the server at the same time.
// ignore_for_file: deprecated_member_use
import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';

/// One alert that reached this phone.
class PushMessage {
  const PushMessage({this.title = '', this.body = '', this.data = const {}});
  final String title;
  final String body;
  final Map<String, dynamic> data;
  bool get isSos => data['kind'] == 'SOS';
}

/// Phone alerts. Android only; everywhere else, and in a build without a Firebase project, every call does nothing.
abstract class Push {
  /// Asks for permission and returns this phone's token, or null when alerts are not available.
  Future<String?> start();
  Stream<String> get tokenChanges;
  /// Alerts that arrive while the app is on screen (Android shows nothing for these by itself).
  Stream<PushMessage> get received;
  /// Alerts the parent tapped, including the one that started the app.
  Stream<PushMessage> get opened;
  /// Makes this phone's token stop working (on logout).
  Future<void> forget();
}

class FirebasePush implements Push {
  final _tokens = StreamController<String>.broadcast();
  final _received = StreamController<PushMessage>.broadcast();
  final _opened = StreamController<PushMessage>.broadcast();
  Future<bool>? _ready;

  @override
  Stream<String> get tokenChanges => _tokens.stream;
  @override
  Stream<PushMessage> get received => _received.stream;
  @override
  Stream<PushMessage> get opened => _opened.stream;

  static PushMessage _message(RemoteMessage m) =>
      PushMessage(title: m.notification?.title ?? '', body: m.notification?.body ?? '', data: m.data);

  Future<bool> _init() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return false;
    try {
      await Firebase.initializeApp(); // reads android/app/google-services.json
      final messaging = FirebaseMessaging.instance;
      messaging.onTokenRefresh.listen(_tokens.add);
      FirebaseMessaging.onMessage.listen((m) => _received.add(_message(m)));
      FirebaseMessaging.onMessageOpenedApp.listen((m) => _opened.add(_message(m)));
      final first = await messaging.getInitialMessage();
      if (first != null) _opened.add(_message(first));
      return true;
    } catch (e) {
      debugPrint('Phone alerts are off: Firebase is not set up in this build ($e)');
      return false;
    }
  }

  @override
  Future<String?> start() async {
    if (!await (_ready ??= _init())) return null;
    try {
      await FirebaseMessaging.instance.requestPermission();
      return await FirebaseMessaging.instance.getToken();
    } catch (e) {
      debugPrint('Could not get a push token: $e');
      return null;
    }
  }

  @override
  Future<void> forget() async {
    if (_ready == null || !await _ready!) return;
    try {
      await FirebaseMessaging.instance.deleteToken().timeout(const Duration(seconds: 5));
    } catch (_) {/* offline: the server entry was removed or will be pruned */}
  }
}
