import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Weekly or monthly report for one child, with a PDF export button.
/// [period] is any date inside the week (YYYY-MM-DD) or a month (YYYY-MM).
class PeriodReportView extends ConsumerWidget {
  const PeriodReportView({required this.childId, required this.monthly, required this.period, super.key});
  final String childId;
  final bool monthly;
  final String period;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final key = (childId: childId, period: period);
    final value = monthly ? ref.watch(monthlyReportProvider(key)) : ref.watch(weeklyReportProvider(key));
    return AsyncBody<Map<String, dynamic>>(
      value: value,
      onRetry: () => ref.invalidate(monthly ? monthlyReportProvider : weeklyReportProvider),
      builder: (r) => _Body(r: r, monthly: monthly, childId: childId, period: period),
    );
  }
}

class _Body extends ConsumerStatefulWidget {
  const _Body({required this.r, required this.monthly, required this.childId, required this.period});
  final Map<String, dynamic> r;
  final bool monthly;
  final String childId;
  final String period;
  @override
  ConsumerState<_Body> createState() => _BodyState();
}

class _BodyState extends ConsumerState<_Body> {
  bool exporting = false;

  Future<void> _export() async {
    final r = widget.r;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => exporting = true);
    try {
      final kind = widget.monthly ? 'monthly' : 'weekly';
      final bytes = await ref.read(apiProvider).download(
        '/children/${widget.childId}/reports/$kind.pdf',
        query: widget.monthly ? {'month': widget.period} : {'date': widget.period},
      );
      await ref.read(pdfSaverProvider)('familyguard-$kind-${r['from']}.pdf', bytes);
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(content: Text('Could not save the PDF. Please try again.')));
    } finally {
      if (mounted) setState(() => exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final r = widget.r;
    final days = (r['days'] as List).cast<Map>();
    final apps = (r['topApps'] as List).cast<Map>().take(5).toList();
    final cats = (r['byCategory'] as List).cast<Map>();
    final total = r['totalMs'] as num;
    final change = r['changePct'] as num?;
    final prev = (r['previous'] as Map)['totalMs'] as num;
    final over = r['deviceLimitDaysExceeded'] as int;
    final busiest = r['busiestDay'] as Map?;

    // Month view has up to 31 bars: only label a few of them so the labels stay readable.
    final labels = [
      for (final d in days)
        widget.monthly
            ? (const {1, 8, 15, 22, 29}.contains(int.parse((d['date'] as String).substring(8))) ? '${int.parse((d['date'] as String).substring(8))}' : '')
            : 'MTWTFSS'[DateTime.parse(d['date'] as String).weekday - 1],
    ];

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SectionCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(fmtMs(total), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800)),
              Text('screen time · ${r['from']} to ${r['to']}', style: TextStyle(color: context.fg.muted, fontSize: 13)),
            ])),
            Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Text('${fmtMs(r['dailyAverageMs'] as num)}/day', style: const TextStyle(fontWeight: FontWeight.w700)),
              Text('${r['activeDays']} of ${days.length} days active', style: TextStyle(color: context.fg.muted, fontSize: 12)),
            ]),
          ]),
          const SizedBox(height: 10),
          Wrap(spacing: 8, runSpacing: 6, children: [
            if (change == null)
              const StatusChip('Nothing to compare with', ChipKind.neutral, icon: Icons.remove)
            else
              StatusChip(
                '${change > 0 ? '+' : ''}$change% vs previous ${widget.monthly ? 'month' : 'week'} (${fmtMs(prev)})',
                change > 0 ? ChipKind.warn : ChipKind.ok,
                icon: change > 0 ? Icons.trending_up : Icons.trending_down,
              ),
            if (over > 0) StatusChip('$over ${over == 1 ? 'day' : 'days'} over the daily limit', ChipKind.bad, icon: Icons.warning_amber),
          ]),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: widget.monthly ? 'Each day' : 'Each day of the week',
        trailing: busiest != null && (busiest['totalMs'] as num) > 0
            ? Text('busiest ${(busiest['date'] as String).substring(5)}', style: TextStyle(color: context.fg.muted, fontSize: 12))
            : null,
        child: MiniBars(
          values: [for (final d in days) (d['totalMs'] as num).toDouble()],
          labels: labels,
          valueLabel: widget.monthly ? (_) => '' : (v) => v == 0 ? '' : fmtMs(v),
        ),
      ),
      if (apps.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(title: 'Most used apps', child: Column(children: [
          for (final a in apps)
            Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [
              Expanded(child: Text(a['label'] as String, overflow: TextOverflow.ellipsis)),
              Text('${fmtMs(a['ms'] as num)} · ${a['launches']} opens', style: TextStyle(color: context.fg.muted, fontSize: 13)),
            ])),
        ])),
      ],
      if (cats.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(title: 'By category', child: Column(children: [
          for (final c in cats)
            Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [
              Expanded(child: Text(c['category'] as String)),
              Text(fmtMs(c['ms'] as num), style: TextStyle(color: context.fg.muted)),
            ])),
        ])),
      ],
      const SizedBox(height: 16),
      SizedBox(
        width: double.infinity,
        child: OutlinedButton.icon(
          onPressed: exporting ? null : _export,
          icon: exporting
              ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.picture_as_pdf_outlined),
          label: Text(exporting ? 'Preparing PDF…' : 'Export as PDF'),
        ),
      ),
    ]);
  }
}

/// "Export as PDF" for one day. The server builds the PDF from the same measured usage as the Week and Month reports.
class DayPdfButton extends ConsumerStatefulWidget {
  const DayPdfButton({required this.childId, required this.date, super.key});
  final String childId;
  final String date; // YYYY-MM-DD
  @override
  ConsumerState<DayPdfButton> createState() => _DayPdfButtonState();
}

class _DayPdfButtonState extends ConsumerState<DayPdfButton> {
  bool exporting = false;

  Future<void> _export() async {
    final messenger = ScaffoldMessenger.of(context);
    setState(() => exporting = true);
    try {
      final bytes = await ref.read(apiProvider).download('/children/${widget.childId}/reports/day.pdf', query: {'date': widget.date});
      await ref.read(pdfSaverProvider)('familyguard-daily-${widget.date}.pdf', bytes);
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } catch (_) {
      messenger.showSnackBar(const SnackBar(content: Text('Could not save the PDF. Please try again.')));
    } finally {
      if (mounted) setState(() => exporting = false);
    }
  }

  @override
  Widget build(BuildContext context) => SizedBox(
        width: double.infinity,
        child: OutlinedButton.icon(
          onPressed: exporting ? null : _export,
          icon: exporting
              ? const SizedBox(width: 16, height: 16, child: CircularProgressIndicator(strokeWidth: 2))
              : const Icon(Icons.picture_as_pdf_outlined),
          label: Text(exporting ? 'Preparing PDF…' : 'Export day as PDF'),
        ),
      );
}
