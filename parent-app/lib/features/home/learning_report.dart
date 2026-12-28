import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import 'learning_screen.dart';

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
        if (days.length <= 7) ...[
          const SizedBox(height: 12),
          Text(tr('Practice sets each day'), style: muted),
          MiniBars(
            values: [for (final d in days) (d['sets'] as int).toDouble()],
            labels: [for (final d in days) weekdayInitial(DateTime.parse(d['date'] as String).weekday)],
            valueLabel: (v) => v == 0 ? '' : '${v.round()}',
          ),
        ],
      ]),
    );
  }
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
        for (final child in children) ...[const SizedBox(height: 12), _row(child)],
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
