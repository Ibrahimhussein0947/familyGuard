import 'dart:async';
import 'dart:convert';

import 'package:flutter/foundation.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';

import '../core/api_client.dart';
import '../core/config.dart';
import '../core/device_zone.dart';
import '../core/format.dart';
import '../core/google_auth.dart';
import '../core/push.dart';
import '../l10n/l10n.dart';
import '../core/token_store.dart';
import 'models.dart';

final tokenStoreProvider = Provider<TokenStore>((_) => SecureTokenStore());

final googleAuthProvider = Provider<GoogleAuth>((_) => PluginGoogleAuth());

final pushProvider = Provider<Push>((_) => FirebasePush());

final apiProvider = Provider<ApiClient>((ref) {
  final api = ApiClient(base: apiBase, store: ref.watch(tokenStoreProvider));
  api.onSessionExpired = () => ref.read(authProvider.notifier).sessionExpired();
  return api;
});

/// Replaced in tests.
final deviceZoneProvider = Provider<Future<String?> Function()>((_) => readDeviceZone);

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
    final sub = ref.read(pushProvider).tokenChanges.listen((t) {
      if (state.status == AuthStatus.loggedIn) unawaited(_sendPushToken(t));
    });
    ref.onDispose(sub.cancel);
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

  String? _pushToken; // what this phone registered, so logout can remove exactly that
  bool _pushStarted = false;

  Future<void> _startPush() async {
    if (_pushStarted) return;
    _pushStarted = true;
    final token = await ref.read(pushProvider).start();
    if (token != null) await _sendPushToken(token);
  }

  Future<void> _sendPushToken(String token) async {
    try {
      await _api.put('/notifications/push-token', body: {'token': token, 'platform': 'android'});
      _pushToken = token;
    } on ApiException catch (_) {
      _pushStarted = false; // try again the next time the account is loaded
    }
  }

  Future<void> _loadMe() async {
    try {
      final me = await _api.get('/me') as Map<String, dynamic>;
      state = AuthState(AuthStatus.loggedIn, me: me);
      unawaited(_startPush());
      unawaited(_adoptDeviceZone(me));
      unawaited(ref.read(langProvider.notifier).adoptAccountLanguage(me['locale'] as String?));
    } on ApiException catch (e) {
      state = e.isNetwork ? AuthState(AuthStatus.error, error: e.message) : const AuthState(AuthStatus.loggedOut);
    }
  }

  /// A new account starts on UTC, which would run bedtime hours early or late. Take this device's timezone instead.
  /// A timezone the parent already has (other than UTC) is never changed.
  Future<void> _adoptDeviceZone(Map<String, dynamic> me) async {
    if (me['timezone'] != 'UTC' || _adoptingZone) return;
    _adoptingZone = true; // the account can be loaded twice at once; send it only once
    try {
      await _sendDeviceZone();
    } finally {
      _adoptingZone = false;
    }
  }

  bool _adoptingZone = false;

  Future<void> _sendDeviceZone() async {
    final zone = await ref.read(deviceZoneProvider)();
    if (zone == null || zone == 'UTC' || zone == 'Etc/UTC') return;
    try {
      await _api.patch('/me', body: {'timezone': zone});
      await _loadMe();
    } on ApiException catch (_) {/* offline, or a name the server does not know: tried again next time */}
  }

  Future<void> login(String email, String password) async {
    await _api.login(email.trim(), password);
    await _loadMe();
  }

  Future<void> loginWithGoogle(String idToken, {bool guardianConfirmed = false}) async {
    await _api.loginWithGoogle(idToken, guardianConfirmed: guardianConfirmed);
    await _loadMe();
  }

  Future<void> register(String email, String password, String name) async {
    await _api.register(email.trim(), password, name.trim());
    await _loadMe();
  }

  Future<void> refreshMe() => _loadMe();

  Future<void> logout() async {
    // an explicit logout stops alerts on this phone; a forced sign-out (below) does not, so an SOS still arrives
    final token = _pushToken;
    if (token != null) {
      try {
        await _api.delete('/notifications/push-token', body: {'token': token});
      } on ApiException catch (_) {/* offline or already signed out: forget() still kills the token */}
    }
    await ref.read(pushProvider).forget();
    _pushToken = null;
    _pushStarted = false;
    await _api.logout();
    ref.read(selectedChildIdProvider.notifier).state = null;
    state = const AuthState(AuthStatus.loggedOut);
  }

  void sessionExpired() {
    _pushStarted = false; // the next sign-in registers this phone again
    state = const AuthState(AuthStatus.loggedOut);
  }
}

final authProvider = NotifierProvider<AuthController, AuthState>(AuthController.new);

/// The language of the app. Remembered on the phone, and sent to the server so it knows which language this parent reads.
class LangController extends Notifier<AppLang> {
  @override
  AppLang build() {
    Future.microtask(_restore);
    return L10n.current;
  }

  bool _chosen = false;

