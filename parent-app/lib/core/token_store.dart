import 'package:flutter_secure_storage/flutter_secure_storage.dart';

class Tokens {
  const Tokens(this.access, this.refresh);
  final String access;
  final String refresh;
}

/// Where session tokens live. Production uses the platform keystore (Android Keystore-backed).
abstract class TokenStore {
  Future<Tokens?> read();
  Future<void> write(Tokens t);
  Future<void> clear();

  /// The language the parent picked (not a secret, and it survives logging out). Null = never chosen.
  Future<String?> readLang() async => null;
  Future<void> writeLang(String code) async {}
}

class SecureTokenStore implements TokenStore {
  SecureTokenStore([FlutterSecureStorage? s]) : _s = s ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;

  @override
  Future<Tokens?> read() async {
    try {
      final a = await _s.read(key: 'access');
      final r = await _s.read(key: 'refresh');
      return (a != null && r != null) ? Tokens(a, r) : null;
    } catch (_) {
      return null; // a corrupted keystore entry must not brick the app: treat as logged out
    }
  }

  @override
  Future<void> write(Tokens t) async {
    await _s.write(key: 'access', value: t.access);
    await _s.write(key: 'refresh', value: t.refresh);
  }

  @override
  Future<void> clear() async {
    await _s.delete(key: 'access');
    await _s.delete(key: 'refresh');
  }

  @override
  Future<String?> readLang() async {
    try { return await _s.read(key: 'lang'); } catch (_) { return null; }
  }

  @override
  Future<void> writeLang(String code) async {
    try { await _s.write(key: 'lang', value: code); } catch (_) {/* a language that is not remembered is only an inconvenience */}
  }
}

class MemoryTokenStore implements TokenStore {
  Tokens? _t;
  @override
  Future<Tokens?> read() async => _t;
  @override
  Future<void> write(Tokens t) async => _t = t;
  @override
  Future<void> clear() async => _t = null;
  String? _lang;
  @override
  Future<String?> readLang() async => _lang;
  @override
  Future<void> writeLang(String code) async => _lang = code;
}
