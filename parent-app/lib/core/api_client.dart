import 'dart:async';
import 'dart:convert';
import 'dart:typed_data';

import 'package:http/http.dart' as http;

import 'token_store.dart';
import '../l10n/l10n.dart';

typedef Json = Map<String, dynamic>;

class ApiException implements Exception {
  ApiException(this.status, this.message, [this.code]);
  final int status; // 0 = could not reach the server
  final String message;
  final String? code;
  bool get isNetwork => status == 0;
  @override
  String toString() => message;
}

/// Thin REST client: bearer auth, one automatic refresh on 401 (single-flight, so parallel
/// requests share one refresh), and clear errors for network failures.
class ApiClient {
  ApiClient({required this.base, required this.store, http.Client? client, this.onSessionExpired})
      : _http = client ?? http.Client();

  final String base;
  final TokenStore store;
  final http.Client _http;
  void Function()? onSessionExpired;

  Tokens? _tokens;
  bool _loaded = false;
  Future<bool>? _refreshing;

  Future<void> _ensureLoaded() async {
    if (!_loaded) {
      _tokens = await store.read();
      _loaded = true;
    }
  }

  Future<bool> get hasSession async {
    await _ensureLoaded();
    return _tokens != null;
  }

  Future<dynamic> get(String path, {Map<String, String>? query}) => request('GET', path, query: query);
  Future<dynamic> post(String path, {Object? body, Map<String, String>? headers}) => request('POST', path, body: body ?? {}, headers: headers);
  Future<dynamic> put(String path, {Object? body}) => request('PUT', path, body: body);
  Future<dynamic> patch(String path, {Object? body}) => request('PATCH', path, body: body);
  Future<dynamic> delete(String path, {Object? body}) => request('DELETE', path, body: body);

  /// Authenticated binary download (e.g. a PDF report). Same refresh-once behaviour as [request].
  Future<Uint8List> download(String path, {Map<String, String>? query}) async {
    await _ensureLoaded();
    var res = await _once('GET', path, null, query, {'accept': '*/*'}, true);
    if (res.statusCode == 401 && _tokens != null) {
      if (await _refresh()) {
        res = await _once('GET', path, null, query, {'accept': '*/*'}, true);
      } else {
        await _expire();
        throw ApiException(401, tr('Your session has expired. Please log in again.'));
      }
    }
    if (res.statusCode < 200 || res.statusCode >= 300) _decode(res); // throws a readable ApiException
    return res.bodyBytes;
  }

  /// A form with one file. Signs in again once, like [request], and allows time for a slow connection.
  Future<dynamic> upload(String path, {required Map<String, String> fields, required String fileField, required List<int> bytes, required String fileName}) async {
    await _ensureLoaded();
    Future<http.Response> send() async {
      final req = http.MultipartRequest('POST', Uri.parse('$base$path'))
        ..headers['accept'] = 'application/json'
        ..fields.addAll(fields)
        ..files.add(http.MultipartFile.fromBytes(fileField, bytes, filename: fileName));
      if (_tokens != null) req.headers['authorization'] = 'Bearer ${_tokens!.access}';
      try {
        return await http.Response.fromStream(await _http.send(req).timeout(const Duration(seconds: 90)));
      } on TimeoutException {
        throw ApiException(0, tr('The server took too long to respond. Check your connection.'));
      } on http.ClientException {
        throw ApiException(0, tr('Cannot reach the server. Check your connection.'));
      }
    }

    var res = await send();
    if (res.statusCode == 401 && _tokens != null) {
      if (await _refresh()) {
        res = await send();
      } else {
        await _expire();
        throw ApiException(401, tr('Your session has expired. Please log in again.'));
      }
    }
    return _decode(res);
  }

  Future<dynamic> request(String method, String path,
      {Object? body, Map<String, String>? query, Map<String, String>? headers, bool auth = true}) async {
    await _ensureLoaded();
    var res = await _once(method, path, body, query, headers, auth);
    if (res.statusCode == 401 && auth && _tokens != null) {
      if (await _refresh()) {
        res = await _once(method, path, body, query, headers, auth);
      } else {
        await _expire();
        throw ApiException(401, tr('Your session has expired. Please log in again.'));
      }
    }
    return _decode(res);
  }

