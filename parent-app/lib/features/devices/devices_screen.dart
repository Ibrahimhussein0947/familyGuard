import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:qr_flutter/qr_flutter.dart';

import '../../core/config.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../safety/safety_screen.dart' show BatteryChip;
import 'removal_pin_card.dart';
import '../../widgets/common.dart';
import '../../widgets/pending_releases.dart';
import '../../l10n/l10n.dart';

class DevicesScreen extends ConsumerWidget {
  const DevicesScreen({super.key});

  Future<void> _pair(BuildContext context, WidgetRef ref, Child child) async {
    var consent = false;
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, set) => AlertDialog(
          title: Text(tr('Pair {child}\'s phone', {'child': child.name})),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('FamilyGuard will be visible on the phone. Your child will see exactly what is monitored and must accept it before the phone connects.')),
            const SizedBox(height: 12),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading, value: consent,
              onChanged: (v) => set(() => consent = v ?? false),
              title: Text(tr('I am authorised to supervise this device and I have told {child}.', {'child': child.name})),
            ),
          ]),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
            FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(120, 44)), onPressed: consent ? () => Navigator.pop(ctx, true) : null, child: Text(tr('Create code'))),
          ],
        ),
      ),
    );
    if (go != true || !context.mounted) return;
    try {
      final r = await ref.read(apiProvider).post('/children/${child.id}/pairings', body: {'guardianConsent': true, 'policyVersion': policyVersion}) as Map<String, dynamic>;
      if (!context.mounted) return;
      await showDialog<void>(context: context, barrierDismissible: false, builder: (_) => _CodeDialog(code: r['code'] as String, expiresAt: DateTime.parse(r['expiresAt'] as String)));
      ref.invalidate(familiesProvider);
      ref.invalidate(devicesProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _unpair(BuildContext context, WidgetRef ref, Child child, DeviceInfo d) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Allow removing FamilyGuard from {d}?', {'d': d.name})),
        content: Text(tr('The phone stops being monitored, every restriction and the removal protection are lifted, and your child can then uninstall the app. This cannot be undone; you can pair again with a new code.')),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Keep protection on'))), FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(100, 44)), onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Allow removal')))],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      await ref.read(apiProvider).delete('/devices/${d.id}');
      ref.invalidate(familiesProvider);
      ref.invalidate(devicesProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final child = ref.watch(currentChildProvider);
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(child == null ? tr('Devices') : tr('{child}\'s devices', {'child': child.name}))),
      body: child == null
          ? EmptyState(icon: Icons.child_care, title: tr('Add a child first'), message: tr('Devices are paired to a child profile.'), action: FilledButton(onPressed: () => showAddChildDialog(context, ref), child: Text(tr('Add a child'))))
          : AsyncBody<List<DeviceInfo>>(
              value: ref.watch(devicesProvider(child.id)), onRetry: () => ref.invalidate(devicesProvider(child.id)),
              builder: (devices) => ListView(padding: const EdgeInsets.all(16), children: [
                const ChildSwitcher(),
                const PendingReleases(),
                if (devices.any((d) => d.isActive)) RemovalPinCard(child: child),
                for (final d in devices)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: SectionCard(
                      icon: Icons.phone_android_rounded, title: d.name,
                      trailing: StatusChip(d.status == 'ACTIVE' ? tr('Active') : d.status.toLowerCase(), d.status == 'ACTIVE' ? ChipKind.ok : ChipKind.neutral),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(tr('Last seen {lastSeenAt} · last sync {lastSyncAt}', {'lastSeenAt': ago(d.lastSeenAt), 'lastSyncAt': ago(d.lastSyncAt)}), style: TextStyle(color: context.fg.muted)),
                        const SizedBox(height: 8),
                        Wrap(spacing: 8, runSpacing: 6, children: [TierBadge(strong: d.isStrong), if (d.isActive) RemovalBadge(level: d.removalProtection), if (d.isActive) BatteryChip(percent: d.batteryPercent, charging: d.batteryCharging)]),
                        if (d.isActive && d.removalProtection != 'LOCKED') ...[
                          const SizedBox(height: 8),
                          Text(
                            d.removalProtection == 'ADMIN'
                                ? tr('Your child can still remove the app by switching admin off in Settings. You are alerted the moment that happens. For a real lock, set the phone up in managed mode.')
                                : tr('Ask {child} to turn on Removal protection in the FamilyGuard app. For a real lock, set the phone up in managed mode.', {'child': child.name}),
                            style: TextStyle(fontSize: 12, color: context.fg.muted),
                          ),
                        ],
                        if (d.isActive && d.removalProtection != 'LOCKED') ...[
                          const SizedBox(height: 6),
                          Text(
                            d.uninstallGuard ? tr('Uninstall guard is on.') : tr('Uninstall guard is off. Ask {child} to turn it on in the FamilyGuard app.', {'child': child.name}),
                            style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: d.uninstallGuard ? null : context.fg.danger),
                          ),
                        ],
                        if (d.isActive)
                          Wrap(alignment: WrapAlignment.end, spacing: 4, children: [
                            TextButton.icon(onPressed: () => context.push('/find/${d.id}'), icon: const Icon(Icons.search), label: Text(tr('Find this phone'))),
                            TextButton.icon(onPressed: () => context.push('/remote-camera/${d.id}'), icon: const Icon(Icons.photo_camera_outlined), label: Text(tr('Remote camera'))),
                            TextButton(onPressed: () => _unpair(context, ref, child, d), child: Text(tr('Allow removal'), style: TextStyle(color: context.fg.danger))),
                          ]),
                      ]),
                    ),
                  ),
                if (devices.isEmpty) EmptyState(icon: Icons.phone_android, title: tr('No devices yet'), message: tr('Create a pairing code and enter it in the FamilyGuard child app on their phone.')),
                const SizedBox(height: 8),
                FilledButton.icon(onPressed: () => _pair(context, ref, child), icon: const Icon(Icons.add), label: Text(tr('Pair a new device'))),
              ]),
            ),
    );
  }
}

