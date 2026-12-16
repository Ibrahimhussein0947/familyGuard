import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../core/api_client.dart';
import '../core/config.dart';
import '../core/format.dart';
import '../core/token_store.dart';
import 'models.dart';

final tokenStoreProvider = Provider<TokenStore>((_) => SecureTokenStore());

final apiProvider = Provider<ApiClient>((ref) {
  final api = ApiClient(base: apiBase, store: ref.watch(tokenStoreProvider));
  api.onSessionExpired = () => ref.read(authProvider.notifier).sessionExpired();
  return api;
});

// ───────── auth ─────────
enum AuthStatus { unknown, loggedOut, loggedIn, error }

class AuthState {
  const AuthState(this.status, {this.me, this.error});
  final AuthStatus status;
  final Map<String, dynamic>? me;
  final String? error;
}

class AuthController extends Notifier<AuthState> {
  @override
  AuthState build() {
    Future.microtask(restore);
    return const AuthState(AuthStatus.unknown);
  }

  ApiClient get _api => ref.read(apiProvider);

  Future<void> restore() async {
    state = const AuthState(AuthStatus.unknown);
    if (!await _api.hasSession) {
      state = const AuthState(AuthStatus.loggedOut);
      return;
    }
    await _loadMe();
  }

  Future<void> _loadMe() async {
    try {
      final me = await _api.get('/me') as Map<String, dynamic>;
      state = AuthState(AuthStatus.loggedIn, me: me);
    } on ApiException catch (e) {
      state = e.isNetwork ? AuthState(AuthStatus.error, error: e.message) : const AuthState(AuthStatus.loggedOut);
    }
  }

  Future<void> login(String email, String password) async {
    await _api.login(email.trim(), password);
    await _loadMe();
  }

  Future<void> register(String email, String password, String name) async {
    await _api.register(email.trim(), password, name.trim());
    await _loadMe();
  }

  Future<void> refreshMe() => _loadMe();

  Future<void> logout() async {
    await _api.logout();
    ref.read(selectedChildIdProvider.notifier).state = null;
    state = const AuthState(AuthStatus.loggedOut);
  }

  void sessionExpired() => state = const AuthState(AuthStatus.loggedOut);
}

final authProvider = NotifierProvider<AuthController, AuthState>(AuthController.new);

// ───────── family and selected child ─────────
final familiesProvider = FutureProvider<List<FamilyAccount>>((ref) async {
  ref.watch(authProvider.select((s) => s.status == AuthStatus.loggedIn));
  final data = await ref.watch(apiProvider).get('/families') as List;
  return data.map((f) => FamilyAccount.fromJson(f as Map<String, dynamic>)).toList();
});

final selectedChildIdProvider = StateProvider<String?>((_) => null);

/// The selected child, or the first one if nothing (valid) is selected.
final currentChildProvider = Provider<Child?>((ref) {
  final fams = ref.watch(familiesProvider).valueOrNull;
  if (fams == null) return null;
  final all = fams.expand((f) => f.children).toList();
  if (all.isEmpty) return null;
  final id = ref.watch(selectedChildIdProvider);
  return all.firstWhere((c) => c.id == id, orElse: () => all.first);
});

final familyIdProvider = Provider<String?>((ref) => ref.watch(familiesProvider).valueOrNull?.firstOrNull?.id);

// ───────── per-child data ─────────
Future<dynamic> _get(Ref ref, String path, [Map<String, String>? q]) => ref.watch(apiProvider).get(path, query: q);

final policyProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, childId) async => await _get(ref, '/children/$childId/policy') as Map<String, dynamic>);

final restrictionsProvider = FutureProvider.autoDispose.family<Set<String>, String>((ref, childId) async {
  final j = await _get(ref, '/children/$childId/restrictions') as Map<String, dynamic>;
  return (j['apps'] as List).where((a) => a['state'] == 'BLOCKED').map((a) => a['packageName'] as String).toSet();
});

final appsProvider = FutureProvider.autoDispose.family<List<AppEntry>, String>((ref, childId) async {
  final list = await _get(ref, '/children/$childId/apps') as List;
  final seen = <String>{};
  return [
    for (final a in list)
      if (seen.add(a['packageName'] as String))
        AppEntry(packageName: a['packageName'] as String, label: a['label'] as String, category: (a['category'] as Map?)?['key'] as String?)
  ];
});

typedef Range = ({String childId, String from, String to});

