import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import 'google_account_card.dart';
import 'language_card.dart';
import 'support_access_card.dart';
import 'support_help_card.dart';

const _zones = [
  'UTC', 'Africa/Addis_Ababa', 'Africa/Nairobi', 'Africa/Cairo', 'Africa/Lagos', 'Africa/Johannesburg', 'Asia/Riyadh', 'Asia/Dubai', 'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka',
  'Asia/Jakarta', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London', 'Europe/Paris', 'Europe/Istanbul', 'Europe/Moscow',
  'America/Sao_Paulo', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
];

class SettingsScreen extends ConsumerWidget {
  const SettingsScreen({super.key});

  Future<void> _delete(BuildContext context, WidgetRef ref) async {
    final googleOnly = ref.read(authProvider).me?['hasPassword'] == false;
    final pass = TextEditingController();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Delete your account?')),
        content: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(tr('Your account, children and all usage data are permanently deleted after a 14-day grace period. You can cancel by logging in again before then.')),
          const SizedBox(height: 12),
          if (googleOnly)
            Text(tr('You will be asked to sign in with Google again to confirm.'))
          else
            TextField(controller: pass, obscureText: true, decoration: InputDecoration(labelText: tr('Confirm with your password'))),
        ]),
        actions: [TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))), FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(100, 44), backgroundColor: ctx.fg.danger), onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Delete')))],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      Map<String, String> proof = {'password': pass.text};
      if (googleOnly) {
        final token = await ref.read(googleAuthProvider).idToken();
        if (token == null) return;
        proof = {'idToken': token};
      }
      await ref.read(apiProvider).post('/me/delete', body: proof);
      await ref.read(authProvider.notifier).logout();
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Widget _summarySwitch(BuildContext context, WidgetRef ref, Map<String, dynamic>? me,
          {required String field, required bool fallback, required String title, required String subtitle}) =>
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(title),
        subtitle: Text(subtitle),
        value: (me?[field] as bool?) ?? fallback,
        onChanged: (v) async {
          try {
            await ref.read(apiProvider).patch('/me', body: {field: v});
            await ref.read(authProvider.notifier).refreshMe();
          } catch (e) {
            if (context.mounted) showError(context, e);
          }
        },
      );

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final me = ref.watch(authProvider).me;
    final tz = (me?['timezone'] as String?) ?? 'UTC';
    final zones = {..._zones, tz}.toList();
    return Scaffold(
      appBar: AppBar(title: Text(tr('Settings')), flexibleSpace: const BarBackground()),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Reveal(child: _ProfileHeader(name: '${me?['displayName'] ?? ''}', email: '${me?['email'] ?? ''}')),
        const SizedBox(height: 12),
        Reveal(index: 1, child: SectionCard(icon: Icons.person_rounded, title: tr('Account'), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          DropdownButtonFormField<String>(
            value: tz, decoration: InputDecoration(labelText: tr('Timezone'), helperText: tr('Defines "today" for reports and bedtime')),
            items: [for (final z in zones) DropdownMenuItem(value: z, child: Text(z))],
            onChanged: (z) async {
              if (z == null) return;
              try {
                await ref.read(apiProvider).patch('/me', body: {'timezone': z});
                await ref.read(authProvider.notifier).refreshMe();
              } catch (e) {
                if (context.mounted) showError(context, e);
              }
            },
          ),
        ]))),
        const SizedBox(height: 12),
        Reveal(index: 2, child: SectionCard(icon: Icons.notifications_rounded, title: tr('Notifications'), child: Column(children: [
          _summarySwitch(context, ref, me, field: 'dailySummary', fallback: false,
              title: tr('Daily summary'), subtitle: tr('Every evening at 8 pm: screen time for each child today (off unless you turn it on)')),
          _summarySwitch(context, ref, me, field: 'weeklySummary', fallback: true,
              title: tr('Weekly summary'), subtitle: tr('Every Monday morning: screen time for each child over the past week')),
          _summarySwitch(context, ref, me, field: 'monthlySummary', fallback: true,
              title: tr('Monthly report'), subtitle: tr('On the 1st of the month: screen time for each child over the past month')),
        ]))),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.nightlight_round, title: tr('Quiet hours'), child: _QuietHours(me: me)),
        const SizedBox(height: 12),
        const LanguageCard(),
        const SizedBox(height: 12),
        GoogleAccountCard(me: me),
        SupportAccessCard(me: me),
        SupportHelpCard(me: me),
        LinkTile(icon: Icons.payments_rounded, color: const Color(0xFF12A37F), title: tr('Plan and payment'), onTap: () => context.push('/plan')),
        const SizedBox(height: 12),
        LinkTile(icon: Icons.support_agent_rounded, color: const Color(0xFF2F6BFF), title: tr('Help and complaints'), onTap: () => context.push('/help')),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.visibility_rounded, title: tr('What FamilyGuard collects'), child: Text(
          tr('App names and how long each is used, daily totals, and whether the phone is online. It never collects messages, calls, photos, passwords, what is typed, or banking details. Your child sees the same information and is told about every restriction.'),
          style: TextStyle(color: context.fg.muted),
        )),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.block_rounded, title: tr('What blocking can and cannot do'), child: Text(
          tr('Strong enforcement (a phone set up in managed mode) pauses the app at system level. Basic enforcement covers the app with a screen; a determined child can bypass it. Website filtering works at domain level and does not cover every browser. The app always shows which level each phone is on.'),
          style: TextStyle(color: context.fg.muted),
        )),
        const SizedBox(height: 16),
        OutlinedButton.icon(onPressed: () => ref.read(authProvider.notifier).logout(), icon: const Icon(Icons.logout), label: Text(tr('Log out'))),
        const SizedBox(height: 8),
        TextButton(onPressed: () => _delete(context, ref), child: Text(tr('Delete my account'), style: TextStyle(color: context.fg.danger))),
      ]),
    );
  }
}

