import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../safety/safety_screen.dart' show BatteryChip;
import '../../l10n/l10n.dart';

/// Lost or stolen phone. Every action here is deliberate and visible: the phone shows lost mode and rings out loud,
/// every guardian is notified, and the screen says plainly when something cannot be done (location sharing off,
/// phone offline) instead of pretending. Erasing only removes FamilyGuard's own data.
class FindScreen extends ConsumerStatefulWidget {
  const FindScreen({required this.deviceId, super.key});
  final String deviceId;
  @override
  ConsumerState<FindScreen> createState() => _FindScreenState();
}

class _FindScreenState extends ConsumerState<FindScreen> {
  final _poller = Poller(() {});
  late final Poller _p = Poller(() => ref.invalidate(findProvider(widget.deviceId)));

  @override
  void dispose() {
    _p.dispose();
    _poller.dispose();
    super.dispose();
  }

  bool _open(Map<String, dynamic>? c) => c != null && const {'PENDING', 'SENT', 'RECEIVED'}.contains(c['status']);

  Future<void> _call(Future<void> Function() f, {String? ok}) async {
    try {
      await f();
      ref.invalidate(findProvider(widget.deviceId));
      if (ok != null && mounted) showInfo(context, ok);
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(findProvider(widget.deviceId));
    final data = async.valueOrNull;
    // While a request to the phone is in flight, keep refreshing so "Queued" turns into "Answered" without a pull-to-refresh.
    _p.ensure(data != null && (_open(data['locate'] as Map<String, dynamic>?) || _open(data['ring'] as Map<String, dynamic>?) || _open((data['erase'] as Map?)?['command'] as Map<String, dynamic>?)), every: const Duration(seconds: 3));
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(data == null ? tr('Find this phone') : tr('Find {name}', {'name': (data['device'] as Map)['name']}))),
      body: AsyncBody<Map<String, dynamic>>(
        value: async,
        onRetry: () => ref.invalidate(findProvider(widget.deviceId)),
        builder: (d) => RefreshIndicator(
          onRefresh: () async => ref.invalidate(findProvider(widget.deviceId)),
          child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(16), children: [
            _StatusCard(d: d),
            const SizedBox(height: 12),
            _LocationCard(d: d),
            const SizedBox(height: 12),
            _Actions(d: d, deviceId: widget.deviceId, call: _call),
            const SizedBox(height: 12),
            _LostModeCard(d: d, deviceId: widget.deviceId, call: _call),
            const SizedBox(height: 12),
            _EraseCard(d: d, deviceId: widget.deviceId, call: _call),
          ]),
        ),
      ),
    );
  }
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({required this.d});
  final Map<String, dynamic> d;
  @override
  Widget build(BuildContext context) {
    final dev = d['device'] as Map<String, dynamic>;
    final online = dev['online'] as bool;
    return SectionCard(
      title: dev['name'] as String,
      trailing: online ? StatusChip(tr('Online'), ChipKind.ok, icon: Icons.cloud_done_outlined) : StatusChip(tr('Offline'), ChipKind.bad, icon: Icons.cloud_off),
      child: Wrap(spacing: 8, runSpacing: 6, crossAxisAlignment: WrapCrossAlignment.center, children: [
        Text(tr('Last seen {lastSeenAt}', {'lastSeenAt': ago(dev['lastSeenAt'] == null ? null : DateTime.parse(dev['lastSeenAt'] as String))}), style: TextStyle(color: context.fg.muted)),
        BatteryChip(percent: (dev['batteryPercent'] as num?)?.toInt(), charging: dev['batteryCharging'] as bool?),
      ]),
    );
  }
}

String _reason(String? r) => switch (r) {
      'LOW_BATTERY' => tr('Sent just before the battery ran low'),
      'SHUTDOWN' => tr('Sent as the phone was switched off'),
      'LOCATE' => tr('Sent when you asked for it'),
      'LOST_MODE' => tr('Sent while in lost mode'),
      _ => tr('Routine update'),
    };