/// GET /children/:id/location/latest: {sharingEnabled, devices: [{deviceId, deviceName, locationPermission, latitude, longitude, accuracyM, capturedAt}]}.
/// Fields are null, not fabricated, when there is no fix yet.
// ───────── learning ─────────
typedef LearnKey = ({String childId, String subjectId});

final learnSubjectsProvider = FutureProvider.autoDispose<List<Map<String, dynamic>>>(
    (ref) async => ((await _get(ref, '/learning/subjects')) as List).cast<Map<String, dynamic>>());

final learnMasteryProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, LearnKey>(
    (ref, k) async => await _get(ref, '/children/${k.childId}/learning/subjects/${k.subjectId}/mastery') as Map<String, dynamic>);

final learnNextProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, LearnKey>(
    (ref, k) async => await _get(ref, '/children/${k.childId}/learning/subjects/${k.subjectId}/next') as Map<String, dynamic>);

final latestLocationProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/location/latest') as Map<String, dynamic>);

final locationHistoryProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, Range>((ref, r) async {
  final list = await _get(ref, '/children/${r.childId}/location/history', {'from': r.from, 'to': r.to}) as List;
  return list.cast<Map<String, dynamic>>();
});

final usageProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, Range>((ref, r) async =>
    await _get(ref, '/children/${r.childId}/usage', {'from': r.from, 'to': r.to}) as Map<String, dynamic>);

final dailyReportProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, ({String childId, String date})>((ref, r) async =>
    await _get(ref, '/children/${r.childId}/reports/daily', {'date': r.date}) as Map<String, dynamic>);

final insightsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/insights') as Map<String, dynamic>);

typedef PeriodKey = ({String childId, String period}); // period: any date in the week (YYYY-MM-DD) or a month (YYYY-MM)

final weeklyReportProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, PeriodKey>((ref, k) async =>
    await _get(ref, '/children/${k.childId}/reports/weekly', {'date': k.period}) as Map<String, dynamic>);

final monthlyReportProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, PeriodKey>((ref, k) async =>
    await _get(ref, '/children/${k.childId}/reports/monthly', {'month': k.period}) as Map<String, dynamic>);

/// Saves or shares a downloaded PDF. A provider so tests can replace it.
final pdfSaverProvider = Provider<Future<void> Function(String fileName, Uint8List bytes)>((ref) => (name, bytes) async {
      await SharePlus.instance.share(ShareParams(
        files: [XFile.fromData(bytes, mimeType: 'application/pdf', name: name)],
        fileNameOverrides: [name],
        subject: name,
      ));
    });

final commandsProvider = FutureProvider.autoDispose.family<List<CommandView>, String>((ref, childId) async {
  final list = await _get(ref, '/children/$childId/commands') as List;
  return list.map((c) => CommandView.fromJson(c as Map<String, dynamic>)).toList();
});

final devicesProvider = FutureProvider.autoDispose.family<List<DeviceInfo>, String>((ref, childId) async {
  final list = await _get(ref, '/children/$childId/devices') as List;
  return list.map((d) => DeviceInfo.fromJson(d as Map<String, dynamic>)).toList();
});

final requestsProvider = FutureProvider.autoDispose.family<List<TimeRequest>, String>((ref, childId) async {
  final list = await _get(ref, '/children/$childId/time-requests') as List;
  return list.map((r) => TimeRequest.fromJson(r as Map<String, dynamic>)).toList();
});

final notificationsProvider = FutureProvider<List<AppNotification>>((ref) async {
  ref.watch(authProvider.select((s) => s.status == AuthStatus.loggedIn));
  final list = await ref.watch(apiProvider).get('/notifications') as List;
  return list.map((n) => AppNotification.fromJson(n as Map<String, dynamic>)).toList();
});

final unreadCountProvider = Provider<int>((ref) => ref.watch(notificationsProvider).valueOrNull?.where((n) => !n.read).length ?? 0);

/// Re-fetches `ref`-held providers while something is in flight. Used to watch commands move
/// PENDING -> SENT -> RECEIVED -> EXECUTED without the parent having to refresh.
class Poller {
  Poller(this._tick);
  final VoidCallback _tick;
  Timer? _t;
  void ensure(bool needed, {Duration every = const Duration(seconds: 2)}) {
    if (needed && _t == null) {
      _t = Timer.periodic(every, (_) => _tick());
    } else if (!needed) {
      _t?.cancel();
      _t = null;
    }
  }

  void dispose() => _t?.cancel();
}

String todayIso() => isoDay(DateTime.now());
