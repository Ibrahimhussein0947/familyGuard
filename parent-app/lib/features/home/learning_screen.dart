import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import 'learning_report.dart';

/// Keyed by "childId|period".
final learnDashboardProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>((ref, key) async {
  final [id, period] = key.split('|');
  return await ref.watch(apiProvider).get('/children/$id/learn/dashboard?period=$period') as Map<String, dynamic>;
});

String learningSubject(Object? s) => _subject(s);
String _subject(Object? s) => switch (s) {
      'math' => tr('Math'),
      'english' => tr('English'),
      'science' => tr('General Science'),
      'physics' => tr('Physics'),
      'chemistry' => tr('Chemistry'),
      'biology' => tr('Biology'),
      _ => '${s ?? ''}'.isEmpty ? '' : '${s.toString()[0].toUpperCase()}${s.toString().substring(1)}',
    };
/// Text a teacher wrote per language; English where there is none.
String _local(Object? text) => '${(text as Map)[L10n.current.code] ?? text['en'] ?? ''}';
String learningTopics(List list) => [for (final t in list.cast<Map>()) '${_subject(t['subject'])}: ${t['topic']}'].join(', ');
String _badge(Object? code) => switch (code) {
      'FIRST_PRACTICE' => tr('First practice set'),
      'TEN_SETS' => tr('Ten practice sets'),
      'STREAK_3' => tr('Three days in a row'),
      'STREAK_7' => tr('A whole week in a row'),
      'STRONG_TOPIC' => tr('A strong topic'),
      'IMPROVED' => tr('Getting better'),
      'FIRST_EXAM' => tr('First exam'),
      'EXAM_80' => tr('80% in an exam'),
      _ => tr('Weekly goal reached'),
    };

String _level(Object? l) => switch (l) {
      'STRONG' => tr('Strong'),
      'GETTING_THERE' => tr('Getting there'),
      'NEEDS_PRACTICE' => tr('Needs practice'),
      _ => tr('Just started'),
    };

/// My child's educational development: what the practice results show, goals and encouragement.
class LearningScreen extends StatelessWidget {
  const LearningScreen({super.key});
  @override
  Widget build(BuildContext context) => ChildPage(
        title: tr('Learning progress'),
        builder: (context, child) => _Dashboard(key: ValueKey(child.id), child: child),
      );
}

class _Dashboard extends ConsumerStatefulWidget {
  const _Dashboard({required this.child, super.key});
  final Child child;
  @override
  ConsumerState<_Dashboard> createState() => _DashboardState();
}

class _DashboardState extends ConsumerState<_Dashboard> {
  String _period = 'week';
  final _cheer = TextEditingController();

  @override
  void dispose() {
    _cheer.dispose();
    super.dispose();
  }

