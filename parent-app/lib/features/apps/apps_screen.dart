import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/app_icon.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

final _pkgRe = RegExp(r'^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$');

/// The daily time allowance already set for one app, in minutes, or null when there is none.
int? appAllowanceMinutes(List limits, String pkg) {
  for (final l in limits) {
    if (l is Map && l['scope'] == 'APP' && l['packageName'] == pkg && (l['enabled'] ?? true) == true) {
      return (l['weekdayMinutes'] as num).toInt();
    }
  }
  return null;
}

/// The full limits list to send after changing one app's allowance. Every other rule is kept exactly
/// as it is, because the server replaces the whole list. [minutes] null removes the app's allowance.
List<Map<String, dynamic>> limitsWithAppAllowance(List limits, String pkg, int? minutes) {
  final out = <Map<String, dynamic>>[];
  for (final l in limits) {
    if (l is! Map) continue;
    if (l['scope'] == 'APP' && l['packageName'] == pkg) continue;
    out.add({
      'scope': l['scope'],
      if (l['categoryKey'] != null) 'categoryKey': l['categoryKey'],
      if (l['packageName'] != null) 'packageName': l['packageName'],
      'weekdayMinutes': l['weekdayMinutes'],
      'weekendMinutes': l['weekendMinutes'],
      'enabled': l['enabled'] ?? true,
    });
  }
  if (minutes != null) {
    out.add({'scope': 'APP', 'packageName': pkg, 'weekdayMinutes': minutes, 'weekendMinutes': minutes, 'enabled': true});
  }
  return out;
}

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
      if ((r['commands'] as List).isEmpty && mounted) showInfo(context, r['note'] as String? ?? tr('Saved. It will apply when a device is paired.'));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy.remove(pkg));
    }
  }

  Future<void> _allow(Child child, String pkg) async {
    if (_busy.contains(pkg)) return;
    setState(() => _busy.add(pkg));
    try {
      await ref.read(apiProvider).post('/children/${child.id}/apps/allow', body: {'packageName': pkg});
      ref.invalidate(restrictionsProvider(child.id));
      ref.invalidate(commandsProvider(child.id));
      if (mounted) showInfo(context, tr('Allowed. The phone unlocks it at its next sync.'));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy.remove(pkg));
    }
  }

  Future<void> _setAllowance(Child child, AppEntry app, List limits) async {
    final current = appAllowanceMinutes(limits, app.packageName);
    final picked = await showModalBottomSheet<int>(
      context: context, showDragHandle: true, useRootNavigator: true,
      builder: (_) => _AllowanceSheet(label: app.label, current: current),
    );
    if (picked == null || !mounted) return; // dismissed
    final minutes = picked < 0 ? null : picked; // -1 means "remove the allowance"
    if (minutes == current) return;
    if (_busy.contains(app.packageName)) return;
    setState(() => _busy.add(app.packageName));
    try {
      final r = await ref.read(apiProvider).put('/children/${child.id}/limits',
          body: {'limits': limitsWithAppAllowance(limits, app.packageName, minutes)}) as Map<String, dynamic>;
      ref.invalidate(policyProvider(child.id));
      ref.invalidate(commandsProvider(child.id));
      if (mounted) {
        showInfo(context, (r['commands'] as List).isEmpty
            ? tr('Saved. It will apply when a device is paired.')
            : minutes == null ? tr('Allowance removed.') : tr('{label} is limited to {minutes} a day.', {'label': app.label, 'minutes': fmtMinutes(minutes)}));
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy.remove(app.packageName));
    }
  }

  @override
  Widget build(BuildContext context) => ChildPage(
        title: tr('Applications'),
        subtitle: (c) => c.activeDevices.isEmpty ? tr('No device paired') : c.activeDevices.map((d) => d.name).join(', '),
        onRefresh: (c) async {
          ref.invalidate(appsProvider(c.id));
          ref.invalidate(appIconsProvider(c.id));
          ref.invalidate(commandsProvider(c.id));
          ref.invalidate(restrictionsProvider(c.id));
          ref.invalidate(policyProvider(c.id));
        },
        builder: (context, child) => _body(context, child),
      );

  Widget _body(BuildContext context, Child child) {
    _watching = child.id;
    final apps = ref.watch(appsProvider(child.id));
    final blocked = ref.watch(restrictionsProvider(child.id)).valueOrNull ?? <String>{};
    final policy = ref.watch(policyProvider(child.id)).valueOrNull;
    final limits = (policy?['limits'] as List?) ?? const [];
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
              Container(padding: const EdgeInsets.all(7), decoration: BoxDecoration(color: context.fg.warnBg, borderRadius: BorderRadius.circular(10)), child: Icon(Icons.info_outline_rounded, size: 20, color: context.fg.warn)),
              const SizedBox(width: 10),
              Expanded(child: Text(tr('Some devices use Basic enforcement: a block covers the app with a screen but a determined child can bypass it. Strong enforcement needs the device set up in managed mode.'), style: TextStyle(color: context.fg.muted, fontSize: 13))),
            ]),
          ),
        ),
      SectionCard(
        icon: Icons.block_rounded,
        title: tr('Block an app by package name'),
        child: Row(children: [
          Expanded(child: TextField(controller: _pkg, decoration: const InputDecoration(hintText: 'com.example.app', isDense: true), autocorrect: false)),
          const SizedBox(width: 8),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(80, 48)),
            onPressed: () {
              final p = _pkg.text.trim();
              if (!_pkgRe.hasMatch(p)) { showInfo(context, tr('Enter a package name like com.example.app')); return; }
              _pkg.clear();
              _act(child, p, true);
            },
            child: Text(tr('Block')),
          ),
        ]),
      ),
      const SizedBox(height: 12),
      if (apps.isLoading) const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
      if (apps.hasError) ErrorView(apps.error!, onRetry: () => ref.invalidate(appsProvider(child.id))),
      if (!apps.isLoading && rows.isEmpty)
        EmptyState(icon: Icons.apps_rounded, title: tr('No apps yet'), message: tr('The app list appears after the child\'s phone syncs. You can still block an app above by its package name.')),
      for (final a in rows)
        Padding(
          padding: const EdgeInsets.only(bottom: 10),
          child: _AppRow(
            app: a, used: usedMs[a.packageName], desiredBlocked: blocked.contains(a.packageName), command: latest(a.packageName),
            busy: _busy.contains(a.packageName),
            allowance: appAllowanceMinutes(limits, a.packageName),
            canSetAllowance: policy != null,
            onAllowance: () => _setAllowance(child, a, limits),
            onToggle: () => _act(child, a.packageName, !blocked.contains(a.packageName)),
            onAllow: a.held && !blocked.contains(a.packageName) ? () => _allow(child, a.packageName) : null,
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
  const _AppRow({required this.app, required this.used, required this.desiredBlocked, required this.command, required this.busy, required this.allowance, required this.canSetAllowance, required this.onAllowance, required this.onToggle, required this.onDetails, this.onAllow});
  final AppEntry app;
  final num? used;
  final bool desiredBlocked, busy;
  final CommandView? command;
  final int? allowance;
  final bool canSetAllowance;
  final VoidCallback onAllowance, onToggle, onDetails;
  final VoidCallback? onAllow;

  @override
  Widget build(BuildContext context) => SectionCard(
        onTap: command == null ? null : onDetails,
        child: Row(children: [
          ChildAppIcon(packageName: app.packageName, label: app.label, size: 46),
          const SizedBox(width: 12),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(app.label, style: const TextStyle(fontWeight: FontWeight.w600), overflow: TextOverflow.ellipsis),
            Text([if (app.category != null) app.category!, if (used != null) tr('{used} today', {'used': fmtMs(used!)})].join(' · '),
                style: TextStyle(fontSize: 12, color: context.fg.muted)),
            const SizedBox(height: 6),
            commandChip(command, desiredBlocked: desiredBlocked),
            if (onAllow != null) ...[
              Text(tr('Waiting for your OK'), style: TextStyle(fontSize: 12, fontWeight: FontWeight.w600, color: context.fg.warn)),
              TextButton.icon(
                style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 36), alignment: Alignment.centerLeft),
                onPressed: busy ? null : onAllow,
                icon: const Icon(Icons.check_circle_outline_rounded, size: 18),
                label: Text(tr('Allow this app')),
              ),
            ],
            if (!desiredBlocked)
              TextButton.icon(
                style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(0, 36), alignment: Alignment.centerLeft),
                onPressed: canSetAllowance && !busy ? onAllowance : null,
                icon: const Icon(Icons.timer_outlined, size: 18),
                label: Text(allowance == null ? tr('Set daily time') : tr('Max {allowance} a day', {'allowance': fmtMinutes(allowance!)})),
              ),
          ])),
          const SizedBox(width: 8),
          desiredBlocked
              ? OutlinedButton(style: OutlinedButton.styleFrom(minimumSize: const Size(92, 44)), onPressed: busy ? null : onToggle, child: Text(tr('Unblock')))
              : FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(80, 44)), onPressed: busy ? null : onToggle, child: Text(tr('Block'))),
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
            body = Text(snap.error is ApiException ? (snap.error as ApiException).message : tr('Could not load details.'));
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
                  subtitle: Text('${l['source'] == 'DEVICE' ? tr('Reported by the device') : tr('Server')} · ${ago(DateTime.tryParse(l['at'] as String))}'),
                ),
              const SizedBox(height: 8),
              Text(tr('Only "Enforced" means the device applied the rule and checked it. "Sent" only means we handed it over.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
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

/// Picks a daily allowance for one app. Pops the minutes, or -1 to remove the allowance.
class _AllowanceSheet extends StatefulWidget {
  const _AllowanceSheet({required this.label, required this.current});
  final String label;
  final int? current;
  @override
  State<_AllowanceSheet> createState() => _AllowanceSheetState();
}

class _AllowanceSheetState extends State<_AllowanceSheet> {
  static const presets = [15, 30, 60, 90, 120, 180];
  late double custom = (widget.current ?? 60).clamp(5, 480).toDouble();

  @override
  Widget build(BuildContext context) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Daily time for {label}', {'label': widget.label}), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700)),
            const SizedBox(height: 4),
            Text(tr('How long this app can be used in one day. You do not pick the hours: it can be used any time until the allowance is used up. It resets at midnight on the phone.'),
                style: TextStyle(color: context.fg.muted, fontSize: 13)),
            const SizedBox(height: 14),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final m in presets)
                ChoiceChip(label: Text(fmtMinutes(m)), selected: widget.current == m, onSelected: (_) => Navigator.pop(context, m)),
            ]),
            const SizedBox(height: 14),
            Text(tr('Or choose: {custom}', {'custom': fmtMinutes(custom.round())}), style: const TextStyle(fontWeight: FontWeight.w600)),
            Slider(value: custom, min: 5, max: 480, divisions: 95, label: fmtMinutes(custom.round()), onChanged: (v) => setState(() => custom = v)),
            Row(children: [
              if (widget.current != null)
                TextButton(onPressed: () => Navigator.pop(context, -1), child: Text(tr('Remove limit'))),
              const Spacer(),
              FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(96, 48)), onPressed: () => Navigator.pop(context, custom.round()), child: Text(tr('Save'))),
            ]),
          ]),
        ),
      );
}
