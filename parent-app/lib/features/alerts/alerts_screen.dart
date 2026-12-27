import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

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
    // phone alerts need a Firebase build (core/push.dart), so also refresh while this tab is open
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
    const camera = {'REMOTE_MEDIA', 'REMOTE_CAMERA_FAILED', 'REMOTE_CAMERA_UNANSWERED', 'REMOTE_CAMERA_REQUESTED', 'REMOTE_CAMERA_OFF'};
    if (const {'UNKNOWN_CALLER', 'CALL_LOG_OFF'}.contains(a.kind)) return '/calls';
    if (camera.contains(a.kind)) return a.deviceId != null ? '/remote-camera/${a.deviceId}' : '/devices';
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
        'WEB_BLOCKED' => (Icons.shield_rounded, ChipKind.warn),
        'REMOTE_MEDIA' => (Icons.photo_camera_outlined, ChipKind.info),
        'REMOTE_CAMERA_REQUESTED' => (Icons.camera_alt_outlined, ChipKind.info),
        'REMOTE_CAMERA_FAILED' || 'REMOTE_CAMERA_UNANSWERED' => (Icons.no_photography_outlined, ChipKind.bad),
        'REMOTE_CAMERA_OFF' => (Icons.no_photography_outlined, ChipKind.warn),
        'UNKNOWN_CALLER' => (Icons.phone_missed_outlined, ChipKind.warn),
        'CALL_LOG_OFF' => (Icons.phone_disabled_outlined, ChipKind.warn),
        _ => (Icons.shield_outlined, ChipKind.warn),
      };

  String _safetyLabel(String? kind) => switch (kind) {
        'SOS' => 'SOS',
        'LOST_MODE_ON' || 'LOST_MODE_CONFIRMED' => tr('Lost mode'),
        'LOST_MODE_OFF' || 'LOST_MODE_OFF_CONFIRMED' || 'LOST_MODE_ENDED' => tr('Lost mode off'),
        'FIND_FAILED' || 'FIND_UNANSWERED' => tr('No answer'),
        'ERASE_REQUESTED' || 'ERASE_EXPIRED' => tr('Erase'),
        'ERASED' => tr('Erased'),
        'LOCATION_CHECKIN' => tr('Location'),
        'ZONE_ENTER' => tr('Arrived'),
        'ZONE_EXIT' => tr('Left'),
        'LOW_BATTERY' => tr('Battery'),
        'BACK_ONLINE' => tr('Online'),
        'PROTECTION_STILL_OFF' => tr('Still unprotected'),
        'PROTECTION_RESTORED' => tr('Protected'),
        'NEW_APP' => tr('New app'),
        'HEAVY_USAGE' => tr('Screen time'),
        'WEB_BLOCKED' => tr('Website blocked'),
        'UNKNOWN_CALLER' || 'CALL_LOG_OFF' => tr('Calls'),
        'REMOTE_MEDIA' || 'REMOTE_CAMERA_REQUESTED' || 'REMOTE_CAMERA_FAILED' || 'REMOTE_CAMERA_UNANSWERED' || 'REMOTE_CAMERA_OFF' => tr('Remote camera'),
        _ => tr('Safety'),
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
      ? tr('Removal request')
      : kind == 'PROTECTION_LOST'
          ? tr('Protection off')
          : type == 'REPORT_READY'
          ? switch (kind) { 'LEARNING' || 'LEARNING_GOAL' => tr('Learning'), 'DAILY' => tr('Daily report'), 'MONTHLY' => tr('Monthly report'), _ => tr('Weekly report') }
          : _labelByType(type);

  String _labelByType(String type) => switch (type) {
        'RESTRICTION_APPLIED' => tr('Enforced'),
        'RESTRICTION_FAILED' => tr('Failed'),
        'TIME_REQUEST' => tr('Request'),
        'DEVICE_DISCONNECTED' => tr('Offline'),
        'DEVICE_PAIRED' => tr('Paired'),
        'LIMIT_REACHED' => tr('Limit'),
        'REPORT_READY' => tr('Weekly report'),
        _ => tr('Info'),
      };

  @override
  Widget build(BuildContext context) {
    final n = ref.watch(notificationsProvider);
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 72,
        flexibleSpace: const BarBackground(),
        title: Text(tr('Alerts'), style: TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
        actions: [
          TextButton(
            onPressed: () async {
              await ref.read(apiProvider).post('/notifications/read-all');
              ref.invalidate(notificationsProvider);
            },
            child: Text(tr('Mark all read'), style: TextStyle(color: Colors.white)),
          ),
        ],
      ),
      body: RefreshIndicator(
        onRefresh: () async => ref.invalidate(notificationsProvider),
        child: n.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (e, _) => ErrorView(e, onRetry: () => ref.invalidate(notificationsProvider)),
          data: (list) => list.isEmpty
              ? ListView(children: [SizedBox(height: 80), EmptyState(icon: Icons.notifications_none_rounded, title: tr('Nothing yet'), message: tr('You will see time requests, confirmed restrictions and device problems here.'))])
              : ListView.separated(
                  padding: const EdgeInsets.all(16), itemCount: list.length, separatorBuilder: (_, __) => const SizedBox(height: 10),
                  itemBuilder: (context, i) {
                    final a = list[i];
                    final (icon, kind) = _style(a.type, a.kind);
                    return Reveal(
                      index: i,
                      child: SectionCard(
                      highlight: !a.read,
                      onTap: () async {
                        if (!a.read) {
                          await ref.read(apiProvider).post('/notifications/${a.id}/read');
                          ref.invalidate(notificationsProvider);
                        }
                        if (a.type == 'TIME_REQUEST' && context.mounted) context.push('/requests');
                        if (a.kind == 'LEARN_REQUEST' && context.mounted) context.push('/plan');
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
                          if (a.kind == 'LEARNING' || a.kind == 'LEARNING_GOAL') {
                            context.push('/learning');
                          } else {
                            context.go('/reports');
                          }
                        }
                      },
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        _AlertAvatar(icon: icon, kind: kind),
                        const SizedBox(width: 12),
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
                        if (!a.read) Padding(padding: const EdgeInsets.only(left: 8, top: 4), child: Icon(Icons.circle, size: 10, color: Theme.of(context).colorScheme.primary, semanticLabel: tr('Unread'))),
                      ]),
                    ));
                  },
                ),
        ),
      ),
    );
  }
}

