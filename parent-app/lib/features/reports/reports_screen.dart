import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/app_icon.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import 'data_usage_card.dart';
import 'insights_card.dart';
import 'period_report.dart';
import '../../l10n/l10n.dart';

enum _Mode { day, week, month, custom }

/// The most days the server sums in one request, counting both ends.
const _maxDays = 63;

class ReportsScreen extends ConsumerStatefulWidget {
  const ReportsScreen({super.key});
  @override
  ConsumerState<ReportsScreen> createState() => _ReportsState();
}

class _ReportsState extends ConsumerState<ReportsScreen> {
  DateTime day = DateTime.now();
  _Mode mode = _Mode.day;
  /// The parent's own dates; the last two weeks until they pick others.
  late DateTimeRange dates = DateTimeRange(start: _today.subtract(const Duration(days: 13)), end: _today);
  static DateTime get _today => DateUtils.dateOnly(DateTime.now());

  @override
  Widget build(BuildContext context) => ChildPage(
        title: tr('Reports'),
        subtitle: (c) => c.name,
        onRefresh: (c) async {
          ref.invalidate(dailyReportProvider);
          ref.invalidate(weeklyReportProvider);
          ref.invalidate(monthlyReportProvider);
          ref.invalidate(usageProvider);
          ref.invalidate(insightsProvider);
        },
        builder: (context, child) => _body(child),
      );