class _LocationCard extends StatelessWidget {
  const _LocationCard({required this.d});
  final Map<String, dynamic> d;

  @override
  Widget build(BuildContext context) {
    final fix = d['lastFix'] as Map<String, dynamic>?;
    final canLocate = d['canLocate'] as bool;
    return SectionCard(
      icon: Icons.place_rounded, title: tr('Last known location'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (!canLocate)
          Container(
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: context.fg.warnBg, borderRadius: BorderRadius.circular(12)),
            child: Text(d['locationNote'] as String, style: TextStyle(color: context.fg.warn, fontSize: 13)),
          )
        else if (fix == null)
          Text(tr('No location has been reported by this phone yet.'), style: TextStyle(color: context.fg.muted))
        else ...[
          if (fix['zoneName'] != null) Text(tr('At {zone}', {'zone': fix['zoneName']}), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
          Text('${(fix['latitude'] as num).toStringAsFixed(5)}, ${(fix['longitude'] as num).toStringAsFixed(5)}${fix['accuracyM'] != null ? '  (±${(fix['accuracyM'] as num).round()} m)' : ''}'),
          const SizedBox(height: 4),
          Text(
            '${tr('Reported {when}', {'when': ago(DateTime.parse(fix['capturedAt'] as String))})}'
            '${fix['batteryPercent'] != null ? ' · ${tr('battery {pct}%', {'pct': fix['batteryPercent']})}' : ''}\n${_reason(fix['reason'] as String?)}',
            style: TextStyle(fontSize: 13, color: context.fg.muted),
          ),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            onPressed: () => launchUrl(Uri.parse('https://www.google.com/maps/search/?api=1&query=${fix['latitude']},${fix['longitude']}'), mode: LaunchMode.externalApplication),
            icon: const Icon(Icons.map_outlined), label: Text(tr('Open in Maps')),
          ),
          const SizedBox(height: 6),
          Text(tr('This is where the phone last reported, not necessarily where it is now.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
        ],
      ]),
    );
  }
}

/// Honest status for a request sent to the phone. "Done" only after the phone confirmed.
StatusChip? _cmdChip(Map<String, dynamic>? c, {required String done}) {
  if (c == null) return null;
  return switch (c['status']) {
    'PENDING' => StatusChip(tr('Queued'), ChipKind.info, icon: Icons.schedule),
    'SENT' => StatusChip(tr('Sent to the phone'), ChipKind.info, icon: Icons.send),
    'RECEIVED' => StatusChip(tr('Phone is working on it'), ChipKind.info, icon: Icons.inbox),
    'EXECUTED' => StatusChip(done, ChipKind.ok, icon: Icons.check_circle),
    'FAILED' => StatusChip(tr('Failed: {code}', {'code': c['failureCode'] ?? tr('unknown')}), ChipKind.bad, icon: Icons.error_outline),
    _ => c['failureCode'] == 'SUPERSEDED' ? StatusChip(tr('Replaced by a newer request'), ChipKind.neutral, icon: Icons.swap_horiz) : StatusChip(tr('No answer from the phone'), ChipKind.bad, icon: Icons.timer_off),
  };
}

typedef _Call = Future<void> Function(Future<void> Function() f, {String? ok});

