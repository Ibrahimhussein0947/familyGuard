import 'dart:convert';

import 'package:familyguard_parent/core/api_client.dart';
import 'package:familyguard_parent/core/token_store.dart';
import 'package:familyguard_parent/state/providers.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';

/// Signs in to an account on [saved] from a device in [device]; returns what was sent to the server.
Future<List<Object?>> signIn({required String saved, required String? device}) async {
  var zone = saved;
  final patches = <Object?>[];
  http.Response j(Object o, [int c = 200]) => http.Response(jsonEncode(o), c, headers: {'content-type': 'application/json'});
  final store = MemoryTokenStore();
  await store.write(const Tokens('a', 'r'));
  final container = ProviderContainer(overrides: [
    tokenStoreProvider.overrideWithValue(store),
    deviceZoneProvider.overrideWithValue(() async => device),
    apiProvider.overrideWith((ref) => ApiClient(base: 'http://x/v1', store: store, client: MockClient((r) async {
          if (r.url.path == '/v1/me' && r.method == 'PATCH') {
            final body = jsonDecode(r.body) as Map<String, dynamic>;
            patches.add(body);
            zone = body['timezone'] as String;
            return j({'id': 'u'});
          }
          if (r.url.path == '/v1/me') return j({'id': 'u', 'timezone': zone, 'families': []});
          return j({'message': 'not found'}, 404);
        }))),
  ]);
  addTearDown(container.dispose);
  await container.read(authProvider.notifier).restore();
  await Future<void>.delayed(const Duration(milliseconds: 50));
  return patches;
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('an account still on UTC takes the device timezone', () async {
    expect(await signIn(saved: 'UTC', device: 'Africa/Addis_Ababa'), [{'timezone': 'Africa/Addis_Ababa'}]);
  });

  test('a timezone the parent already has is kept', () async {
    expect(await signIn(saved: 'Europe/London', device: 'Africa/Addis_Ababa'), isEmpty);
  });

  test('nothing is sent when the device timezone cannot be read', () async {
    expect(await signIn(saved: 'UTC', device: null), isEmpty);
  });
}
