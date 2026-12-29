import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import 'learning_screen.dart';

/// One labelled horizontal bar of a chart, filled to [fraction].
class ChartBar extends StatelessWidget {
  const ChartBar({required this.label, required this.value, required this.fraction, required this.color, super.key});
  final String label, value;
  final double fraction;
  final Color color;
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 5),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Row(children: [Expanded(child: Text(label, overflow: TextOverflow.ellipsis)), Text(value, style: const TextStyle(fontWeight: FontWeight.w700))]),
          const SizedBox(height: 4),
          ClipRRect(borderRadius: BorderRadius.circular(8), child: LinearProgressIndicator(value: fraction.clamp(0, 1).toDouble(), minHeight: 12, color: color, backgroundColor: context.fg.border)),
        ]),
      );
}

/// Green, amber or red by the same marks the report's sentences use.
Color scoreColor(BuildContext context, int percent) => percent >= 80 ? context.fg.ok : percent >= 50 ? context.fg.warn : context.fg.danger;

/// The period's results put into sentences a parent can act on. Everything comes from the dashboard: nothing is guessed.
class LearningReportCard extends StatelessWidget {
  const LearningReportCard({required this.name, required this.data, super.key});
  final String name;
  final Map<String, dynamic> data;

  @override
  Widget build(BuildContext context) {
    final o = data['overview'] as Map;
    final a = data['activity'] as Map;
    final percent = o['percent'] as int?;
    final before = o['percentBefore'] as int?;
    final seconds = a['secondsPerQuestion'] as int?;
    final secondsBefore = a['secondsBefore'] as int?;
    final strong = data['strong'] as List, revise = data['revise'] as List;
    final muted = TextStyle(color: context.fg.muted);
    final days = (a['days'] as List).cast<Map>();
    return SectionCard(
      icon: Icons.summarize_rounded,
      title: tr('Report'),
      highlight: true,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (percent == null)
          Text(tr('{child} has not finished a practice set in this period.', {'child': name}))
        else ...[
          Text(
            percent >= 80
                ? tr('{child} is doing very well.', {'child': name})
                : percent >= 50
                    ? tr('{child} is making progress.', {'child': name})
                    : tr('{child} needs your support.', {'child': name}),
            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16),
          ),
          const SizedBox(height: 6),
          Text(tr('{percent}% of answers right over {sets} practice sets, on {days} days.', {'percent': percent, 'sets': o['sets'], 'days': o['daysStudied']})),
          if (before != null)
            Text(percent - before >= 5
                ? tr('Up {n} points from the period before.', {'n': percent - before})
                : before - percent >= 5
                    ? tr('Down {n} points from the period before.', {'n': before - percent})
                    : tr('About the same as the period before.')),
          if (seconds != null) Text(tr('About {n} seconds to answer each question.', {'n': seconds})),
          if (seconds != null && secondsBefore != null) Text(tr('In the period before: {n} seconds.', {'n': secondsBefore}), style: muted),
          if (seconds != null && seconds < 8 && percent < 60) Text(tr('Answers are very quick and often wrong. Ask your child to read each question to the end.')),
        ],
        if ((a['started'] as int) > (a['finished'] as int)) Text(tr('Started {started} sets and finished {finished}.', {'started': a['started'], 'finished': a['finished']})),
        if (strong.isNotEmpty) Text(tr('Strong: {topics}', {'topics': learningTopics(strong)})),
        if (revise.isNotEmpty) Text(tr('More practice would help: {topics}', {'topics': learningTopics(revise)})),
        if (percent != null) ...[
          const SizedBox(height: 8),
          Text(percent >= 80
              ? tr('Praise the effort, and ask your child to teach you one thing they learned.')
              : tr('Sit together for one short set and ask how your child worked out an answer.')),
        ],
        if (percent != null) ...[
          const SizedBox(height: 16),
          Text(tr('Score each day'), style: muted),
          MiniBars(
            values: [for (final d in days) ((d['percent'] as int?) ?? 0).toDouble()],
            labels: _dayLabels(days),
            max: 100,
            color: Theme.of(context).colorScheme.primary,
            // a month of numbers would not fit above its bars
            valueLabel: (v) => v == 0 || days.length > 7 ? '' : '${v.round()}%',
          ),
          const SizedBox(height: 16),
          Text(tr('Practice sets each day'), style: muted),
          MiniBars(
            values: [for (final d in days) (d['sets'] as int).toDouble()],
            labels: _dayLabels(days),
            color: Theme.of(context).colorScheme.secondary,
            valueLabel: (v) => v == 0 || days.length > 7 ? '' : '${v.round()}',
          ),
          const SizedBox(height: 16),
          Text(tr('Score by subject'), style: muted),
          for (final s in (data['subjects'] as List).cast<Map>())
            if (s['percent'] != null)
              ChartBar(label: learningSubject(s['subject']), value: '${s['percent']}%', fraction: (s['percent'] as int) / 100, color: scoreColor(context, s['percent'] as int)),
        ],
      ]),
    );
  }

  /// Weekday letters for a week; every fifth day of the month for longer periods.
  List<String> _dayLabels(List<Map> days) => [
        for (final d in days.map((d) => DateTime.parse(d['date'] as String))) days.length <= 7 ? weekdayInitial(d.weekday) : (d.day % 5 == 0 ? '${d.day}' : ''),
      ];
}

