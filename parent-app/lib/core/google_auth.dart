import 'package:flutter/foundation.dart';
import 'package:google_sign_in/google_sign_in.dart';

import '../l10n/l10n.dart';

/// The Google "web" OAuth client id of this app's Google Cloud project, passed at build time:
///   --dart-define=GOOGLE_CLIENT_ID=1234-abc.apps.googleusercontent.com
/// The server must list the same id in GOOGLE_CLIENT_IDS. Without it the Google button is not shown.
const googleClientId = String.fromEnvironment('GOOGLE_CLIENT_ID');

/// Gets a Google ID token for the person using the phone. The server checks it; nothing else from Google is trusted.
abstract class GoogleAuth {
  /// Whether this build can offer Google sign-in at all.
  bool get available;

  /// Shows Google's account chooser. Null if the person cancelled. Throws a readable message on failure.
  Future<String?> idToken();

  Future<void> signOut();
}

class PluginGoogleAuth implements GoogleAuth {
  bool _ready = false;

  // Android and iOS only for now: on the web, Google requires its own rendered button, which this app does not use yet.
  @override
  bool get available => googleClientId.isNotEmpty && !kIsWeb;

  Future<void> _init() async {
    if (_ready) return;
    await GoogleSignIn.instance.initialize(serverClientId: googleClientId);
    _ready = true;
  }

  @override
  Future<String?> idToken() async {
    await _init();
    try {
      final account = await GoogleSignIn.instance.authenticate();
      final token = account.authentication.idToken;
      if (token == null) throw tr('Google did not return a sign-in token. Please try again.');
      return token;
    } on GoogleSignInException catch (e) {
      if (e.code == GoogleSignInExceptionCode.canceled) return null;
      throw tr('Google sign-in did not work ({code}). Check your connection and try again.', {'code': e.code.name});
    }
  }

  @override
  Future<void> signOut() async {
    try { await _init(); await GoogleSignIn.instance.signOut(); } catch (_) {/* signing out locally must never fail the app */}
  }
}
