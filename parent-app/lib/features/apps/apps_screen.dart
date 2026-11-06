import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';

final _pkgRe = RegExp(r'^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$');

class AppsScreen extends ConsumerStatefulWidget {
  const AppsScreen({super.key});
  @override
  ConsumerState<AppsScreen> createState() => _AppsState();
}

class _AppsState extends ConsumerState<AppsScreen> {
  late final Poller _poller;
  final _pkg = TextEditingController();
  final _busy = <String>{};
  String? _watching;

  @override
  void initState() {
    super.initState();
    _poller = Poller(() {
      final id = _watching;
      if (id != null) ref.invalidate(commandsProvider(id));
    });
  }

  @override
  void dispose() {
    _poller.dispose();
    super.dispose();
  }

  Future<void> _act(Child child, String pkg, bool block) async {
    if (_busy.contains(pkg)) return; // double-tap protection; the server also de-duplicates
    setState(() => _busy.add(pkg));
    try {
      final key = '${block ? 'b' : 'u'}-$pkg-${DateTime.now().millisecondsSinceEpoch}';
      final r = await ref.read(apiProvider).post('/children/${child.id}/apps/${block ? 'block' : 'unblock'}',
          body: {'packageName': pkg}, headers: {'Idempotency-Key': key}) as Map<String, dynamic>;
      ref.invalidate(restrictionsProvider(child.id));
      ref.invalidate(commandsProvider(child.id));
      if ((r['commands'] as List).isEmpty && mounted) showInfo(context, r['note'] as String? ?? 'Saved. It will apply when a device is paired.');
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy.remove(pkg));
    }
  }

  @override
  Widget build(BuildContext context) => ChildPage(
        title: 'Applications',
        subtitle: (c) => c.activeDevices.isEmpty ? 'No device paired' : c.activeDevices.map((d) => d.name).join(', '),
        onRefresh: (c) async {
          ref.invalidate(appsProvider(c.id));
          ref.invalidate(commandsProvider(c.id));
          ref.invalidate(restrictionsProvider(c.id));
        },
        builder: (context, child) => _body(context, child),
      );

  Widget _body(BuildContext context, Child child) {
    _watching = child.id;
    final apps = ref.watch(appsProvider(child.id));
    final blocked = ref.watch(restrictionsProvider(child.id)).valueOrNull ?? <String>{};
    final commands = ref.watch(commandsProvider(child.id));
    final cmdList = commands.valueOrNull ?? [];
    _poller.ensure(cmdList.any((c) => c.isOpen));

    final today = todayIso();
    final usage = ref.watch(usageProvider((childId: child.id, from: today, to: today))).valueOrNull;
    final usedMs = {for (final a in (usage?['apps'] as List? ?? [])) a['packageName'] as String: (a['totalMs'] as num)};

    CommandView? latest(String pkg) {
      for (final c in cmdList) {
        if (c.isBlockKind && c.targetPackage == pkg && !(c.status == 'EXPIRED' && c.failureCode == 'SUPERSEDED')) return c;
      }
      return null;
    }

    // installed apps plus anything blocked/commanded that the device has not listed
    final listed = apps.valueOrNull ?? [];
    final known = {for (final a in listed) a.packageName};
    final extra = {...blocked, for (final c in cmdList) if (c.isBlockKind && c.targetPackage != null) c.targetPackage!}.difference(known);
    final rows = [...listed, for (final p in extra) AppEntry(packageName: p, label: p)];
    rows.sort((a, b) => (usedMs[b.packageName] ?? 0).compareTo(usedMs[a.packageName] ?? 0));

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (child.activeDevices.any((d) => !d.isStrong))
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: SectionCard(
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.info_outline, color: context.fg.warn),
              const SizedBox(width: 10),
              Expanded(child: Text('Some devices use Basic enforcement: a block covers the app with a screen but a determined child can bypass it. Strong enforcement needs the device set up in managed mode.', style: TextStyle(color: context.fg.muted, fontSize: 13))),
            ]),
          ),
        ),
      SectionCard(
        title: 'Block an app by package name',
        child: Row(children: [
          Expanded(child: TextField(controller: _pkg, decoration: const InputDecoration(hintText: 'com.example.app', isDense: true), autocorrect: false)),
          const SizedBox(width: 8),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(80, 48)),
            onPressed: () {
              final p = _pkg.text.trim();
              if (!_pkgRe.hasMatch(p)) { showInfo(context, 'Enter a package name like com.example.app'); return; }
              _pkg.clear();
              _act(child, p, true);
            },
            child: const Text('Block'),
          ),
        ]),
      ),
      const SizedBox(height: 12),
      if (apps.isLoading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
      if (apps.hasError) ErrorView(apps.error!, onRetry: () => ref.invalidate(appsProvider(child.id))),
      if (!apps.isLoading && rows.isEmpty)
        const EmptyState(icon: Icons.apps, title: 'No apps yet', message: 'The app list appears after the child\'s phone syncs. You can still block an app above by its package name.'),
      for (final a in rows)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: _AppRow(
            app: a, used: usedMs[a.packageName], desiredBlocked: blocked.contains(a.packageName), command: latest(a.packageName),
            busy: _busy.contains(a.packageName),
            onToggle: () => _act(child, a.packageName, !blocked.contains(a.packageName)),
            onDetails: () { final c = latest(a.packageName); if (c != null) _showTimeline(context, c); },
          ),
        ),
    ]);
  }

  void _showTimeline(BuildContext context, CommandView c) => showModalBottomSheet(
        context: context, showDragHandle: true, isScrollControlled: true,
        builder: (_) => _CommandTimeline(command: c),
      );
}

