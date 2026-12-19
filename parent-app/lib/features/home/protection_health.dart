import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../state/models.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

enum HealthLevel { serious, warn, tip }

class HealthIssue {
  const HealthIssue(this.level, this.text, {this.route, this.action});
  final HealthLevel level;
  final String text;
  final String? route;
  final String? action;
}

String _since(Duration d) {
  if (d.inDays >= 2) return tr('{inDays} days', {'inDays': d.inDays});
  if (d.inHours >= 2) return tr('{inHours} hours', {'inHours': d.inHours});
  return tr('{inMinutes} minutes', {'inMinutes': d.inMinutes});
}

/// What a parent should look at, worked out only from facts the app already holds: when each phone last connected,
/// how strongly it can enforce, whether it can be uninstalled, its battery, and whether any limit or bedtime exists.
/// Nothing is guessed. A child with no paired phone is covered by the "Pair a device" card, so it returns nothing here.
List<HealthIssue> protectionIssues(Child child, Map<String, dynamic>? policy, {DateTime? now}) {
  final t = now ?? DateTime.now();
  final out = <HealthIssue>[];
  for (final d in child.activeDevices) {
    final seen = d.lastSeenAt;
    if (seen == null) {
      out.add(HealthIssue(HealthLevel.warn, tr('{d} has not connected yet. Open FamilyGuard on that phone to finish setup.', {'d': d.name}), route: '/devices', action: tr('Devices')));
    } else {
      final gap = t.difference(seen);
      if (gap.inHours >= 24) {
        out.add(HealthIssue(HealthLevel.serious, tr('{d} has not connected for {gap}. Limits may not be applying.', {'d': d.name, 'gap': _since(gap)}), route: '/find/${d.id}', action: tr('Find phone')));
      } else if (gap.inHours >= 2) {
        out.add(HealthIssue(HealthLevel.warn, tr('{d} has not connected for {gap}.', {'d': d.name, 'gap': _since(gap)}), route: '/find/${d.id}', action: tr('Find phone')));
      }
    }
    if (d.removalProtection == 'NONE') {
      out.add(HealthIssue(HealthLevel.warn, tr('{child} can uninstall FamilyGuard from {d} without asking.', {'child': child.name, 'd': d.name}), route: '/devices', action: tr('Devices')));
    }
    final b = d.batteryPercent;
    if (b != null && b <= 15 && d.batteryCharging != true) {
      out.add(HealthIssue(HealthLevel.warn, tr('{d} battery is at {b}%.', {'d': d.name, 'b': b}), route: '/find/${d.id}', action: tr('Find phone')));
    }
    if (!d.isStrong) {
      out.add(HealthIssue(HealthLevel.tip, tr('{d} uses Basic enforcement: a determined child can get around a block.', {'d': d.name})));
    }
  }
  if (child.activeDevices.isEmpty) return const [];
  if (policy != null) {
    final limits = (policy['limits'] as List?) ?? const [];
    final bedtime = ((policy['schedules'] as List?) ?? const []).any((s) => s is Map && s['type'] == 'BEDTIME');
    if (limits.isEmpty && !bedtime) {
      out.add(HealthIssue(HealthLevel.warn, tr('No screen-time limit or bedtime is set yet.'), route: '/schedules', action: tr('Set limits')));
    }
  }
  out.sort((a, b) => a.level.index.compareTo(b.level.index));
  return out;
}

class ProtectionHealthCard extends StatelessWidget {
  const ProtectionHealthCard({required this.child, required this.policy, super.key});
  final Child child;
  final Map<String, dynamic>? policy;

  @override
  Widget build(BuildContext context) {
    if (child.activeDevices.isEmpty) return const SizedBox.shrink();
    final issues = protectionIssues(child, policy);
    final attention = issues.where((i) => i.level != HealthLevel.tip).toList();
    final tips = issues.where((i) => i.level == HealthLevel.tip).toList();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        icon: Icons.health_and_safety_rounded, title: tr('Protection health'),
        trailing: attention.isEmpty
            ? StatusChip(tr('All good'), ChipKind.ok, icon: Icons.check_circle)
            : StatusChip(tr('{attention} to review', {'attention': attention.length}), attention.any((i) => i.level == HealthLevel.serious) ? ChipKind.bad : ChipKind.warn, icon: Icons.shield_outlined),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (attention.isEmpty)
            Text(child.activeDevices.length == 1 ? tr('The phone is connected and protected. Nothing needs your attention.') : tr('Every phone is connected and protected. Nothing needs your attention.'), style: TextStyle(color: context.fg.muted)),
          for (final i in attention)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(i.level == HealthLevel.serious ? Icons.error_outline : Icons.warning_amber_rounded, size: 20, color: i.level == HealthLevel.serious ? context.fg.danger : context.fg.warn),
                const SizedBox(width: 8),
                Expanded(child: Text(i.text)),
                if (i.route != null) TextButton(onPressed: () => context.push(i.route!), child: Text(i.action ?? tr('Open'))),
              ]),
            ),
          for (final i in tips)
            Padding(padding: const EdgeInsets.only(top: 2), child: Text(i.text, style: TextStyle(fontSize: 12, color: context.fg.muted))),
        ]),
      ),
    );
  }
}
