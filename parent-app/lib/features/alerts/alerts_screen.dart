import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key});
  @override
  ConsumerState<AlertsScreen> createState() => _AlertsState();
}

class _AlertsState extends ConsumerState<AlertsScreen> {
  Timer? _t;
  @override
  void initState() {
    super.initState();
    // no push channel to the parent app yet (needs Firebase): refresh while this tab is open
    _t = Timer.periodic(const Duration(seconds: 15), (_) => ref.invalidate(notificationsProvider));
  }

  @override
  void dispose() {
    _t?.cancel();
    super.dispose();
  }

  /// Where tapping a safety alert goes: about one phone -> its Find screen (the phone is gone, so Devices), otherwise the Safety screen.
  String _safetyTarget(AppNotification a) {
    const aboutPhone = {'LOW_BATTERY', 'BACK_ONLINE', 'PROTECTION_STILL_OFF', 'PROTECTION_RESTORED', 'LOST_MODE_ON', 'LOST_MODE_CONFIRMED', 'LOST_MODE_OFF', 'LOST_MODE_OFF_CONFIRMED', 'LOST_MODE_ENDED', 'FIND_FAILED', 'FIND_UNANSWERED', 'ERASE_REQUESTED', 'ERASE_EXPIRED'};
    if (a.kind == 'LOCATION_CHECKIN') return '/location';
    if (a.kind == 'ERASED') return '/devices';
    if (aboutPhone.contains(a.kind)) return a.deviceId != null ? '/find/${a.deviceId}' : '/devices';
    return '/safety';
  }

  (IconData, ChipKind) _style(String type, [String? kind]) => type == 'SAFETY_ALERT'
      ? _safetyStyle(kind)
      : kind == 'REMOVAL_REQUEST'
      ? (Icons.delete_outline, ChipKind.warn)
      : kind == 'PROTECTION_LOST'
          ? (Icons.lock_open, ChipKind.bad)
          : _styleByType(type);

  (IconData, ChipKind) _safetyStyle(String? kind) => switch (kind) {
        'SOS' => (Icons.sos, ChipKind.bad),
        'LOST_MODE_ON' || 'LOST_MODE_CONFIRMED' => (Icons.phonelink_lock, ChipKind.warn),
        'LOST_MODE_OFF' || 'LOST_MODE_OFF_CONFIRMED' || 'LOST_MODE_ENDED' => (Icons.phonelink_erase, ChipKind.neutral),
        'FIND_FAILED' || 'FIND_UNANSWERED' => (Icons.search_off, ChipKind.bad),
        'ERASE_REQUESTED' || 'ERASE_EXPIRED' => (Icons.delete_sweep_outlined, ChipKind.warn),
        'ERASED' => (Icons.delete_forever_outlined, ChipKind.info),
        'LOCATION_CHECKIN' => (Icons.place_outlined, ChipKind.info),
        'ZONE_ENTER' => (Icons.home_outlined, ChipKind.ok),
        'ZONE_EXIT' => (Icons.directions_walk, ChipKind.info),
        'LOW_BATTERY' => (Icons.battery_alert, ChipKind.bad),
        'BACK_ONLINE' => (Icons.cloud_done_outlined, ChipKind.ok),
        'PROTECTION_STILL_OFF' => (Icons.lock_open, ChipKind.bad),
        'PROTECTION_RESTORED' => (Icons.lock, ChipKind.ok),
        'NEW_APP' => (Icons.new_releases_outlined, ChipKind.warn),
        'HEAVY_USAGE' => (Icons.trending_up, ChipKind.warn),
        _ => (Icons.shield_outlined, ChipKind.warn),
      };

