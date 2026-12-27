import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

/// The family's own home security cameras - unrelated to a child's phone. FamilyGuard never sees a camera's stream
/// address or login: a small bridge program on the family's own network sends this server only a snapshot, and only
/// when the camera's own credential is used. A parent sets this up for cameras the family owns and everyone knows
/// about, the same way as any other home security camera.
class CamerasScreen extends ConsumerWidget {
  const CamerasScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final familyId = ref.watch(familyIdProvider);
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(tr('Cameras'))),
      body: familyId == null
          ? const Center(child: CircularProgressIndicator())
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(camerasProvider(familyId)),
              child: ListView(padding: const EdgeInsets.all(16), children: [
                Text(tr('Your own home security cameras - a porch camera, a baby monitor, anything on your network. Not your child\'s phone.'),
                    style: TextStyle(color: context.fg.muted)),
                const SizedBox(height: 12),
                AsyncBody<List<Map<String, dynamic>>>(
                  value: ref.watch(camerasProvider(familyId)),
                  onRetry: () => ref.invalidate(camerasProvider(familyId)),
                  builder: (cameras) => cameras.isEmpty
                      ? EmptyState(
                          icon: Icons.videocam_outlined, title: tr('No cameras yet'),
                          message: tr('Add a camera to see a bridge setup key you put into a small program on your own network.'),
                          action: FilledButton.icon(onPressed: () => _add(context, ref, familyId), icon: const Icon(Icons.add), label: Text(tr('Add a camera'))),
                        )
                      : Column(children: [
                          for (final c in cameras) ...[_CameraCard(camera: c, familyId: familyId), const SizedBox(height: 12)],
                          OutlinedButton.icon(onPressed: () => _add(context, ref, familyId), icon: const Icon(Icons.add), label: Text(tr('Add a camera'))),
                        ]),
                ),
              ]),
            ),
    );
  }

  Future<void> _add(BuildContext context, WidgetRef ref, String familyId) async {
    final nameCtl = TextEditingController();
    final locationCtl = TextEditingController();
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Add a camera')),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          TextField(controller: nameCtl, decoration: InputDecoration(labelText: tr('Name'), hintText: tr('e.g. Front porch'))),
          const SizedBox(height: 8),
          TextField(controller: locationCtl, decoration: InputDecoration(labelText: tr('Location (optional)'), hintText: tr('e.g. Front door'))),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          // the button follows the name as it is typed; the dialog does not rebuild by itself
          ValueListenableBuilder<TextEditingValue>(
            valueListenable: nameCtl,
            builder: (_, name, __) => FilledButton(onPressed: name.text.trim().isEmpty ? null : () => Navigator.pop(ctx, true), child: Text(tr('Add'))),
          ),
        ],
      ),
    );
    if (go != true || !context.mounted || nameCtl.text.trim().isEmpty) return;
    try {
      final r = await ref.read(apiProvider).post('/families/$familyId/cameras',
          body: {'name': nameCtl.text.trim(), if (locationCtl.text.trim().isNotEmpty) 'location': locationCtl.text.trim()}) as Map<String, dynamic>;
      ref.invalidate(camerasProvider(familyId));
      if (context.mounted) await _showSetupKey(context, r['camera']['name'] as String, r['connectToken'] as String);
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _showSetupKey(BuildContext context, String name, String connectToken) => showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (ctx) => AlertDialog(
          title: Text(tr('{name} added', {'name': name})),
          content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('This setup key is shown once. Put it into the bridge program on the computer or device next to the camera; it connects the camera to FamilyGuard. FamilyGuard never sees the camera\'s stream address or password.')),
            const SizedBox(height: 12),
            SelectableText(connectToken, style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
          ]),
          actions: [FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Done')))],
        ),
      );
}

class _CameraCard extends ConsumerWidget {
  const _CameraCard({required this.camera, required this.familyId});
  final Map<String, dynamic> camera;
  final String familyId;

  Future<void> _rotate(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Issue a new setup key?')),
        content: Text(tr('The current bridge will stop working until you put the new key into it.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Issue new key'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      final r = await ref.read(apiProvider).post('/cameras/${camera['id']}/rotate-credential') as Map<String, dynamic>;
      if (context.mounted) {
        await showDialog<void>(
          context: context, barrierDismissible: false,
          builder: (ctx) => AlertDialog(
            title: Text(tr('New setup key')),
            content: SelectableText(r['connectToken'] as String, style: const TextStyle(fontFamily: 'monospace', fontWeight: FontWeight.w700)),
            actions: [FilledButton(onPressed: () => Navigator.pop(ctx), child: Text(tr('Done')))],
          ),
        );
      }
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _remove(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Remove {name}?', {'name': camera['name'] as String})),
        content: Text(tr('Its snapshots and history are deleted. This cannot be undone.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(style: FilledButton.styleFrom(backgroundColor: ctx.fg.danger), onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Remove'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      await ref.read(apiProvider).delete('/cameras/${camera['id']}');
      ref.invalidate(camerasProvider(familyId));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _toggleAi(BuildContext context, WidgetRef ref, bool v) async {
    try {
      await ref.read(apiProvider).patch('/cameras/${camera['id']}', body: {'aiMonitoringEnabled': v});
      ref.invalidate(camerasProvider(familyId));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = camera['status'] as String;
    final (chipLabel, chipKind) = switch (status) {
      'ONLINE' => (tr('Online'), ChipKind.ok),
      'OFFLINE' => (tr('Offline'), ChipKind.bad),
      _ => (tr('Waiting for setup'), ChipKind.warn),
    };
    final lastSeen = camera['lastSeenAt'] as String?;
    return SectionCard(
      icon: Icons.videocam_rounded,
      title: camera['location'] != null ? '${camera['name']} · ${camera['location']}' : camera['name'] as String,
      trailing: StatusChip(chipLabel, chipKind, icon: Icons.videocam),
      onTap: () => context.push('/cameras/${camera['id']}'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(lastSeen == null ? tr('Never connected') : tr('Last seen {time}', {'time': ago(DateTime.parse(lastSeen))}), style: TextStyle(color: context.fg.muted)),
        const SizedBox(height: 8),
        SwitchListTile(
          contentPadding: EdgeInsets.zero, dense: true,
          title: Text(tr('AI alerts'), style: const TextStyle(fontSize: 14)),
          subtitle: Text(tr('Tell me when a person is seen'), style: const TextStyle(fontSize: 12)),
          value: camera['aiMonitoringEnabled'] as bool,
          onChanged: (v) => _toggleAi(context, ref, v),
        ),
        Wrap(spacing: 8, children: [
          TextButton.icon(onPressed: () => context.push('/cameras/${camera['id']}'), icon: const Icon(Icons.history, size: 18), label: Text(tr('History'))),
          TextButton.icon(onPressed: () => _rotate(context, ref), icon: const Icon(Icons.key, size: 18), label: Text(tr('New setup key'))),
          TextButton.icon(onPressed: () => _remove(context, ref), icon: Icon(Icons.delete_outline, size: 18, color: context.fg.danger), label: Text(tr('Remove'), style: TextStyle(color: context.fg.danger))),
        ]),
      ]),
    );
  }
}
