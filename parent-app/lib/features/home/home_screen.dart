import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/app_icon.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import '../../widgets/pending_releases.dart';
import '../ai/ai_summary_card.dart';
import 'protection_health.dart';
import 'unlock_card.dart';
import '../../l10n/l10n.dart';

class HomeScreen extends ConsumerWidget {
  const HomeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: tr('Family dashboard'),
        subtitle: (c) => '${c.name} · ${c.activeDevices.length == 1 ? tr('1 device') : tr('{n} devices', {'n': c.activeDevices.length})}',
        actions: [IconButton(tooltip: tr('Settings'), icon: const Icon(Icons.settings_outlined), onPressed: () => context.push('/settings'))],
        onRefresh: (c) async {
          ref.invalidate(usageProvider);
          ref.invalidate(policyProvider(c.id));
          ref.invalidate(requestsProvider(c.id));
        },
        builder: (context, child) => _Dashboard(child: child),
      );
}

bool _hasTimeRules(Map<String, dynamic> policy) =>
    [...(policy['schedules'] as List? ?? const []), ...(policy['limits'] as List? ?? const [])].any((r) => (r as Map)['enabled'] != false);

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
      const PendingReleases(),
      if (child.activeDevices.isEmpty)
        SectionCard(
          icon: Icons.phone_android_rounded,
          title: tr('No device paired yet'),
          trailing: StatusChip(tr('Setup'), ChipKind.warn, icon: Icons.phone_android),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Pair {child}\'s phone to start seeing screen time and apply limits.', {'child': child.name}), style: TextStyle(color: context.fg.muted)),
            const SizedBox(height: 12),
            FilledButton(onPressed: () => context.push('/devices'), child: Text(tr('Pair a device'))),
          ]),
        ),
      if (child.activeDevices.isNotEmpty) ...[const SizedBox(height: 12), ProtectionHealthCard(child: child, policy: policy)],
      if (child.activeDevices.isNotEmpty && policy != null && _hasTimeRules(policy)) ...[const SizedBox(height: 12), UnlockCard(child: child, policy: policy)],
      if (pending.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(
          onTap: () => context.push('/requests'),
          icon: Icons.hourglass_top_rounded,
          title: tr('Time request waiting'),
          trailing: StatusChip(tr('Needs you'), ChipKind.warn, icon: Icons.notifications_active),
          child: Text(pending.first.reason == null ? tr('{child} asked for {n} more minutes', {'child': child.name, 'n': pending.first.minutes}) : tr('{child} asked for {n} more minutes: "{reason}"', {'child': child.name, 'n': pending.first.minutes, 'reason': pending.first.reason})),
        ),
      ],
      const SizedBox(height: 12),
      usage.when(
        loading: () => const Padding(padding: EdgeInsets.all(40), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => ErrorView(e, onRetry: () => ref.invalidate(usageProvider(week))),
        data: (u) => _UsageSection(child: child, usage: u, policy: policy, restrictedCount: restricted.length, today: today),
      ),
      const SizedBox(height: 12),
      Reveal(
        index: 3,
        child: Consumer(builder: (context, ref, _) {
          final n = ref.watch(safetyAttentionProvider(child.id));
          return Column(children: [
            IntrinsicHeight(
              child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Expanded(
                  child: _Tile(
                    icon: Icons.health_and_safety_rounded, color: const Color(0xFFE5484D), title: tr('Safety'), onTap: () => context.push('/safety'),
                    badge: n > 0 ? StatusChip(tr('{n} to review', {'n': n}), ChipKind.warn, icon: Icons.shield_outlined) : null,
                  ),
                ),
                const SizedBox(width: 12),
                Expanded(child: _Tile(icon: Icons.language_rounded, color: const Color(0xFF2F6BFF), title: tr('Websites'), onTap: () => context.push('/websites'))),
              ]),
            ),
            const SizedBox(height: 12),
            IntrinsicHeight(
              child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                Expanded(child: _Tile(icon: Icons.location_on_rounded, color: const Color(0xFF12A37F), title: tr('Location'), onTap: () => context.push('/location'))),
                const SizedBox(width: 12),
                Expanded(child: _Tile(icon: Icons.videocam_rounded, color: const Color(0xFF8E4EC6), title: tr('Cameras'), onTap: () => context.push('/cameras'))),
              ]),
            ),
          ]);
        }),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.devices_rounded,
        title: tr('Devices'),
        trailing: TextButton(onPressed: () => context.push('/devices'), child: Text(tr('Manage'))),
        child: Column(children: [
          if (child.devices.isEmpty) Text(tr('No devices'), style: TextStyle(color: context.fg.muted)),
          for (final d in child.devices.where((d) => d.isActive))
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(children: [
                CircleAvatar(radius: 18, backgroundColor: context.fg.accentBg, child: Icon(Icons.phone_android_rounded, size: 20, color: Theme.of(context).colorScheme.primary)),
                const SizedBox(width: 12),
                Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(d.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                  Text(tr('Seen {lastSeenAt}', {'lastSeenAt': ago(d.lastSeenAt)}), style: TextStyle(fontSize: 12, color: context.fg.muted)),
                ])),
                d.controlsAllowed ? TierBadge(strong: d.isStrong) : StatusChip(tr('Waiting for {child} to allow', {'child': child.name}), ChipKind.warn, icon: Icons.hourglass_top_rounded),
              ]),
            ),
        ]),
      ),
      const SizedBox(height: 12),
      LinkTile(icon: Icons.school_rounded, color: const Color(0xFF0B7F7A), title: tr('Learning progress'), onTap: () => context.push('/learning')),
      const SizedBox(height: 12),
      LinkTile(icon: Icons.chat_rounded, color: const Color(0xFF7C4DE8), title: tr('Family Chat'), onTap: () => context.push('/chat')),
      const SizedBox(height: 12),
      LinkTile(icon: Icons.family_restroom_rounded, color: const Color(0xFFE5793A), title: tr('Family extras'), onTap: () => context.push('/extras')),
      const SizedBox(height: 12),
      AiSummaryCard(child: child),
    ]);
  }
}

