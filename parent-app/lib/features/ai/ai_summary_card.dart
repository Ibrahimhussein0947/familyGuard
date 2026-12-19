import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

/// The AI weekly summary. Off by default, and only the family owner can turn it on after seeing exactly what is sent.
/// Everything the AI says is labelled as written by an AI from the numbers, and nothing is shown when it is off,
/// not set up, or the text failed the server's checks: the app never fills the gap with made-up wording.
class AiSummaryCard extends ConsumerWidget {
  const AiSummaryCard({required this.child, super.key});
  final Child child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final familyId = ref.watch(familyIdProvider);
    final role = ref.watch(familiesProvider).valueOrNull?.firstOrNull?.role;
    if (familyId == null) return const SizedBox.shrink();
    final settings = ref.watch(aiSettingsProvider(familyId));
    return SectionCard(
      icon: Icons.auto_awesome_rounded, title: tr('Weekly AI summary'),
      trailing: settings.valueOrNull?['enabled'] == true
          ? TextButton(onPressed: role == 'OWNER' ? () => _turnOff(context, ref, familyId) : null, child: Text(tr('Turn off')))
          : null,
      child: settings.when(
        loading: () => const Padding(padding: EdgeInsets.all(8), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => Text(tr('Could not load this. Pull down to try again.'), style: TextStyle(color: context.fg.muted)),
        data: (s) {
          if (s['enabled'] != true) return _Off(isOwner: role == 'OWNER', onTurnOn: () => _turnOn(context, ref, familyId));
          return _Summary(child: child);
        },
      ),
    );
  }

  Future<void> _turnOn(BuildContext context, WidgetRef ref, String familyId) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Turn on weekly AI summaries?')),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Each week, FamilyGuard\'s server sends a short list of numbers to an AI service (Anthropic\'s Claude) so it can write a summary in words.')),
            const SizedBox(height: 10),
            Text(tr('Sent:'), style: TextStyle(fontWeight: FontWeight.w700)),
            Text(tr('• total and average screen time for the week\n• how it compares with the week before\n• time by kind of app (for example games or video)\n• whether a daily limit and bedtime are set')),
            const SizedBox(height: 10),
            Text(tr('Never sent:'), style: TextStyle(fontWeight: FontWeight.w700)),
            Text(tr('• your child\'s name\n• app or website names\n• messages, searches or pages\n• location')),
            const SizedBox(height: 10),
            Text(tr('The summary can be wrong, so it is labelled as written by an AI. You can turn this off at any time; that also deletes the saved summaries.'), style: TextStyle(color: ctx.fg.muted)),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Not now'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Turn on'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    await _set(context, ref, familyId, true);
  }

  Future<void> _turnOff(BuildContext context, WidgetRef ref, String familyId) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Turn off AI summaries?')),
        content: Text(tr('Nothing more will be sent, and the saved summaries are deleted.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Turn off'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    await _set(context, ref, familyId, false);
  }

  Future<void> _set(BuildContext context, WidgetRef ref, String familyId, bool enabled) async {
    try {
      await ref.read(apiProvider).put('/families/$familyId/ai-summaries', body: {'enabled': enabled});
      ref.invalidate(aiSettingsProvider(familyId));
      ref.invalidate(aiSummaryProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }
}

class _Off extends StatelessWidget {
  const _Off({required this.isOwner, required this.onTurnOn});
  final bool isOwner;
  final VoidCallback onTurnOn;
  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('A short written summary of the week, with gentle questions you could ask. It is off, so nothing is sent anywhere.'), style: TextStyle(color: context.fg.muted)),
        const SizedBox(height: 8),
        if (isOwner) FilledButton.tonalIcon(onPressed: onTurnOn, icon: const Icon(Icons.auto_awesome), label: Text(tr('Turn on')))
        else Text(tr('Only the family owner can turn this on.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
      ]);
}

class _Summary extends ConsumerWidget {
  const _Summary({required this.child});
  final Child child;
  @override
  Widget build(BuildContext context, WidgetRef ref) => AsyncBody<Map<String, dynamic>>(
        value: ref.watch(aiSummaryProvider(child.id)),
        onRetry: () => ref.invalidate(aiSummaryProvider(child.id)),
        builder: (r) {
          final s = r['summary'] as Map<String, dynamic>?;
          if (s == null) return Text(r['note'] as String? ?? tr('No summary yet.'), style: TextStyle(color: context.fg.muted));
          final points = (s['talkingPoints'] as List).cast<String>();
          final w = s['window'] as Map<String, dynamic>;
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('{from} to {to}', {'from': w['from'], 'to': w['to']}), style: TextStyle(fontSize: 12, color: context.fg.muted)),
            const SizedBox(height: 6),
            Text(s['text'] as String),
            if (points.isNotEmpty) ...[
              const SizedBox(height: 12),
              Text(tr('Things you could ask'), style: TextStyle(fontWeight: FontWeight.w700)),
              for (final p in points) Padding(padding: const EdgeInsets.only(top: 4), child: Text('• $p')),
            ],
            const SizedBox(height: 10),
            Row(children: [
              Icon(Icons.auto_awesome, size: 14, color: context.fg.muted),
              const SizedBox(width: 6),
              Expanded(child: Text(s['label'] as String? ?? tr('Written by an AI. It can be wrong.'), style: TextStyle(fontSize: 12, color: context.fg.muted))),
            ]),
          ]);
        },
      );
}