/// A parent rewards learning with extra minutes today, a promise in words, or both.
class RewardCard extends ConsumerStatefulWidget {
  const RewardCard({required this.childId, required this.data, required this.onSent, super.key});
  final String childId;
  final Map<String, dynamic> data;
  final VoidCallback onSent;
  @override
  ConsumerState<RewardCard> createState() => _RewardState();
}

class _RewardState extends ConsumerState<RewardCard> {
  int _minutes = 15;
  bool _busy = false;
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    if (_minutes == 0 && _note.text.trim().isEmpty) return showError(context, tr('Choose extra minutes or write the reward.'));
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/children/${widget.childId}/learn/rewards', body: {'minutes': _minutes, 'note': _note.text.trim()});
      _note.clear();
      widget.onSent();
      if (mounted) showInfo(context, tr('Reward sent.'));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final o = widget.data['overview'] as Map;
    final percent = o['percent'] as int?;
    final rewards = (widget.data['rewards'] as List? ?? const []).cast<Map>();
    final muted = TextStyle(color: context.fg.muted);
    return SectionCard(
      icon: Icons.card_giftcard_rounded,
      title: tr('Reward your child'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        if (percent != null && percent >= 80 && (o['sets'] as int) >= 2)
          Text(tr('A good time for a reward: {percent}% right.', {'percent': percent}), style: const TextStyle(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        Wrap(spacing: 8, children: [
          for (final m in const [0, 10, 15, 30, 60])
            ChoiceChip(label: Text(m == 0 ? tr('No extra time') : tr('+{n} min', {'n': m})), selected: _minutes == m, onSelected: (_) => setState(() => _minutes = m)),
        ]),
        const SizedBox(height: 8),
        TextField(controller: _note, maxLength: 80, decoration: InputDecoration(labelText: tr('A promise, for example: football on Saturday'))),
        FilledButton(onPressed: _busy ? null : _send, child: Text(tr('Send reward'))),
        const SizedBox(height: 4),
        Text(tr('Your child sees it on their Learn screen. Extra minutes count today only.'), style: muted),
        if (rewards.isNotEmpty) ...[
          const SizedBox(height: 8),
          for (final r in rewards)
            Text([
              isoDay(DateTime.parse(r['at'] as String).toLocal()),
              if ((r['minutes'] as int) > 0) tr('+{n} min', {'n': r['minutes']}),
              if ('${r['note']}'.isNotEmpty) '${r['note']}',
            ].join(' · ')),
        ],
      ]),
    );
  }
}

/// Each child's own progress, one under another in the family's order. It is deliberately not a ranking.
class CompareChildrenScreen extends ConsumerStatefulWidget {
  const CompareChildrenScreen({super.key});
  @override
  ConsumerState<CompareChildrenScreen> createState() => _CompareState();
}

class _CompareState extends ConsumerState<CompareChildrenScreen> {
  String _period = 'week';