class _CodeDialog extends StatefulWidget {
  const _CodeDialog({required this.code, required this.expiresAt});
  final String code;
  final DateTime expiresAt;
  @override
  State<_CodeDialog> createState() => _CodeDialogState();
}

class _CodeDialogState extends State<_CodeDialog> {
  late Timer _t;
  Duration left = Duration.zero;

  @override
  void initState() {
    super.initState();
    _tick();
    _t = Timer.periodic(const Duration(seconds: 1), (_) => _tick());
  }

  void _tick() => setState(() => left = widget.expiresAt.difference(DateTime.now()));

  @override
  void dispose() {
    _t.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final expired = left.isNegative;
    final mm = left.inMinutes.remainder(60).toString().padLeft(2, '0');
    final ss = left.inSeconds.remainder(60).toString().padLeft(2, '0');
    return AlertDialog(
      title: Text(tr('Enter this code on the phone')),
      content: SingleChildScrollView(child: Column(mainAxisSize: MainAxisSize.min, children: [
        Semantics(label: tr('Pairing code {join}', {'join': widget.code.split('').join(' ')}), child: Text('${widget.code.substring(0, 3)} ${widget.code.substring(3)}', style: const TextStyle(fontSize: 40, letterSpacing: 6, fontWeight: FontWeight.w800))),
        const SizedBox(height: 12),
        if (!expired) ...[
          // Same short-lived, single-use code as above, as a QR for the child app's scanner. Always black on white so it scans in dark mode.
          Semantics(
            label: tr('QR code with the same pairing code'),
            child: Container(
              padding: const EdgeInsets.all(8),
              decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(8)),
              child: QrImageView(data: 'familyguard://pair?code=${widget.code}', size: 176, backgroundColor: Colors.white, errorCorrectionLevel: QrErrorCorrectLevel.M),
            ),
          ),
          const SizedBox(height: 6),
          Text(tr('Or scan this QR code in the child app'), style: TextStyle(color: context.fg.muted, fontSize: 13)),
        ],
        const SizedBox(height: 8),
        Text(expired ? tr('Expired. Close and create a new code.') : tr('Expires in {mm}:{ss} · works once', {'mm': mm, 'ss': ss}), style: TextStyle(color: expired ? context.fg.danger : context.fg.muted)),
      ])),
      actions: [FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(100, 44)), onPressed: () => Navigator.pop(context), child: Text(tr('Done')))],
    );
  }
}
