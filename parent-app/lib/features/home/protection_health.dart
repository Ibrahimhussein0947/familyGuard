import 'package:flutter/material.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../state/models.dart';
import '../../widgets/common.dart';

enum HealthLevel { serious, warn, tip }

class HealthIssue {
  const HealthIssue(this.level, this.text, {this.route, this.action});
  final HealthLevel level;
  final String text;
  final String? route;
  final String? action;
}

String _since(Duration d) {
  if (d.inDays >= 2) return '${d.inDays} days';
  if (d.inHours >= 2) return '${d.inHours} hours';
  return '${d.inMinutes} minutes';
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
      out.add(HealthIssue(HealthLevel.warn, '${d.name} has not connected yet. Open FamilyGuard on that phone to finish setup.', route: '/devices', action: 'Devices'));
    } else {
      final gap = t.difference(seen);
      if (gap.inHours >= 24) {
        out.add(HealthIssue(HealthLevel.serious, '${d.name} has not connected for ${_since(gap)}. Limits may not be applying.', route: '/find/${d.id}', action: 'Find phone'));
      } else if (gap.inHours >= 2) {
        out.add(HealthIssue(HealthLevel.warn, '${d.name} has not connected for ${_since(gap)}.', route: '/find/${d.id}', action: 'Find phone'));
      }
    }
    if (d.removalProtection == 'NONE') {
      out.add(HealthIssue(HealthLevel.warn, '${child.name} can uninstall FamilyGuard from ${d.name} without asking.', route: '/devices', action: 'Devices'));
    }
    final b = d.batteryPercent;
    if (b != null && b <= 15 && d.batteryCharging != true) {
      out.add(HealthIssue(HealthLevel.warn, '${d.name} battery is at $b%.', route: '/find/${d.id}', action: 'Find phone'));
    }
    if (!d.isStrong) {
      out.add(HealthIssue(HealthLevel.tip, '${d.name} uses Basic enforcement: a determined child can get around a block.'));
    }
  }
  if (child.activeDevices.isEmpty) return const [];
  if (policy != null) {
    final limits = (policy['limits'] as List?) ?? const [];
    final bedtime = ((policy['schedules'] as List?) ?? const []).any((s) => s is Map && s['type'] == 'BEDTIME');
    if (limits.isEmpty && !bedtime) {
      out.add(const HealthIssue(HealthLevel.warn, 'No screen-time limit or bedtime is set yet.', route: '/schedules', action: 'Set limits'));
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
        title: 'Protection health',
        trailing: attention.isEmpty
            ? const StatusChip('All good', ChipKind.ok, icon: Icons.check_circle)
            : StatusChip('${attention.length} to review', attention.any((i) => i.level == HealthLevel.serious) ? ChipKind.bad : ChipKind.warn, icon: Icons.shield_outlined),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (attention.isEmpty)
            Text('${child.activeDevices.length == 1 ? 'The phone is' : 'Every phone is'} connected and protected. Nothing needs your attention.', style: TextStyle(color: context.fg.muted)),
          for (final i in attention)
            Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(i.level == HealthLevel.serious ? Icons.error_outline : Icons.warning_amber_rounded, size: 20, color: i.level == HealthLevel.serious ? context.fg.danger : context.fg.warn),
                const SizedBox(width: 8),
                Expanded(child: Text(i.text)),
                if (i.route != null) TextButton(onPressed: () => context.push(i.route!), child: Text(i.action ?? 'Open')),
              ]),
            ),
          for (final i in tips)
            Padding(padding: const EdgeInsets.only(top: 2), child: Text(i.text, style: TextStyle(fontSize: 12, color: context.fg.muted))),
        ]),
      ),
    );
  }
}