class _Actions extends ConsumerWidget {
  const _Actions({required this.d, required this.deviceId, required this.call});
  final Map<String, dynamic> d;
  final String deviceId;
  final _Call call;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final canLocate = d['canLocate'] as bool;
    final locate = d['locate'] as Map<String, dynamic>?;
    final ring = d['ring'] as Map<String, dynamic>?;
    final lc = _cmdChip(locate, done: tr('Phone answered'));
    final rc = _cmdChip(ring, done: tr('Phone rang'));
    return SectionCard(
      icon: Icons.radar_rounded, title: tr('Find it'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(
            child: FilledButton.icon(
              onPressed: canLocate ? () => call(() async { await ref.read(apiProvider).post('/devices/$deviceId/find/locate'); }, ok: tr('Asked the phone for its location. It answers when it is online.')) : null,
              icon: const Icon(Icons.my_location), label: Text(tr('Locate now')),
            ),
          ),
          if (lc != null) ...[const SizedBox(width: 8), Flexible(child: lc)],
        ]),
        if (!canLocate) Padding(padding: const EdgeInsets.only(top: 4), child: Text(tr('Turn on lost mode below to ask the phone for its location.'), style: TextStyle(fontSize: 12, color: context.fg.muted))),
        const SizedBox(height: 10),
        Row(children: [
          Expanded(
            child: OutlinedButton.icon(
              onPressed: () => call(() async { await ref.read(apiProvider).post('/devices/$deviceId/find/ring', body: {'seconds': 30}); }, ok: tr('The phone will ring for 30 seconds, even on silent, once it is online.')),
              icon: const Icon(Icons.notifications_active_outlined), label: Text(tr('Ring for 30 s')),
            ),
          ),
          if (rc != null) ...[const SizedBox(width: 8), Flexible(child: rc)],
        ]),
        const SizedBox(height: 6),
        Text(tr('The phone shows that it is being rung. Both only work while the phone is switched on and online.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
      ]),
    );
  }
}

class _LostModeCard extends ConsumerWidget {
  const _LostModeCard({required this.d, required this.deviceId, required this.call});
  final Map<String, dynamic> d;
  final String deviceId;
  final _Call call;

  Future<void> _enable(BuildContext context, WidgetRef ref, Map<String, dynamic>? current) async {
    final msg = TextEditingController(text: (current?['message'] as String?) ?? tr('This phone is lost. Please call my parent.'));
    final phone = TextEditingController(text: (current?['contactPhone'] as String?) ?? '');
    final key = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(current == null ? tr('Turn on lost mode') : tr('Update lost mode')),
        content: SingleChildScrollView(child: Form(key: key, child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(tr('The phone will show this message on its screen and report its location while lost mode is on. Your child can see that lost mode is on. It ends by itself after 24 hours.'), style: TextStyle(fontSize: 13, color: context.fg.muted)),
          const SizedBox(height: 12),
          TextFormField(controller: msg, maxLength: 200, maxLines: 2, decoration: InputDecoration(labelText: tr('Message on the screen'))),
          TextFormField(
            controller: phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Phone number to call (optional)'), hintText: '+201001234567'),
            validator: (v) => (v == null || v.trim().isEmpty || RegExp(r'^\+[1-9]\d{6,14}$').hasMatch(v.replaceAll(' ', ''))) ? null : tr('Use the form +201001234567'),
          ),
        ]))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(current == null ? tr('Turn on') : tr('Save'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    await call(() async {
      await ref.read(apiProvider).put('/devices/$deviceId/lost-mode', body: {
        'enabled': true, 'message': msg.text.trim(), if (phone.text.trim().isNotEmpty) 'contactPhone': phone.text.replaceAll(' ', ''),
      });
    }, ok: tr('Lost mode is on. Every guardian was told.'));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lost = d['lostMode'] as Map<String, dynamic>?;
    final on = lost != null;
    final until = on ? DateTime.parse(lost['until'] as String).toLocal() : null;
    final hours = until == null ? 0 : (until.difference(DateTime.now()).inMinutes / 60).ceil().clamp(0, 24);
    return SectionCard(
      title: tr('Lost mode'),
      trailing: on ? const StatusChip('On', ChipKind.warn, icon: Icons.phonelink_lock) : StatusChip(tr('Off'), ChipKind.neutral),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (on) ...[
          if ((lost['message'] as String?)?.isNotEmpty ?? false) Text('"${lost['message']}"', style: const TextStyle(fontWeight: FontWeight.w600)),
          if (lost['contactPhone'] != null) Text(tr('Call: {contactPhone}', {'contactPhone': lost['contactPhone']})),
          const SizedBox(height: 4),
          Text(tr('Ends automatically in about {hours} h. While it is on, the phone reports its location even if sharing is off.', {'hours': hours}), style: TextStyle(fontSize: 13, color: context.fg.muted)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            OutlinedButton(onPressed: () => _enable(context, ref, lost), child: Text(tr('Edit or renew'))),
            TextButton(
              onPressed: () => call(() async { await ref.read(apiProvider).put('/devices/$deviceId/lost-mode', body: {'enabled': false}); }, ok: tr('Lost mode is off.')),
              child: Text(tr('Turn off')),
            ),
          ]),
        ] else ...[
          Text(tr('Use this if the phone is lost or stolen. The phone shows your message and reports where it is, even if location sharing is off. Your child can see it is on, and every guardian is notified.'), style: TextStyle(color: context.fg.muted)),
          const SizedBox(height: 8),
          FilledButton.tonalIcon(onPressed: () => _enable(context, ref, null), icon: const Icon(Icons.phonelink_lock), label: Text(tr('Turn on lost mode'))),
        ],
      ]),
    );
  }
}