/// A square shortcut on the home screen: a coloured icon, a title and, when something needs you, a status chip.
class _Tile extends StatelessWidget {
  const _Tile({required this.icon, required this.color, required this.title, required this.onTap, this.badge});
  final IconData icon;
  final Color color;
  final String title;
  final VoidCallback onTap;
  final Widget? badge;

  @override
  Widget build(BuildContext context) => Card(
        color: Color.alphaBlend(color.withValues(alpha: 0.09), Theme.of(context).colorScheme.surface),
        child: InkWell(
          borderRadius: BorderRadius.circular(22),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                Container(
                  width: 46, height: 46,
                  decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(15)),
                  child: Icon(icon, color: color, size: 25),
                ),
                const Spacer(),
                Icon(Icons.arrow_forward_rounded, size: 20, color: context.fg.muted),
              ]),
              const SizedBox(height: 14),
              Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
              if (badge != null) ...[const SizedBox(height: 8), badge!],
            ]),
          ),
        ),
      );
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
      Reveal(
        child: Container(
          padding: const EdgeInsets.all(20),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(28),
            gradient: brandGradient,
            boxShadow: [BoxShadow(color: brandGlow.withValues(alpha: 0.32), blurRadius: 24, offset: const Offset(0, 10))],
          ),
          child: Row(children: [
            UsageRing(onDark: true, fraction: frac, center: fmtMs(todayMs), caption: limitMinutes == null ? tr('no limit set') : 'of ${fmtMinutes(limitMinutes)}'),
            const SizedBox(width: 18),
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [
                CircleAvatar(
                  radius: 16, backgroundColor: Colors.white24,
                  child: Text(child.name.isEmpty ? '?' : child.name.characters.first.toUpperCase(), style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w800)),
                ),
                const SizedBox(width: 10),
                Expanded(child: Text(tr('{child} · today', {'child': child.name}), maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 16))),
              ]),
              const SizedBox(height: 10),
              Text(limitMinutes == null ? tr('Set a daily limit in Schedules.') : (frac >= 1 ? tr('Daily limit reached') : tr('{todayMs} left', {'todayMs': fmtMs(((limitMinutes * 60000) - todayMs).clamp(0, double.infinity))})),
                  style: TextStyle(color: frac >= 1 ? const Color(0xFFFFB4AB) : Colors.white70, fontWeight: frac >= 1 ? FontWeight.w700 : FontWeight.w500)),
              const SizedBox(height: 10),
              StatusChip(restrictedCount == 1 ? tr('1 app restricted') : tr('{n} apps restricted', {'n': restrictedCount}), ChipKind.neutral, icon: Icons.block),
            ])),
          ]),
        ),
      ),
      const SizedBox(height: 12),
      Reveal(index: 1, child: SectionCard(icon: Icons.insights_rounded, title: tr('This week'), child: MiniBars(values: series, labels: labels, highlight: 6, valueLabel: (v) => v == 0 ? '' : fmtMs(v)))),
      const SizedBox(height: 12),
      Reveal(
        index: 2,
        child: SectionCard(
        icon: Icons.apps_rounded,
        title: tr('Most used this week'),
        child: apps.isEmpty
            ? Text(tr('No usage reported yet. It appears after the child\'s phone syncs.'), style: TextStyle(color: context.fg.muted))
            : Column(children: [
                for (final a in apps)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 6),
                    child: Row(children: [
                      ChildAppIcon(packageName: a['packageName'] as String?, label: a['label'] as String),
                      const SizedBox(width: 12),
                      Expanded(child: Text(a['label'] as String, style: const TextStyle(fontWeight: FontWeight.w600))),
                      Text(fmtMs(a['totalMs'] as num), style: TextStyle(color: context.fg.muted, fontWeight: FontWeight.w600)),
                    ]),
                  ),
              ]),
      )),
    ]);
  }

  static String _weekday(DateTime d) => weekdayInitial(d.weekday);
}