  String _safetyLabel(String? kind) => switch (kind) {
        'SOS' => 'SOS',
        'LOST_MODE_ON' || 'LOST_MODE_CONFIRMED' => 'Lost mode',
        'LOST_MODE_OFF' || 'LOST_MODE_OFF_CONFIRMED' || 'LOST_MODE_ENDED' => 'Lost mode off',
        'FIND_FAILED' || 'FIND_UNANSWERED' => 'No answer',
        'ERASE_REQUESTED' || 'ERASE_EXPIRED' => 'Erase',
        'ERASED' => 'Erased',
        'LOCATION_CHECKIN' => 'Location',
        'ZONE_ENTER' => 'Arrived',
        'ZONE_EXIT' => 'Left',
        'LOW_BATTERY' => 'Battery',
        'BACK_ONLINE' => 'Online',
        'PROTECTION_STILL_OFF' => 'Still unprotected',
        'PROTECTION_RESTORED' => 'Protected',
        'NEW_APP' => 'New app',
        'HEAVY_USAGE' => 'Screen time',
        _ => 'Safety',
      };

  (IconData, ChipKind) _styleByType(String type) => switch (type) {
        'RESTRICTION_APPLIED' => (Icons.verified_user, ChipKind.ok),
        'RESTRICTION_FAILED' => (Icons.error_outline, ChipKind.bad),
        'TIME_REQUEST' => (Icons.access_time, ChipKind.warn),
        'DEVICE_DISCONNECTED' => (Icons.cloud_off, ChipKind.warn),
        'DEVICE_PAIRED' => (Icons.phone_android, ChipKind.info),
        'LIMIT_REACHED' => (Icons.timer_off, ChipKind.warn),
        'REPORT_READY' => (Icons.bar_chart, ChipKind.info),
        _ => (Icons.info_outline, ChipKind.neutral),
      };

  String _label(String type, [String? kind]) => type == 'SAFETY_ALERT'
      ? _safetyLabel(kind)
      : kind == 'REMOVAL_REQUEST'
      ? 'Removal request'
      : kind == 'PROTECTION_LOST'
          ? 'Protection off'
          : type == 'REPORT_READY'
          ? switch (kind) { 'DAILY' => 'Daily report', 'MONTHLY' => 'Monthly report', _ => 'Weekly report' }
          : _labelByType(type);

  String _labelByType(String type) => switch (type) {
        'RESTRICTION_APPLIED' => 'Enforced',
        'RESTRICTION_FAILED' => 'Failed',
        'TIME_REQUEST' => 'Request',
        'DEVICE_DISCONNECTED' => 'Offline',
        'DEVICE_PAIRED' => 'Paired',
        'LIMIT_REACHED' => 'Limit',
        'REPORT_READY' => 'Weekly report',
        _ => 'Info',
      };