  Future<http.Response> _once(String method, String path, Object? body, Map<String, String>? query,
      Map<String, String>? headers, bool auth) async {
    final uri = Uri.parse('$base$path').replace(queryParameters: query);
    final req = http.Request(method, uri)
      ..headers['content-type'] = 'application/json'
      ..headers['accept'] = 'application/json';
    if (auth && _tokens != null) req.headers['authorization'] = 'Bearer ${_tokens!.access}';
    if (headers != null) req.headers.addAll(headers);
    if (body != null) req.body = jsonEncode(body);
    try {
      final streamed = await _http.send(req).timeout(const Duration(seconds: 20));
      return await http.Response.fromStream(streamed);
    } on TimeoutException {
      throw ApiException(0, tr('The server took too long to respond. Check your connection.'));
    } on http.ClientException {
      throw ApiException(0, tr('Cannot reach the server. Check your connection.'));
    }
  }

  dynamic _decode(http.Response res) {
    final text = utf8.decode(res.bodyBytes);
    dynamic data;
    if (text.isNotEmpty) {
      try {
        data = jsonDecode(text);
      } catch (_) {
        data = null;
      }
    }
    if (res.statusCode >= 200 && res.statusCode < 300) return data;
    var message = tr('Something went wrong ({statusCode}).', {'statusCode': res.statusCode});
    String? code;
    if (data is Map) {
      final m = data['message'];
      if (m is String) {
        message = m;
      } else if (m is List && m.isNotEmpty) {
        message = m.first.toString();
      }
      if (data['error'] is String) code = data['error'] as String;
    }
    if (res.statusCode == 429) message = tr('Too many attempts. Please wait a minute and try again.');
    throw ApiException(res.statusCode, message, code);
  }

  Future<bool> _refresh() => _refreshing ??= _doRefresh().whenComplete(() => _refreshing = null);

  Future<bool> _doRefresh() async {
    final t = _tokens;
    if (t == null) return false;
    final res = await _once('POST', '/auth/refresh', {'refreshToken': t.refresh}, null, null, false);
    if (res.statusCode == 200) {
      final j = jsonDecode(res.body) as Json;
      _tokens = Tokens(j['accessToken'] as String, j['refreshToken'] as String);
      await store.write(_tokens!);
      return true;
    }
    return false; // rejected (expired / reuse detected): caller logs out
  }

  Future<void> _expire() async {
    _tokens = null;
    await store.clear();
    onSessionExpired?.call();
  }

  // ── session ──
  Future<void> _saveSession(dynamic data) async {
    final j = data as Json;
    _tokens = Tokens(j['accessToken'] as String, j['refreshToken'] as String);
    _loaded = true;
    await store.write(_tokens!);
  }

  Future<void> login(String email, String password) async =>
      _saveSession(await request('POST', '/auth/login', body: {'email': email, 'password': password}, auth: false));

  Future<void> register(String email, String password, String displayName) async => _saveSession(await request('POST', '/auth/register',
      body: {'email': email, 'password': password, 'displayName': displayName, 'guardianConfirmed': true}, auth: false));

  /// Sign in (or, with [guardianConfirmed], sign up) with a Google ID token. The server decides which.
  Future<void> loginWithGoogle(String idToken, {bool guardianConfirmed = false}) async => _saveSession(await request('POST', '/auth/google',
      body: {'idToken': idToken, if (guardianConfirmed) 'guardianConfirmed': true}, auth: false));

  Future<void> logout() async {
    final t = _tokens;
    if (t != null) {
      try {
        await request('POST', '/auth/logout', body: {'refreshToken': t.refresh}, auth: false);
      } catch (_) {/* local logout still proceeds */}
    }
    _tokens = null;
    _loaded = true;
    await store.clear();
  }
}