class _EraseCard extends ConsumerWidget {
  const _EraseCard({required this.d, required this.deviceId, required this.call});
  final Map<String, dynamic> d;
  final String deviceId;
  final _Call call;

  Future<void> _erase(BuildContext context, WidgetRef ref) async {
    var understood = false;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setState) => AlertDialog(
        title: Text(tr('Erase FamilyGuard from this phone?')),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('FamilyGuard will erase its own data on the phone (limits, saved usage and sign-in) and unpair it the next time it connects. Your child\'s photos, messages and accounts are not touched, and this does not wipe the phone.')),
          const SizedBox(height: 8),
          Text(tr('After this the phone is no longer protected or monitored until you pair it again.')),
          CheckboxListTile(contentPadding: EdgeInsets.zero, value: understood, onChanged: (v) => setState(() => understood = v ?? false), title: Text(tr('I understand'))),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: ctx.fg.danger),
            onPressed: understood ? () => Navigator.pop(ctx, true) : null, child: Text(tr('Erase')),
          ),
        ],
      )),
    );
    if (ok != true || !context.mounted) return;
    await call(() async { await ref.read(apiProvider).post('/devices/$deviceId/erase', body: {'confirm': true}); }, ok: tr('Erase requested. It happens the next time the phone connects.'));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final erase = d['erase'] as Map<String, dynamic>?;
    final chip = _cmdChip(erase?['command'] as Map<String, dynamic>?, done: tr('Erased'));
    return SectionCard(
      icon: Icons.delete_sweep_rounded, title: tr('Erase FamilyGuard data'),
      trailing: chip,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (erase == null) ...[
          Text(tr('If the phone is stolen, ask FamilyGuard to erase its own data from it and unpair it. This does not touch your child\'s photos, messages or accounts.'), style: TextStyle(color: context.fg.muted)),
          const SizedBox(height: 8),
          OutlinedButton.icon(
            style: OutlinedButton.styleFrom(foregroundColor: context.fg.danger),
            onPressed: () => _erase(context, ref), icon: const Icon(Icons.delete_forever_outlined), label: Text(tr('Erase FamilyGuard data…')),
          ),
        ] else ...[
          Text(tr('Requested {requestedAt}. It happens the next time the phone connects. You can cancel until the phone starts.', {'requestedAt': ago(DateTime.parse(erase['requestedAt'] as String))}), style: TextStyle(color: context.fg.muted)),
          const SizedBox(height: 8),
          OutlinedButton(
            onPressed: () => call(() async { await ref.read(apiProvider).delete('/devices/$deviceId/erase'); }, ok: tr('Erase cancelled.')),
            child: Text(tr('Cancel the erase')),
          ),
        ],
      ]),
    );
  }
}
