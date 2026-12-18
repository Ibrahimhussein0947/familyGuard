import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: 'Family dashboard',
        subtitle: (c) => '${c.name} · ${c.activeDevices.length} device${c.activeDevices.length == 1 ? '' : 's'}',
        actions: [IconButton(tooltip: 'Settings', icon: const Icon(Icons.settings_outlined), onPressed: () => context.push('/settings'))],
        onRefresh: (c) async {
          ref.invalidate(usageProvider);
          ref.invalidate(policyProvider(c.id));
          ref.invalidate(requestsProvider(c.id));
        },
        builder: (context, child) => _Dashboard(child: child),
      );
}

class _Dashboard extends ConsumerWidget {
  const _Dashboard({required this.child});
  final Child child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final today = DateTime.now();
    final week = (childId: child.id, from: isoDay(today.subtract(const Duration(days: 6))), to: isoDay(today));
    final usage = ref.watch(usageProvider(week));
    final policy = ref.watch(policyProvider(child.id)).valueOrNull;
    final restricted = ref.watch(restrictionsProvider(child.id)).valueOrNull ?? <String>{};
    final requests = ref.watch(requestsProvider(child.id)).valueOrNull ?? [];
    final pending = requests.where((r) => r.pending).toList();

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      if (child.activeDevices.isEmpty)
        SectionCard(
          title: 'No device paired yet',
          trailing: const StatusChip('Setup', ChipKind.warn, icon: Icons.phone_android),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('Pair ${child.name}\'s phone to start seeing screen time and apply limits.', style: TextStyle(color: context.fg.muted)),
            const SizedBox(height: 12),
            FilledButton(onPressed: () => context.push('/devices'), child: const Text('Pair a device')),
          ]),
        ),
      if (pending.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(
          onTap: () => context.push('/requests'),
          title: 'Time request waiting',
          trailing: const StatusChip('Needs you', ChipKind.warn, icon: Icons.notifications_active),
          child: Text('${child.name} asked for ${pending.first.minutes} more minutes${pending.first.reason == null ? '' : ': "${pending.first.reason}"'}'),
        ),
      ],
      const SizedBox(height: 12),
      usage.when(
        loading: () => const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => ErrorView(e, onRetry: () => ref.invalidate(usageProvider(week))),
        data: (u) => _UsageSection(child: child, usage: u, policy: policy, restrictedCount: restricted.length, today: today),
      ),
      const SizedBox(height: 12),
      Consumer(builder: (context, ref, _) {
        final n = ref.watch(safetyAttentionProvider(child.id));
        return SectionCard(
          onTap: () => context.push('/safety'),
          title: 'Safety',
          trailing: n > 0 ? StatusChip('$n to review', ChipKind.warn, icon: Icons.shield_outlined) : const Icon(Icons.chevron_right),
          child: Text('SOS alerts, safe zones, new apps, battery, browsing summary and trusted contacts.', style: TextStyle(color: context.fg.muted)),
        );
      }),
      const SizedBox(height: 12),
      SectionCard(
        onTap: () => context.push('/websites'),
        title: 'Websites',
        trailing: const Icon(Icons.chevron_right),
        child: Text('Block websites, or allow only the ones you choose.', style: TextStyle(color: context.fg.muted)),
      ),
      const SizedBox(height: 12),
      SectionCard(
        onTap: () => context.push('/location'),
        title: 'Location',
        trailing: const Icon(Icons.chevron_right),
        child: Text('See where ${child.name}\'s phone was last. Off by default.', style: TextStyle(color: context.fg.muted)),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: 'Devices',
        trailing: TextButton(onPressed: () => context.push('/devices'), child: const Text('Manage')),
        child: Column(children: [
          if (child.devices.isEmpty) Text('No devices', style: TextStyle(color: context.fg.muted)),
          for (final d in child.devices.where((d) => d.isActive))
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(children: [
                const Icon(Icons.phone_android),
                const SizedBox(width: 10),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(d.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                  Text('Seen ${ago(d.lastSeenAt)}', style: TextStyle(fontSize: 12, color: context.fg.muted)),
                ])),
                TierBadge(strong: d.isStrong),
              ]),
            ),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: 'Wellbeing',
        child: Text(
          'A wellbeing score and insights arrive with the AI engine in a later release. Until then this dashboard only shows measured usage: no scores or guesses.',
          style: TextStyle(color: context.fg.muted),
        ),
      ),
    ]);
  }
}

class _UsageSection extends StatelessWidget {
  const _UsageSection({required this.child, required this.usage, required this.policy, required this.restrictedCount, required this.today});
  final Child child;
  final Map<String, dynamic> usage;
  final Map<String, dynamic>? policy;
  final int restrictedCount;
  final DateTime today;

  @override
  Widget build(BuildContext context) {
    final days = {for (final d in usage['days'] as List) d['date'] as String: (d['totalMs'] as num).toDouble()};
    final series = [for (var i = 6; i >= 0; i--) days[isoDay(today.subtract(Duration(days: i)))] ?? 0.0];
    final labels = [for (var i = 6; i >= 0; i--) _weekday(today.subtract(Duration(days: i)))];
    final todayMs = series.last;

    int? limitMinutes;
    final limits = (policy?['limits'] as List?) ?? [];
    for (final l in limits) {
      if (l['scope'] == 'DEVICE' && l['enabled'] == true) {
        limitMinutes = (today.weekday >= 6 ? l['weekendMinutes'] : l['weekdayMinutes']) as int;
      }
    }
    final frac = (limitMinutes == null || limitMinutes == 0) ? 0.0 : todayMs / 60000 / limitMinutes;
    final apps = (usage['apps'] as List).take(3).toList();

    return Column(children: [
      SectionCard(
        child: Row(children: [
          UsageRing(fraction: frac, center: fmtMs(todayMs), caption: limitMinutes == null ? 'no limit set' : 'of ${fmtMinutes(limitMinutes)}'),
          const SizedBox(width: 16),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${child.name} · today', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
            const SizedBox(height: 4),
            Text(limitMinutes == null ? 'Set a daily limit in Schedules.' : (frac >= 1 ? 'Daily limit reached' : '${fmtMs(((limitMinutes * 60000) - todayMs).clamp(0, double.infinity))} left'),
                style: TextStyle(color: frac >= 1 ? context.fg.danger : context.fg.muted)),
            const SizedBox(height: 8),
            StatusChip('$restrictedCount app${restrictedCount == 1 ? '' : 's'} restricted', ChipKind.neutral, icon: Icons.block),
          ])),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(title: 'This week', child: MiniBars(values: series, labels: labels, highlight: 6, valueLabel: (v) => v == 0 ? '' : fmtMs(v))),
      const SizedBox(height: 12),
      SectionCard(
        title: 'Most used this week',
        child: apps.isEmpty
            ? Text('No usage reported yet. It appears after the child\'s phone syncs.', style: TextStyle(color: context.fg.muted))
            : Column(children: [
                for (final a in apps)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(children: [Expanded(child: Text(a['label'] as String)), Text(fmtMs(a['totalMs'] as num), style: TextStyle(color: context.fg.muted))]),
                  ),
              ]),
      ),
    ]);
  }

  static String _weekday(DateTime d) => const ['M', 'T', 'W', 'T', 'F', 'S', 'S'][d.weekday - 1];
}