  Widget _body(Child child) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
          width: double.infinity,
          child: SegmentedButton<_Mode>(
            segments: [
              ButtonSegment(value: _Mode.day, label: Text(tr('Day'))),
              ButtonSegment(value: _Mode.week, label: Text(tr('Week'))),
              ButtonSegment(value: _Mode.month, label: Text(tr('Month'))),
              ButtonSegment(value: _Mode.custom, label: Text(tr('Custom'))),
            ],
            showSelectedIcon: false,
            selected: {mode},
            onSelectionChanged: (s) => setState(() => mode = s.first),
          ),
        ),
        const SizedBox(height: 8),
        switch (mode) {
          _Mode.day => _dayBody(child),
          _Mode.week => _periodBody(child, monthly: false),
          _Mode.month => _periodBody(child, monthly: true),
          _Mode.custom => _customBody(child),
        },
      ]);

  Future<void> _pickDates() async {
    final picked = await showDateRangePicker(context: context, firstDate: DateTime(_today.year - 1, _today.month, _today.day), lastDate: _today, initialDateRange: dates);
    if (picked == null || !mounted) return;
    // counted in UTC so a clock change cannot add or drop a day
    final count = DateTime.utc(picked.end.year, picked.end.month, picked.end.day).difference(DateTime.utc(picked.start.year, picked.start.month, picked.start.day)).inDays + 1;
    if (count > _maxDays) {
      ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(tr('Choose {n} days or fewer.', {'n': _maxDays}))));
      return;
    }
    setState(() => dates = picked);
  }

  Widget _customBody(Child child) {
    final range = (childId: child.id, from: isoDay(dates.start), to: isoDay(dates.end));
    String short(DateTime d) => '${monthName(d.month, short: true)} ${d.day}';
    final days = [for (var d = dates.start; !d.isAfter(dates.end); d = DateTime(d.year, d.month, d.day + 1)) d];
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Center(
        child: TextButton.icon(
          onPressed: _pickDates, icon: const Icon(Icons.date_range_rounded),
          label: Text('${short(dates.start)} – ${short(dates.end)}', style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        ),
      ),
      AsyncBody<Map<String, dynamic>>(
        value: ref.watch(usageProvider(range)), onRetry: () => ref.invalidate(usageProvider(range)),
        builder: (u) {
          final byDate = {for (final d in u['days'] as List) d['date'] as String: (d['totalMs'] as num).toDouble()};
          final values = [for (final d in days) byDate[isoDay(d)] ?? 0.0];
          final total = values.fold<double>(0, (a, b) => a + b);
          final apps = (u['apps'] as List).cast<Map>().take(10).toList();
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            SectionCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(fmtMs(total), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800)),
                Text(tr('screen time'), style: TextStyle(color: context.fg.muted)),
                Text(tr('avg {total}/day', {'total': fmtMs(total / days.length)}), style: TextStyle(color: context.fg.muted)),
                // longer ranges would squeeze the bars past reading
                if (days.length <= 31 && total > 0) ...[
                  const SizedBox(height: 12),
                  MiniBars(values: values, labels: [for (final d in days) days.length <= 14 || d.day % 5 == 0 ? '${d.day}' : '']),
                ],
              ]),
            ),
            const SizedBox(height: 12),
            SectionCard(
              icon: Icons.apps_rounded,
              title: tr('Apps'),
              child: apps.isEmpty
                  ? Text(tr('No usage in these dates.'), style: TextStyle(color: context.fg.muted))
                  : Column(children: [
                      for (final a in apps)
                        Padding(
                          padding: const EdgeInsets.symmetric(vertical: 6),
                          child: Row(children: [
                            ChildAppIcon(packageName: a['packageName'] as String?, label: a['label'] as String, size: 36),
                            const SizedBox(width: 12),
                            Expanded(child: Text(a['label'] as String, style: const TextStyle(fontWeight: FontWeight.w600))),
                            Text(fmtMs(a['totalMs'] as num), style: TextStyle(color: context.fg.muted, fontWeight: FontWeight.w600)),
                          ]),
                        ),
                    ]),
            ),
          ]);
        },
      ),
    ]);
  }

  Widget _periodBody(Child child, {required bool monthly}) {
    final now = DateTime.now();
    final monday = day.subtract(Duration(days: day.weekday - 1));
    final sunday = monday.add(const Duration(days: 6));
    final thisMonday = now.subtract(Duration(days: now.weekday - 1));
    final canGoNext = monthly ? (day.year < now.year || (day.year == now.year && day.month < now.month)) : monday.isBefore(DateTime(thisMonday.year, thisMonday.month, thisMonday.day));
    final monthKey = '${day.year.toString().padLeft(4, '0')}-${day.month.toString().padLeft(2, '0')}';
    final label = monthly ? '${monthName(day.month)} ${day.year}' : (monday.year == now.year && isoDay(monday) == isoDay(DateTime(thisMonday.year, thisMonday.month, thisMonday.day)) ? tr('This week') : '${monthName(monday.month, short: true)} ${monday.day} – ${monthName(sunday.month, short: true)} ${sunday.day}');
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        IconButton(
          tooltip: monthly ? tr('Previous month') : tr('Previous week'), icon: const Icon(Icons.chevron_left),
          onPressed: () => setState(() => day = monthly ? DateTime(day.year, day.month - 1, 1) : day.subtract(const Duration(days: 7))),
        ),
        Text(label, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        IconButton(
          tooltip: monthly ? tr('Next month') : tr('Next week'), icon: const Icon(Icons.chevron_right),
          onPressed: canGoNext ? () => setState(() => day = monthly ? DateTime(day.year, day.month + 1, 1) : day.add(const Duration(days: 7))) : null,
        ),
      ]),
      if (!monthly) ...[InsightsCard(childId: child.id), const SizedBox(height: 12)],
      PeriodReportView(childId: child.id, monthly: monthly, period: monthly ? monthKey : isoDay(day)),
      const SizedBox(height: 12),
      Text(tr('Reports show measured usage only. Today and recent days can still grow while the phone uploads.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
    ]);
  }

  Widget _dayBody(Child child) {
    final isToday = isoDay(day) == isoDay(DateTime.now());
    final report = ref.watch(dailyReportProvider((childId: child.id, date: isoDay(day))));
    final week = (childId: child.id, from: isoDay(day.subtract(const Duration(days: 6))), to: isoDay(day));
    final weekly = ref.watch(usageProvider(week));

    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        IconButton(tooltip: tr('Previous day'), icon: const Icon(Icons.chevron_left), onPressed: () => setState(() => day = day.subtract(const Duration(days: 1)))),
        Text(isToday ? tr('Today') : isoDay(day), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16)),
        IconButton(tooltip: tr('Next day'), icon: const Icon(Icons.chevron_right), onPressed: isToday ? null : () => setState(() => day = day.add(const Duration(days: 1)))),
      ]),
      AsyncBody<Map<String, dynamic>>(
        value: report, onRetry: () => ref.invalidate(dailyReportProvider),
        builder: (r) => _Daily(r: r),
      ),
      const SizedBox(height: 12),
      weekly.when(
        loading: () => const SizedBox.shrink(),
        error: (e, _) => const SizedBox.shrink(),
        data: (u) {
          final byDate = {for (final d in u['days'] as List) d['date'] as String: (d['totalMs'] as num).toDouble()};
          final dates = [for (var i = 6; i >= 0; i--) day.subtract(Duration(days: i))];
          final vals = [for (final d in dates) byDate[isoDay(d)] ?? 0.0];
          final total = vals.fold<double>(0, (a, b) => a + b);
          return SectionCard(
            icon: Icons.insights_rounded,
            title: tr('Last 7 days'),
            trailing: Text(tr('avg {total}/day', {'total': fmtMs(total / 7)}), style: TextStyle(color: context.fg.muted, fontSize: 12)),
            child: MiniBars(values: vals, labels: [for (final d in dates) weekdayInitial(d.weekday)], highlight: 6, valueLabel: (v) => v == 0 ? '' : fmtMs(v)),
          );
        },
      ),
      const SizedBox(height: 12),
      DataUsageCard(childId: child.id, date: isoDay(day)),
      DayPdfButton(childId: child.id, date: isoDay(day)),
      const SizedBox(height: 12),
      Text(tr('Reports show measured usage only. Use Week or Month for comparisons over time.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
    ]);
  }
}

