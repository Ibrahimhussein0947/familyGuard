import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

/// Rule-based insights for the last 7 complete days. Every insight shows the figures it is based on.
class InsightsCard extends ConsumerWidget {
  const InsightsCard({required this.childId, super.key});
  final String childId;

  (IconData, ChipKind, String) _style(String severity) => switch (severity) {
        'WARNING' => (Icons.warning_amber, ChipKind.bad, tr('Needs attention')),
        'NOTICE' => (Icons.info_outline, ChipKind.warn, tr('Worth a look')),
        _ => (Icons.lightbulb_outline, ChipKind.info, tr('Tip')),
      };

  Future<void> _dismiss(BuildContext context, WidgetRef ref, String id) async {
    try {
      await ref.read(apiProvider).post('/insights/$id/dismiss');
      ref.invalidate(insightsProvider);
    } on ApiException catch (e) {
      if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final value = ref.watch(insightsProvider(childId));
    return value.when(
      loading: () => const SizedBox.shrink(),
      error: (e, _) => const SizedBox.shrink(), // insights are optional: never block the report
      data: (r) {
        final list = (r['insights'] as List).cast<Map>();
        final win = r['window'] as Map;
        if (!(r['enoughData'] as bool)) {
          return SectionCard(icon: Icons.lightbulb_rounded, title: tr('Insights'), child: Text(tr('Not enough usage data yet. Insights appear after a few days of measured use.'), style: TextStyle(color: context.fg.muted)));
        }
        return SectionCard(
          icon: Icons.lightbulb_rounded,
          title: tr('Insights'),
          trailing: Text(tr('{from} to {to}', {'from': win['from'], 'to': win['to']}), style: TextStyle(color: context.fg.muted, fontSize: 12)),
          child: list.isEmpty
              ? StatusChip(tr('Nothing unusual this week'), ChipKind.ok, icon: Icons.check_circle)
              : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  for (final i in list)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [
                          StatusChip(_style(i['severity'] as String).$3, _style(i['severity'] as String).$2, icon: _style(i['severity'] as String).$1),
                          const Spacer(),
                          TextButton(onPressed: () => _dismiss(context, ref, i['id'] as String), child: Text(tr('Dismiss'))),
                        ]),
                        Text(i['message'] as String),
                      ]),
                    ),
                  const SizedBox(height: 4),
                  Text(tr('Based on measured usage only. These are observations, not judgements.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
                ]),
        );
      },
    );
  }
}