  @override
  Widget build(BuildContext context) {
    final n = ref.watch(notificationsProvider);
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 72,
        title: const Text('Alerts', style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
        actions: [
          TextButton(
            onPressed: () async {
              await ref.read(apiProvider).post('/notifications/read-all');
              ref.invalidate(notificationsProvider);
            },
            child: const Text('Mark all read', style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async => ref.invalidate(notificationsProvider),
        child: n.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ErrorView(e, onRetry: () => ref.invalidate(notificationsProvider)),
          data: (list) => list.isEmpty
              ? ListView(children: const [SizedBox(height: 80), EmptyState(icon: Icons.notifications_none, title: 'Nothing yet', message: 'You will see time requests, confirmed restrictions and device problems here.')])
              : ListView.separated(
                  padding: const EdgeInsets.all(16), itemCount: list.length, separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (context, i) {
                    final a = list[i];
                    final (icon, kind) = _style(a.type, a.kind);
                    return SectionCard(
                      onTap: () async {
                        if (!a.read) {
                          await ref.read(apiProvider).post('/notifications/${a.id}/read');
                          ref.invalidate(notificationsProvider);
                        }
                        if (a.type == 'TIME_REQUEST' && context.mounted) context.push('/requests');
                        if (a.type == 'DEVICE_DISCONNECTED' && a.deviceId != null && context.mounted) context.push('/find/${a.deviceId}');
                        if ((a.kind == 'REMOVAL_REQUEST' || a.kind == 'PROTECTION_LOST') && context.mounted) {
                          if (a.childId != null) ref.read(selectedChildIdProvider.notifier).state = a.childId;
                          context.push('/devices');
                        }
                        if (a.type == 'SAFETY_ALERT' && context.mounted) {
                          if (a.childId != null) ref.read(selectedChildIdProvider.notifier).state = a.childId;
                          context.push(_safetyTarget(a));
                        }
                        if (a.type == 'REPORT_READY' && context.mounted) {
                          if (a.childId != null) ref.read(selectedChildIdProvider.notifier).state = a.childId;
                          context.go('/reports');
                        }
                      },
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Row(children: [
                            StatusChip(_label(a.type, a.kind), kind, icon: icon),
                            const Spacer(),
                            Text(ago(a.createdAt), style: TextStyle(fontSize: 12, color: context.fg.muted)),
                          ]),
                          const SizedBox(height: 8),
                          Text(a.title, style: TextStyle(fontWeight: a.read ? FontWeight.w500 : FontWeight.w800)),
                          Text(a.body, style: TextStyle(color: context.fg.muted)),
                        ])),
                        if (!a.read) Padding(padding: const EdgeInsets.only(left: 8, top: 4), child: Icon(Icons.circle, size: 10, color: Theme.of(context).colorScheme.primary, semanticLabel: 'Unread')),
                      ]),
                    );
                  },
                ),
        ),
      ),
    );
  }
}

class RequestsScreen extends ConsumerWidget {
  const RequestsScreen({super.key});

  Future<void> _decide(BuildContext context, WidgetRef ref, Child child, TimeRequest r, bool approve, {int? minutes}) async {
    try {
      await ref.read(apiProvider).post('/time-requests/${r.id}/decision', body: {'approve': approve, 'grantedMinutes': ?minutes});
      ref.invalidate(requestsProvider(child.id));
      ref.invalidate(commandsProvider(child.id));
      if (context.mounted) showInfo(context, approve ? '${minutes ?? r.minutes} minutes granted' : 'Request declined');
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final child = ref.watch(currentChildProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Time requests')),
      body: child == null
          ? const EmptyState(icon: Icons.child_care, title: 'No child selected', message: 'Add a child first.')
          : AsyncBody<List<TimeRequest>>(
              value: ref.watch(requestsProvider(child.id)), onRetry: () => ref.invalidate(requestsProvider(child.id)),
              builder: (list) => list.isEmpty
                  ? const EmptyState(icon: Icons.access_time, title: 'No requests', message: 'When your child asks for more time it shows up here.')
                  : ListView(padding: const EdgeInsets.all(16), children: [
                      for (final r in list)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: SectionCard(
                            title: '${child.name} asked for ${r.minutes} min',
                            trailing: StatusChip(r.status.toLowerCase(), r.pending ? ChipKind.warn : (r.status == 'APPROVED' ? ChipKind.ok : ChipKind.neutral)),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              if (r.reason != null) Text('"${r.reason}"'),
                              Text(ago(r.createdAt), style: TextStyle(fontSize: 12, color: context.fg.muted)),
                              if (r.pending) ...[
                                const SizedBox(height: 12),
                                FilledButton(onPressed: () => _decide(context, ref, child, r, true), child: Text('Approve ${r.minutes} min')),
                                if (r.minutes > 15) ...[
                                  const SizedBox(height: 8),
                                  OutlinedButton(onPressed: () => _decide(context, ref, child, r, true, minutes: 15), child: const Text('Give 15 min instead')),
                                ],
                                const SizedBox(height: 8),
                                TextButton(onPressed: () => _decide(context, ref, child, r, false), child: const Text('Decline')),
                              ] else if (r.granted != null && r.status == 'APPROVED')
                                Text('Granted ${r.granted} min', style: TextStyle(color: context.fg.ok)),
                            ]),
                          ),
                        ),
                    ]),
            ),
    );
  }
}
