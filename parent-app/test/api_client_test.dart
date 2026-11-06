import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

http.Response json(int code, Object body) => http.Response(jsonEncode(body), code, headers: {'content-type': 'application/json'});

void main() {
  late MemoryTokenStore store;
  setUp(() async {
    store = MemoryTokenStore();
    await store.write(const Tokens('old-access', 'old-refresh'));
  });

  test('sends the bearer token', () async {
    String? seen;
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async { seen = r.headers['authorization']; return json(200, {'ok': true}); }));
    await api.get('/me');
    expect(seen, 'Bearer old-access');
  });

  test('refreshes once on 401 and retries with the new token', () async {
    var refreshCalls = 0;
    final auths = <String?>[];
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
      if (r.url.path.endsWith('/auth/refresh')) {
        refreshCalls++;
        expect(jsonDecode(r.body)['refreshToken'], 'old-refresh');
        return json(200, {'accessToken': 'new-access', 'refreshToken': 'new-refresh'});
      }
      auths.add(r.headers['authorization']);
      return r.headers['authorization'] == 'Bearer new-access' ? json(200, {'ok': 1}) : json(401, {'message': 'Unauthorized'});
    }));
    final res = await api.get('/children');
    expect(res, {'ok': 1});
    expect(refreshCalls, 1);
    expect(auths, ['Bearer old-access', 'Bearer new-access']);
    final saved = await store.read();
    expect(saved!.refresh, 'new-refresh'); // rotated token persisted
  });

  test('parallel 401s share a single refresh (refresh tokens are single-use)', () async {
    var refreshCalls = 0;
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
      if (r.url.path.endsWith('/auth/refresh')) {
        refreshCalls++;
        await Future<void>.delayed(const Duration(milliseconds: 20));
        return json(200, {'accessToken': 'new-access', 'refreshToken': 'new-refresh'});
      }
      return r.headers['authorization'] == 'Bearer new-access' ? json(200, {'ok': 1}) : json(401, {});
    }));
    await Future.wait([api.get('/a'), api.get('/b'), api.get('/c')]);
    expect(refreshCalls, 1);
  });

  test('a rejected refresh clears the session and signals expiry', () async {
    var expired = false;
    final api = ApiClient(base: 'http://x/v1', store: store, onSessionExpired: () => expired = true, client: MockClient((r) async => json(401, {'message': 'nope'})));
    await expectLater(api.get('/me'), throwsA(isA<ApiException>().having((e) => e.status, 'status', 401)));
    expect(expired, isTrue);
    expect(await store.read(), isNull);
  });

  test('network failure becomes a clear offline error and keeps the session', () async {
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async => throw http.ClientException('down')));
    await expectLater(api.get('/me'), throwsA(isA<ApiException>().having((e) => e.isNetwork, 'isNetwork', true)));
    expect(await store.read(), isNotNull);
  });

  test('server error messages are surfaced (string and list forms), 429 is friendly', () async {
    final responses = [json(400, {'message': ['password must be longer'], 'error': 'Bad Request'}), json(409, {'message': 'exists', 'error': 'ALREADY_EXISTS'}), json(429, {'message': 'ThrottlerException'})];
    var i = 0;
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async => responses[i++]));
    await expectLater(api.get('/x'), throwsA(isA<ApiException>().having((e) => e.message, 'message', 'password must be longer')));
    await expectLater(api.get('/x'), throwsA(isA<ApiException>().having((e) => e.code, 'code', 'ALREADY_EXISTS')));
    await expectLater(api.get('/x'), throwsA(isA<ApiException>().having((e) => e.message, 'message', contains('Too many attempts'))));
  });

  test('login stores tokens; logout revokes server-side and clears local tokens', () async {
    final empty = MemoryTokenStore();
    final calls = <String>[];
    final api = ApiClient(base: 'http://x/v1', store: empty, client: MockClient((r) async {
      calls.add('${r.method} ${r.url.path}');
      if (r.url.path.endsWith('/auth/login')) return json(200, {'accessToken': 'a1', 'refreshToken': 'r1'});
      return json(200, {'ok': true});
    }));
    await api.login('a@b.co', 'secretsecret');
    expect((await empty.read())!.access, 'a1');
    await api.logout();
    expect(calls, ['POST /v1/auth/login', 'POST /v1/auth/logout']);
    expect(await empty.read(), isNull);
  });

  test('logout still clears locally when the server is unreachable', () async {
    final api = ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async => throw http.ClientException('down')));
    await api.get('/warm').catchError((_) => null);
    await api.logout();
    expect(await store.read(), isNull);
  });
}