/// Who is signed in, on the same blue gradient as the home screen.
class _ProfileHeader extends StatelessWidget {
  const _ProfileHeader({required this.name, required this.email});
  final String name, email;
  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(20),
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(28),
          gradient: const LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [Color(0xFF3B74FF), Color(0xFF16345F)]),
          boxShadow: [BoxShadow(color: const Color(0xFF2F6BFF).withValues(alpha: 0.28), blurRadius: 24, offset: const Offset(0, 10))],
        ),
        child: Row(children: [
          CircleAvatar(
            radius: 30, backgroundColor: Colors.white24,
            child: Text(name.isEmpty ? '?' : name.characters.first.toUpperCase(), style: const TextStyle(color: Colors.white, fontSize: 24, fontWeight: FontWeight.w800)),
          ),
          const SizedBox(width: 16),
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white, fontSize: 19, fontWeight: FontWeight.w800)),
            const SizedBox(height: 2),
            Text(email, maxLines: 1, overflow: TextOverflow.ellipsis, style: const TextStyle(color: Colors.white70)),
          ])),
        ]),
      );
}

/// Hold back phone alerts at night. The alerts are still listed in the app, and an SOS or removal of protection always rings.
class _QuietHours extends ConsumerWidget {
  const _QuietHours({required this.me});
  final Map<String, dynamic>? me;

  Future<void> _save(BuildContext context, WidgetRef ref, int? from, int? to) async {
    try {
      await ref.read(apiProvider).patch('/me', body: {'quietFromMinute': from, 'quietToMinute': to});
      await ref.read(authProvider.notifier).refreshMe();
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<int?> _pick(BuildContext context, int current) async {
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: current ~/ 60, minute: current % 60));
    return t == null ? null : t.hour * 60 + t.minute;
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final from = (me?['quietFromMinute'] as num?)?.toInt();
    final to = (me?['quietToMinute'] as num?)?.toInt();
    final on = from != null && to != null;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SwitchListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(tr('Quiet hours')),
        subtitle: Text(tr('No phone alerts during these hours. They still appear in the app. An SOS or protection being switched off always rings.')),
        value: on,
        onChanged: (v) => _save(context, ref, v ? 22 * 60 : null, v ? 7 * 60 : null),
      ),
      if (on) ...[
        ListTile(
          contentPadding: EdgeInsets.zero, dense: true, title: Text(tr('From')),
          trailing: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), decoration: BoxDecoration(color: context.fg.accentBg, borderRadius: BorderRadius.circular(10)), child: Text(fmtClock(from), style: TextStyle(fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.primary))),
          onTap: () async { final m = await _pick(context, from); if (m != null && m != to && context.mounted) await _save(context, ref, m, to); },
        ),
        ListTile(
          contentPadding: EdgeInsets.zero, dense: true, title: Text(tr('Until')),
          trailing: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), decoration: BoxDecoration(color: context.fg.accentBg, borderRadius: BorderRadius.circular(10)), child: Text(fmtClock(to), style: TextStyle(fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.primary))),
          onTap: () async { final m = await _pick(context, to); if (m != null && m != from && context.mounted) await _save(context, ref, from, m); },
        ),
      ],
    ]);
  }
}