  @override
  Widget build(BuildContext context) {
    final children = ref.watch(familiesProvider).valueOrNull?.expand((f) => f.children).toList() ?? <Child>[];
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(tr('Compare your children'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        Text(tr('Children learn at different speeds and in different classes. Compare each child with their own earlier results, and keep this page to yourself.'), style: TextStyle(color: context.fg.muted)),
        const SizedBox(height: 12),
        Wrap(spacing: 8, children: [
          for (final p in const ['week', 'month'])
            ChoiceChip(label: Text(p == 'week' ? tr('Last 7 days') : tr('Last 30 days')), selected: _period == p, onSelected: (_) => setState(() => _period = p)),
        ]),
        const SizedBox(height: 12),
        _chart(children),
        for (final child in children) ...[const SizedBox(height: 12), _row(child)],
      ]),
    );
  }

  /// The same three measures for everyone, in the family's order.
  Widget _chart(List<Child> children) {
    final boards = [for (final c in children) (c, ref.watch(learnDashboardProvider('${c.id}|$_period')).valueOrNull)];
    final loaded = [for (final (c, d) in boards) if (d != null) (c, d['overview'] as Map)];
    if (loaded.isEmpty) return const SizedBox.shrink();
    final days = _period == 'week' ? 7 : 30;
    final mostSets = loaded.fold<int>(1, (m, e) => (e.$2['sets'] as int) > m ? e.$2['sets'] as int : m);
    final colors = [Theme.of(context).colorScheme.primary, Theme.of(context).colorScheme.secondary, context.fg.warn, context.fg.danger, context.fg.ok];
    Widget measure(String title, String Function(Map) value, double Function(Map) fraction) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 8),
          Text(title, style: TextStyle(color: context.fg.muted)),
          for (var i = 0; i < loaded.length; i++) ChartBar(label: loaded[i].$1.name, value: value(loaded[i].$2), fraction: fraction(loaded[i].$2), color: colors[i % colors.length]),
        ]);
    return SectionCard(
      icon: Icons.bar_chart_rounded,
      title: tr('At a glance'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        measure(tr('Right answers'), (o) => o['percent'] == null ? '–' : '${o['percent']}%', (o) => ((o['percent'] as int?) ?? 0) / 100),
        measure(tr('Days studied'), (o) => '${o['daysStudied']} / $days', (o) => (o['daysStudied'] as int) / days),
        measure(tr('Practice sets'), (o) => '${o['sets']}', (o) => (o['sets'] as int) / mostSets),
      ]),
    );
  }

  Widget _row(Child child) {
    final key = '${child.id}|$_period';
    return AsyncBody<Map<String, dynamic>>(
      value: ref.watch(learnDashboardProvider(key)),
      onRetry: () => ref.invalidate(learnDashboardProvider(key)),
      builder: (d) {
        final o = d['overview'] as Map;
        final a = d['activity'] as Map;
        final percent = o['percent'] as int?;
        final before = o['percentBefore'] as int?;
        final strong = d['strong'] as List, revise = d['revise'] as List;
        return SectionCard(
          icon: Icons.child_care_rounded,
          title: child.name,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (d['grade'] != null) Text(tr('Class: grade {grade}', {'grade': d['grade']})),
            if (percent == null)
              Text(tr('No practice in this period'))
            else ...[
              Text(tr('Right answers: {percent}%', {'percent': percent})),
              LinearProgressIndicator(value: percent / 100),
              if (before != null) Text(tr('In the period before: {percent}%', {'percent': before}), style: TextStyle(color: context.fg.muted)),
            ],
            Text(tr('Practice sets finished: {n}', {'n': o['sets']})),
            Text(tr('Days studied: {n}', {'n': o['daysStudied']})),
            if (a['secondsPerQuestion'] != null) Text(tr('About {n} seconds to answer each question.', {'n': a['secondsPerQuestion']})),
            if (strong.isNotEmpty) Text(tr('Strong: {topics}', {'topics': learningTopics(strong)})),
            if (revise.isNotEmpty) Text(tr('More practice would help: {topics}', {'topics': learningTopics(revise)})),
          ]),
        );
      },
    );
  }
}