class _AppRow extends StatelessWidget {
  const _AppRow({required this.app, required this.used, required this.desiredBlocked, required this.command, required this.busy, required this.onToggle, required this.onDetails});
  final AppEntry app;
  final num? used;
  final bool desiredBlocked, busy;
  final CommandView? command;
  final VoidCallback onToggle, onDetails;

  @override
  Widget build(BuildContext context) => SectionCard(
        onTap: command == null ? null : onDetails,
        child: Row(children: [
          CircleAvatar(backgroundColor: context.fg.accentBg, child: Text(app.label.isEmpty ? '?' : app.label[0].toUpperCase())),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(app.label, style: const TextStyle(fontWeight: FontWeight.w600), overflow: TextOverflow.ellipsis),
            Text([if (app.category != null) app.category!, if (used != null) '${fmtMs(used!)} today'].join(' · '),
                style: TextStyle(fontSize: 12, color: context.fg.muted)),
            const SizedBox(height: 6),
            commandChip(command, desiredBlocked: desiredBlocked),
          ])),
          const SizedBox(width: 8),
          desiredBlocked
              ? OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(92, 44)), onPressed: busy ? null : onToggle, child: const Text('Unblock'))
              : FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(80, 44)), onPressed: busy ? null : onToggle, child: const Text('Block')),
        ]),
      );
}

class _CommandTimeline extends ConsumerWidget {
  const _CommandTimeline({required this.command});
  final CommandView command;

  @override
  Widget build(BuildContext context, WidgetRef ref) => FutureBuilder<dynamic>(
        future: ref.read(apiProvider).get('/commands/${command.id}'),
        builder: (context, snap) {
          Widget body;
          if (snap.hasError) {
            body = Text(snap.error is ApiException ? (snap.error as ApiException).message : 'Could not load details.');
          } else if (!snap.hasData) {
            body = const Center(child: CircularProgressIndicator());
          } else {
            final logs = (snap.data['logs'] as List);
            body = Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final l in logs)
                ListTile(
                  dense: true, contentPadding: EdgeInsets.zero,
                  leading: Icon(l['source'] == 'DEVICE' ? Icons.phone_android : Icons.cloud_outlined, size: 20),
                  title: Text('${l['status']}'),
                  subtitle: Text('${l['source'] == 'DEVICE' ? 'Reported by the device' : 'Server'} · ${ago(DateTime.tryParse(l['at'] as String))}'),
                ),
              const SizedBox(height: 8),
              Text('Only "Enforced" means the device applied the rule and checked it. "Sent" only means we handed it over.', style: TextStyle(fontSize: 12, color: context.fg.muted)),
            ]);
          }
          return Padding(
            padding: const EdgeInsets.fromLTRB(20, 0, 20, 28),
            child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(command.type.replaceAll('_', ' ').toLowerCase(), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
              Text(command.targetPackage ?? '', style: TextStyle(color: context.fg.muted)),
              const SizedBox(height: 12),
              body,
            ]),
          );
        },
      );
}