  Future<void> _restore() async {
    final saved = await ref.read(tokenStoreProvider).readLang();
    if (saved != null && !_chosen) _apply(AppLang.fromCode(saved));
  }

  void _apply(AppLang l) {
    L10n.current = l;
    state = l;
  }

  /// Called after sign-in: if this phone never chose a language, use the one saved on the account.
  Future<void> adoptAccountLanguage(String? code) async {
    if (_chosen || code == null) return;
    if (await ref.read(tokenStoreProvider).readLang() != null) return;
    _apply(AppLang.fromCode(code));
  }

  Future<void> set(AppLang l) async {
    _chosen = true;
    _apply(l);
    await ref.read(tokenStoreProvider).writeLang(l.code);
    if (ref.read(authProvider).status == AuthStatus.loggedIn) {
      try { await ref.read(apiProvider).patch('/me', body: {'locale': l.code}); } catch (_) {/* the phone keeps the choice either way */}
    }
  }
}

final langProvider = NotifierProvider<LangController, AppLang>(LangController.new);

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

/// GET /families/:id/ai-summaries: {enabled, configured, model}. Off by default.
final aiSettingsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, familyId) async =>
    await _get(ref, '/families/$familyId/ai-summaries') as Map<String, dynamic>);

/// GET /children/:id/ai-summary: {enabled, configured, available, summary?, note?}. `summary` is null unless the server has a checked one.
final aiSummaryProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/ai-summary') as Map<String, dynamic>);

final policyProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, childId) async => await _get(ref, '/children/$childId/policy') as Map<String, dynamic>);

/// Internet protection switches for a child, plus whether the server has an AI configured.
final webProtectionProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, childId) async => await _get(ref, '/children/$childId/web-protection') as Map<String, dynamic>);

final restrictionsProvider = FutureProvider.autoDispose.family<Set<String>, String>((ref, childId) async {
  final j = await _get(ref, '/children/$childId/restrictions') as Map<String, dynamic>;
  return (j['apps'] as List).where((a) => a['state'] == 'BLOCKED').map((a) => a['packageName'] as String).toSet();
});

/// The real icons of the child's apps (small PNGs by package name), as their phone sent them.
final appIconsProvider = FutureProvider.autoDispose.family<Map<String, Uint8List>, String>((ref, childId) async {
  final j = await _get(ref, '/children/$childId/app-icons') as Map<String, dynamic>;
  return {for (final e in (j['icons'] as Map).entries) e.key as String: base64Decode(e.value as String)};
});

/// Phones that FamilyGuard support is about to release from this family: {id, deviceName, childName, releaseAt}.
final pendingReleasesProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>(
    (ref, familyId) async => (await _get(ref, '/families/$familyId/releases') as List).cast<Map<String, dynamic>>());

final appsProvider = FutureProvider.autoDispose.family<List<AppEntry>, String>((ref, childId) async {
  final list = await _get(ref, '/children/$childId/apps') as List;
  final seen = <String>{};
  return [
    for (final a in list)
      if (seen.add(a['packageName'] as String))
        AppEntry(packageName: a['packageName'] as String, label: a['label'] as String, category: (a['category'] as Map?)?['key'] as String?, held: a['held'] == true)
  ];
});

typedef Range = ({String childId, String from, String to});

/// GET /children/:id/location/latest: {sharingEnabled, devices: [{deviceId, deviceName, locationPermission, latitude, longitude, accuracyM, capturedAt}]}.
/// Fields are null, not fabricated, when there is no fix yet.
final latestLocationProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/location/latest') as Map<String, dynamic>);

final locationCheckinsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/location/checkins') as Map<String, dynamic>);

final locationHistoryProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, Range>((ref, r) async {
  final list = await _get(ref, '/children/${r.childId}/location/history', {'from': r.from, 'to': r.to}) as List;
  return list.cast<Map<String, dynamic>>();
});

// ───────── safety ─────────
/// GET /children/:id/safe-zones: {locationSharingEnabled, zones: [{id, name, kind, latitude, longitude, radiusM, inside}]}.
final safeZonesProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/safe-zones') as Map<String, dynamic>);

final sosProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, childId) async =>
    ((await _get(ref, '/children/$childId/sos')) as List).cast<Map<String, dynamic>>());

final safetySignalsProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, childId) async =>
    ((await _get(ref, '/children/$childId/safety-signals')) as List).cast<Map<String, dynamic>>());

/// GET /children/:id/web-summary: domain-level only: {totalVisits, byCategory: [{category, visits}], topDomains: [{domain, category, visits}], note}.
final webSummaryProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, Range>((ref, r) async =>
    await _get(ref, '/children/${r.childId}/web-summary', {'from': r.from, 'to': r.to}) as Map<String, dynamic>);

/// GET /children/:id/trusted-contacts: {enabled, contacts: [{id, name, phone}]}.
final trustedContactsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/trusted-contacts') as Map<String, dynamic>);