class _Daily extends StatelessWidget {
  const _Daily({required this.r});
  final Map<String, dynamic> r;

  @override
  Widget build(BuildContext context) {
    final total = (r['totalMs'] as num);
    final top = r['topApp'] as Map?;
    final cats = (r['byCategory'] as List).cast<Map>();
    final violations = (r['limitViolations'] as List).cast<Map>();
    final blocked = (r['blockedApps'] as List).cast<String>();
    final devices = (r['devices'] as List).cast<Map>();
    final apps = (r['apps'] as List).cast<Map>().take(5).toList();

    return Column(children: [
      SectionCard(
        child: Row(children: [
          Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(fmtMs(total), style: const TextStyle(fontSize: 30, fontWeight: FontWeight.w800)),
            Text(tr('screen time'), style: TextStyle(color: context.fg.muted)),
          ])),
          if (top != null) Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(top['label'] as String, style: const TextStyle(fontWeight: FontWeight.w700), overflow: TextOverflow.ellipsis),
            Text(tr('most used · {ms}', {'ms': fmtMs(top['ms'] as num)}), style: TextStyle(color: context.fg.muted, fontSize: 13)),
          ])),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.gpp_maybe_rounded,
        title: tr('Limit violations'),
        child: violations.isEmpty
            ? StatusChip(tr('None today'), ChipKind.ok, icon: Icons.check_circle)
            : Column(children: [
                for (final v in violations)
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(children: [
                      Expanded(child: Text('${v['target'] ?? tr('Device')} (${v['scope']})')),
                      StatusChip(tr('{usedMinutes} / {limitMinutes} min', {'usedMinutes': v['usedMinutes'], 'limitMinutes': v['limitMinutes']}), ChipKind.bad, icon: Icons.warning_amber),
                    ]),
                  ),
              ]),
      ),
      if (apps.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(icon: Icons.apps_rounded, title: tr('Apps'), child: Column(children: [
          for (final a in apps) Padding(padding: const EdgeInsets.symmetric(vertical: 6), child: Row(children: [ChildAppIcon(packageName: a['packageName'] as String?, label: a['label'] as String, size: 36), const SizedBox(width: 12), Expanded(child: Text(a['label'] as String, style: const TextStyle(fontWeight: FontWeight.w600))), Text(fmtMs(a['ms'] as num), style: TextStyle(color: context.fg.muted, fontWeight: FontWeight.w600))])),
        ])),
      ],
      if (cats.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(icon: Icons.pie_chart_rounded, title: tr('By category'), child: Column(children: [
          for (final c in cats)
            Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [Expanded(child: Text(c['category'] as String)), Text(fmtMs(c['ms'] as num), style: TextStyle(color: context.fg.muted))])),
        ])),
      ],
      const SizedBox(height: 12),
      SectionCard(icon: Icons.block_rounded, title: tr('Blocked apps'), child: blocked.isEmpty ? Text(tr('None'), style: TextStyle(color: context.fg.muted)) : Wrap(spacing: 6, runSpacing: 6, children: [for (final b in blocked) StatusChip(b, ChipKind.neutral, icon: Icons.block)])),
      const SizedBox(height: 12),
      SectionCard(icon: Icons.sync_rounded, title: tr('Device connection'), child: Column(children: [
        for (final d in devices)
          Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [Expanded(child: Text(d['name'] as String)), Text(tr('synced {when}', {'when': ago(DateTime.tryParse('${d['lastSyncAt']}'))}), style: TextStyle(color: context.fg.muted, fontSize: 12))])),
        if (devices.isEmpty) Text(tr('No active devices'), style: TextStyle(color: context.fg.muted)),
      ])),
    ]);
  }
}