  Future<void> _put(String path, Map<String, dynamic> body) async {
    try {
      await ref.read(apiProvider).put('/children/${widget.child.id}/learn/$path', body: body);
      ref.invalidate(learnDashboardProvider('${widget.child.id}|$_period'));
      if (mounted) showInfo(context, tr('Saved.'));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final key = '${widget.child.id}|$_period';
    final async = ref.watch(learnDashboardProvider(key));
    final data = async.valueOrNull;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 12),
      Wrap(spacing: 8, children: [
        for (final p in const ['week', 'month'])
          ChoiceChip(
            label: Text(p == 'week' ? tr('Last 7 days') : tr('Last 30 days')),
            selected: _period == p,
            onSelected: (_) => setState(() => _period = p),
          ),
      ]),
      if ((ref.watch(familiesProvider).valueOrNull?.expand((f) => f.children).length ?? 0) > 1) ...[
        const SizedBox(height: 8),
        OutlinedButton.icon(
          onPressed: () => Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => const CompareChildrenScreen())),
          icon: const Icon(Icons.compare_arrows_rounded), label: Text(tr('Compare your children')),
        ),
      ],
      const SizedBox(height: 12),
      if (data == null)
        async.hasError ? ErrorView(async.error!, onRetry: () => ref.invalidate(learnDashboardProvider(key))) : const Center(child: CircularProgressIndicator())
      else
        ..._cards(context, data),
    ]);
  }

  List<Widget> _cards(BuildContext context, Map<String, dynamic> d) {
    final o = d['overview'] as Map;
    final percent = o['percent'] as int?;
    final before = o['percentBefore'] as int?;
    final improved = d['improved'] as List, strong = d['strong'] as List, revise = d['revise'] as List;
    final goals = (d['goals'] as List).cast<Map>();
    final mistakes = (d['mistakes'] as List? ?? const []).cast<Map>();
    final understood = (d['understanding'] as List? ?? const []).cast<Map>();
    final screen = d['screenMinutesPerDay'] as int?;
    final muted = TextStyle(color: context.fg.muted);
    return [
      // an older server sends neither
      if (d['activity'] != null) ...[
        LearningReportCard(name: widget.child.name, data: d),
        const SizedBox(height: 12),
        RewardCard(childId: widget.child.id, data: d, onSent: () => ref.invalidate(learnDashboardProvider('${widget.child.id}|$_period'))),
        const SizedBox(height: 12),
      ],
      SectionCard(
        icon: Icons.school_rounded,
        title: tr('Overview'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(d['grade'] == null ? tr('Your child has not chosen a class yet.') : tr('Class: grade {grade}', {'grade': d['grade']})),
          Text(tr('Practice sets finished: {n}', {'n': o['sets']})),
          if (percent != null) Text(tr('Right answers: {percent}%', {'percent': percent})),
          if (percent != null && before != null) Text(tr('In the period before: {percent}%', {'percent': before}), style: muted),
          Text(tr('Days studied: {n}', {'n': o['daysStudied']})),
          Text(tr('Questions to the tutor: {n}', {'n': o['questionsAsked']})),
          Text(tr('Extra minutes earned: {n}', {'n': o['minutesEarned']})),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.lightbulb_outline_rounded,
        title: tr('What the results show'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (improved.isEmpty && strong.isEmpty && revise.isEmpty) Text(tr('Not enough practice yet to say. A topic is judged after two practice sets.')),
          if (improved.isNotEmpty) Text(tr('Improving: {topics}', {'topics': learningTopics(improved)})),
          if (strong.isNotEmpty) Text(tr('Strong: {topics}', {'topics': learningTopics(strong)})),
          if (revise.isNotEmpty) Text(tr('More practice would help: {topics}', {'topics': learningTopics(revise)})),
        ]),
      ),
      if (understood.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(
          icon: Icons.psychology_rounded,
          title: tr('What your child understands'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('From answers over several days, not from one exam mark.'), style: muted),
            for (final (level, label) in [('SECURE', tr('Understands well')), ('LEARNED', tr('Learned, to check again in a few days')), ('LEARNING', tr('Still learning'))])
              if (understood.any((u) => u['level'] == level)) ...[
                const SizedBox(height: 8),
                Text(label, style: const TextStyle(fontWeight: FontWeight.w600)),
                for (final u in understood.where((u) => u['level'] == level)) Text('${_subject(u['subject'])}: ${_local(u['skill'])}'),
              ],
          ]),
        ),
      ],
      if (mistakes.isNotEmpty) ...[
        const SizedBox(height: 12),
        SectionCard(
          icon: Icons.handshake_rounded,
          title: tr('Where your child needs help'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            for (final m in mistakes) ...[
              Text('${_subject(m['subject'])}: ${_local(m['skill'])}', style: const TextStyle(fontWeight: FontWeight.w600)),
              Text(_local(m['description'])),
              Text(tr('Try this: {advice}', {'advice': _local(m['advice'])})),
              const SizedBox(height: 8),
            ],
          ]),
        ),
      ],
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.bar_chart_rounded,
        title: tr('Subjects and topics'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          for (final s in (d['subjects'] as List).cast<Map>())
            ExpansionTile(
              tilePadding: EdgeInsets.zero,
              childrenPadding: const EdgeInsets.only(bottom: 8),
              expandedCrossAxisAlignment: CrossAxisAlignment.start,
              title: Text(_subject(s['subject'])),
              subtitle: s['percent'] == null
                  ? Text(tr('No practice in this period'))
                  : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('${s['percent']}%'),
                      LinearProgressIndicator(value: (s['percent'] as int) / 100),
                    ]),
              children: [
                for (final t in (s['topics'] as List).cast<Map>()) Text('${t['topic']}: ${t['percent']}% (${_level(t['level'])})'),
              ],
            ),
        ]),
      ),
      if (d['wish'] != null) ...[
        const SizedBox(height: 12),
        SectionCard(
          icon: Icons.star_rounded,
          title: tr('Your child\'s wish'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${d['wish']['wish']}'),
            const SizedBox(height: 8),
            LinearProgressIndicator(value: (d['wish']['percent'] as int) / 100),
            Text(tr('{done} of {total} steps fulfilled', {'done': d['wish']['fulfilled'], 'total': d['wish']['total']})),
            for (final s in (d['wish']['steps'] as List).cast<Map>()) Text('${s['state'] == 'FULFILLED' ? '✓' : '·'} ${_subject(s['subject'])}: ${s['topic']}${s['percent'] == null ? '' : ' (${s['percent']}%)'}'),
          ]),
        ),
      ],
      if (d['target'] != null) ...[
        const SizedBox(height: 12),
        SectionCard(
          icon: Icons.flag_rounded,
          title: tr('Your child\'s goal'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text('${_subject(d['target']['subject'])}: ${d['target']['topic']} · ${d['target']['by']}'),
            const SizedBox(height: 8),
            LinearProgressIndicator(value: (d['target']['done'] as int) / (d['target']['total'] as int)),
            if (d['target']['bySkill'] == true) Text(tr('{done} of {total} skills learned', {'done': d['target']['done'], 'total': d['target']['total']})),
            if (d['target']['state'] == 'REACHED') Text(tr('Goal reached')),
            if (d['target']['state'] == 'PASSED') Text(tr('The date has passed')),
          ]),
        ),
      ],
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.assignment_turned_in_rounded,
        title: tr('Exams and achievements'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if ((d['exams'] as List? ?? const []).isEmpty) Text(tr('No exam finished in this period.')),
          for (final e in (d['exams'] as List? ?? const []).cast<Map>())
            Text('${e['day']} · ${e['mode'] == 'CHECK' ? '${tr('Skill check')}: ' : ''}${e['paper'] ?? _subject(e['subject'])}${e['topic'] == null ? '' : ' (${e['topic']})'}: ${tr('{right} of {total} right', {'right': e['score'], 'total': e['outOf']})}${e['late'] == true ? ' · ${tr('after time')}' : ''}'),
          if ((d['libraryStudied'] as int? ?? 0) > 0) Text(tr('Class library lessons studied: {count}', {'count': d['libraryStudied']})),
          for (final u in (d['upcomingExams'] as List? ?? const []).cast<Map>())
            Text(tr('Coming exam: {subject} on {date}', {'subject': _subject(u['subject']), 'date': u['date']})),
          if ((d['badges'] as List? ?? const []).isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(tr('Achievements: {list}', {'list': (d['badges'] as List).map(_badge).join(', ')})),
          ],
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.flag_rounded,
        title: tr('Weekly goals'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('Practice sets each week. Agree the number together; your child taps to agree on their phone.'), style: muted),
          for (final subject in {'math', 'english', 'science', for (final s in (d['subjects'] as List? ?? const []).cast<Map>()) s['subject'] as String}) ...[
            const SizedBox(height: 12),
            () {
              final goal = goals.where((g) => g['subject'] == subject).firstOrNull;
              return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(goal == null
                    ? _subject(subject)
                    : '${_subject(subject)}: ${tr('{done} of {target} this week', {'done': goal['done'], 'target': goal['target']})}, ${goal['agreed'] == true ? tr('agreed by your child') : tr('not agreed yet')}'),
                Wrap(spacing: 8, children: [
                  for (final n in <int>{0, 1, 3, 5, if (goal != null) goal['target'] as int})
                    ChoiceChip(
                      label: Text(n == 0 ? tr('No goal') : '$n'),
                      selected: (goal?['target'] ?? 0) == n,
                      onSelected: (_) => _put('goals', {'subject': subject, 'setsPerWeek': n}),
                    ),
                ]),
              ]);
            }(),
          ],
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.favorite_rounded,
        title: tr('Encourage your child'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          if (d['cheer'] != null) Text(tr('Shown to your child now: {message}', {'message': d['cheer']})),
          const SizedBox(height: 8),
          TextField(controller: _cheer, maxLength: 120, decoration: InputDecoration(labelText: tr('A few kind words'))),
          OutlinedButton(onPressed: () => _put('cheer', {'message': _cheer.text.trim()}), child: Text(tr('Send to my child'))),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.hourglass_bottom_rounded,
        title: tr('Screen time and study'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(screen == null ? tr('No screen time was measured in this period.') : tr('Screen time: about {minutes} minutes a day', {'minutes': screen})),
          Text(tr('Days studied: {n}', {'n': o['daysStudied']})),
          Text(tr('Results show learning better than time spent. You see results, never the words your child types to the tutor.'), style: muted),
        ]),
      ),
    ];
  }
}