/// GET /children/:id/removal-pin: {set, setAt}. The password and its hash are never sent to a parent.
final removalPinProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/removal-pin') as Map<String, dynamic>);

/// How many things on the Safety screen need a parent's attention: unacknowledged SOS alerts plus undismissed signals.
final safetyAttentionProvider = Provider.autoDispose.family<int, String>((ref, childId) {
  final sos = ref.watch(sosProvider(childId)).valueOrNull?.where((a) => a['acknowledgedAt'] == null).length ?? 0;
  final sig = ref.watch(safetySignalsProvider(childId)).valueOrNull?.length ?? 0;
  return sos + sig;
});

/// GET /devices/:id/find: everything the Find screen shows in one call.
/// {device, sharingEnabled, canLocate, locationNote, lastFix, lostMode, locate, ring, erase}. lastFix is null (never invented)
/// when there is no fix or location may not be shown.
final findProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, deviceId) async =>
    await _get(ref, '/devices/$deviceId/find') as Map<String, dynamic>);

/// GET /devices/:id/remote-camera: settings, what the phone reported, what blocks a request, and the latest requests.
final remoteCameraProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, deviceId) async =>
    await _get(ref, '/devices/$deviceId/remote-camera') as Map<String, dynamic>);

/// GET /children/:id/call-controls: blocklist, quiet hours, log and alert settings, what each phone reported, and the latest call-me requests.
final callControlsProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, childId) async =>
    await _get(ref, '/children/$childId/call-controls') as Map<String, dynamic>);

/// GET /children/:id/calls: the calls the phone reported, newest first.
final callLogProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, childId) async =>
    ((await _get(ref, '/children/$childId/calls?limit=60')) as List).cast<Map<String, dynamic>>());

/// The number a guardian last asked to be called back on, so the next request is one tap. Kept in memory only.
final callbackNumberProvider = StateProvider<(String, String)?>((_) => null);

/// Photos and videos received from this phone (metadata only; the file is fetched when opened).
final remoteMediaProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, deviceId) async =>
    ((await _get(ref, '/devices/$deviceId/remote-camera/media')) as List).cast<Map<String, dynamic>>());

/// Saves or shares a received photo or video through the system share sheet. A provider so tests can replace it.
final mediaSaverProvider = Provider<Future<void> Function(String fileName, List<int> bytes, String mime)>((ref) => (name, bytes, mime) async {
      await SharePlus.instance.share(ShareParams(
        files: [XFile.fromData(Uint8List.fromList(bytes), mimeType: mime, name: name)],
        fileNameOverrides: [name],
        subject: name,
      ));
    });

final usageProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, Range>((ref, r) async =>
    await _get(ref, '/children/${r.childId}/usage', {'from': r.from, 'to': r.to}) as Map<String, dynamic>);

/// Mobile data per app: {totalBytes, apps:[{packageName, label, bytes}]}.
final dataUsageProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, Range>((ref, r) async =>
    await _get(ref, '/children/${r.childId}/data-usage', {'from': r.from, 'to': r.to}) as Map<String, dynamic>);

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

/// The plans this family owner can buy and the one they have now.
final learnBillingProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) async => (await _get(ref, '/billing/learn')) as Map<String, dynamic>);
final billingProvider = FutureProvider.autoDispose<Map<String, dynamic>>((ref) async => (await _get(ref, '/billing')) as Map<String, dynamic>);

/// This parent's own complaints, newest first, with staff answers.
final complaintsProvider = FutureProvider.autoDispose<List<Map<String, dynamic>>>(
    (ref) async => ((await _get(ref, '/complaints')) as List).cast<Map<String, dynamic>>());

final notificationsProvider = FutureProvider<List<AppNotification>>((ref) async {
  ref.watch(authProvider.select((s) => s.status == AuthStatus.loggedIn));
  final list = await ref.watch(apiProvider).get('/notifications') as List;
  return list.map((n) => AppNotification.fromJson(n as Map<String, dynamic>)).toList();
});

final unreadCountProvider = Provider<int>((ref) => ref.watch(notificationsProvider).valueOrNull?.where((n) => !n.read).length ?? 0);

// ───────── home security cameras (the family's own, unrelated to a child's phone) ─────────
/// GET /families/:id/cameras: [{id, name, location, aiMonitoringEnabled, status, lastSeenAt}].
final camerasProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, familyId) async =>
    ((await _get(ref, '/families/$familyId/cameras')) as List).cast<Map<String, dynamic>>());

/// GET /cameras/:id/events: [{id, kind, confidence, note, reviewedAt, hasImage, createdAt}], newest first.
final cameraEventsProvider = FutureProvider.autoDispose.family<List<Map<String, dynamic>>, String>((ref, cameraId) async =>
    ((await _get(ref, '/cameras/$cameraId/events')) as List).cast<Map<String, dynamic>>());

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