/// Round coloured icon at the start of an alert, in the same colour family as its status chip.
class _AlertAvatar extends StatelessWidget {
  const _AlertAvatar({required this.icon, required this.kind});
  final IconData icon;
  final ChipKind kind;
  @override
  Widget build(BuildContext context) {
    final fg = context.fg;
    final (bg, color) = switch (kind) {
      ChipKind.ok => (fg.okBg, fg.ok),
      ChipKind.warn => (fg.warnBg, fg.warn),
      ChipKind.bad => (fg.dangerBg, fg.danger),
      ChipKind.neutral => (fg.border, fg.muted),
      ChipKind.info => (fg.accentBg, Theme.of(context).colorScheme.primary),
    };
    return Container(
      width: 46, height: 46,
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(16)),
      child: Icon(icon, size: 24, color: color),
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
      if (context.mounted) showInfo(context, approve ? tr('{minutes} minutes granted', {'minutes': minutes ?? r.minutes}) : tr('Request declined'));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final child = ref.watch(currentChildProvider);
    return Scaffold(
      appBar: AppBar(title: Text(tr('Time requests'))),
      body: child == null
          ? EmptyState(icon: Icons.child_care, title: tr('No child selected'), message: tr('Add a child first.'))
          : AsyncBody<List<TimeRequest>>(
              value: ref.watch(requestsProvider(child.id)), onRetry: () => ref.invalidate(requestsProvider(child.id)),
              builder: (list) => list.isEmpty
                  ? EmptyState(icon: Icons.access_time, title: tr('No requests'), message: tr('When your child asks for more time it shows up here.'))
                  : ListView(padding: const EdgeInsets.all(16), children: [
                      for (final r in list)
                        Padding(
                          padding: const EdgeInsets.only(bottom: 12),
                          child: SectionCard(
                            icon: Icons.timer_rounded,
                            title: tr('{child} asked for {minutes} min', {'child': child.name, 'minutes': r.minutes}),
                            trailing: StatusChip(r.status.toLowerCase(), r.pending ? ChipKind.warn : (r.status == 'APPROVED' ? ChipKind.ok : ChipKind.neutral)),
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              if (r.reason != null) Text('"${r.reason}"'),
                              Text(ago(r.createdAt), style: TextStyle(fontSize: 12, color: context.fg.muted)),
                              if (r.pending) ...[
                                const SizedBox(height: 12),
                                FilledButton(onPressed: () => _decide(context, ref, child, r, true), child: Text(tr('Approve {minutes} min', {'minutes': r.minutes}))),
                                if (r.minutes > 15) ...[
                                  const SizedBox(height: 8),
                                  OutlinedButton(onPressed: () => _decide(context, ref, child, r, true, minutes: 15), child: Text(tr('Give 15 min instead'))),
                                ],
                                const SizedBox(height: 8),
                                TextButton(onPressed: () => _decide(context, ref, child, r, false), child: Text(tr('Decline'))),
                              ] else if (r.granted != null && r.status == 'APPROVED')
                                Text(tr('Granted {granted} min', {'granted': r.granted}), style: TextStyle(color: context.fg.ok)),
                            ]),
                          ),
                        ),
                    ]),
            ),
    );
  }
}
