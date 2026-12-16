import 'dart:math';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';

String _pct(num p) => '${(p * 100).round()}%';

/// A random version-4 UUID. Each answer carries one, so a retry or an offline replay is counted once by the server.
String _uuid() {
  final r = Random.secure();
  final b = List<int>.generate(16, (_) => r.nextInt(256));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  final h = b.map((x) => x.toRadixString(16).padLeft(2, '0')).join();
  return '${h.substring(0, 8)}-${h.substring(8, 12)}-${h.substring(12, 16)}-${h.substring(16, 20)}-${h.substring(20)}';
}

/// Subjects a child can practise. The child has no login: a guardian opens this and sits with them or hands over the phone.
class LearnScreen extends ConsumerWidget {
  const LearnScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: 'Learn',
        subtitle: (c) => c.name,
        onRefresh: (c) async => ref.invalidate(learnSubjectsProvider),
        builder: (context, child) => AsyncBody<List<Map<String, dynamic>>>(
          value: ref.watch(learnSubjectsProvider),
          onRetry: () => ref.invalidate(learnSubjectsProvider),
          builder: (subjects) {
            if (subjects.isEmpty) {
              return const EmptyState(icon: Icons.menu_book_outlined, title: 'No subjects yet', message: 'An administrator has not added any learning content.');
            }
            return Column(children: [
              for (final s in subjects)
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: SectionCard(
                    onTap: () => context.push('/learn/${s['id']}'),
                    title: s['name'] as String,
                    trailing: const Icon(Icons.chevron_right),
                    child: Text((s['level'] as String).replaceAll('-', ' '), style: TextStyle(color: context.fg.muted)),
                  ),
                ),
            ]);
          },
        ),
      );
}

/// One subject: the recommended next step, with the reason, and an estimate of mastery per concept.
class LearnSubjectScreen extends ConsumerWidget {
  const LearnSubjectScreen({required this.subjectId, super.key});
  final String subjectId;

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: 'Learn',
        subtitle: (c) => c.name,
        onRefresh: (c) async {
          ref.invalidate(learnMasteryProvider((childId: c.id, subjectId: subjectId)));
          ref.invalidate(learnNextProvider((childId: c.id, subjectId: subjectId)));
        },
        builder: (context, child) {
          final key = (childId: child.id, subjectId: subjectId);
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            AsyncBody<Map<String, dynamic>>(
              value: ref.watch(learnNextProvider(key)),
              onRetry: () => ref.invalidate(learnNextProvider(key)),
              builder: (n) {
                final done = n['kind'] == 'DONE';
                return SectionCard(
                  title: done ? 'All mastered' : 'Next step',
                  trailing: done ? const StatusChip('Complete', ChipKind.ok, icon: Icons.check_circle) : null,
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(n['reason'] as String),
                    if (!done) ...[
                      const SizedBox(height: 12),
                      FilledButton.icon(
                        onPressed: () => context.push('/learn/$subjectId/practice'),
                        icon: const Icon(Icons.play_arrow),
                        label: const Text('Practice now'),
                      ),
                    ],
                  ]),
                );
              },
            ),
            const SizedBox(height: 12),
            AsyncBody<Map<String, dynamic>>(
              value: ref.watch(learnMasteryProvider(key)),
              onRetry: () => ref.invalidate(learnMasteryProvider(key)),
              builder: (m) => SectionCard(
                title: 'Progress',
                trailing: Text('${m['masteredCount']} of ${m['total']} mastered', style: TextStyle(color: context.fg.muted)),
                child: Column(children: [
                  for (final c in (m['concepts'] as List).cast<Map<String, dynamic>>()) _ConceptRow(concept: c),
                ]),
              ),
            ),
            const SizedBox(height: 12),
            Text(
              'Mastery is an estimate from the answers given, not a grade. It rises with correct answers and needs at least three answers before a concept counts as mastered. Time spent never counts.',
              style: TextStyle(fontSize: 12, color: context.fg.muted),
            ),
          ]);
        },
      );
}

class _ConceptRow extends StatelessWidget {
  const _ConceptRow({required this.concept});
  final Map<String, dynamic> concept;

  @override
  Widget build(BuildContext context) {
    final p = (concept['p'] as num).toDouble();
    final mastered = concept['mastered'] as bool;
    final evidence = concept['evidence'] as int;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(concept['name'] as String, style: const TextStyle(fontWeight: FontWeight.w600))),
          if (mastered) Icon(Icons.check_circle, size: 18, color: context.fg.ok),
          const SizedBox(width: 6),
          Text(evidence == 0 ? 'Not started' : _pct(p)),
        ]),
        const SizedBox(height: 6),
        LinearProgressIndicator(value: evidence == 0 ? 0 : p, minHeight: 6, borderRadius: BorderRadius.circular(3)),
        const SizedBox(height: 2),
        Text(concept['topic'] as String, style: TextStyle(fontSize: 12, color: context.fg.muted)),
      ]),
    );
  }
}

/// Practice one question at a time. The server picks the question and never sends the answer ahead of time.
class PracticeScreen extends ConsumerStatefulWidget {
  const PracticeScreen({required this.subjectId, super.key});
  final String subjectId;

  @override
  ConsumerState<PracticeScreen> createState() => _PracticeScreenState();
}

class _PracticeScreenState extends ConsumerState<PracticeScreen> {
  /// The first tap on a question fixes the option and the id. If saving fails, a retry resends the same pair, so the
  /// server counts it once and the screen cannot disagree with what was recorded.
  ({int index, String clientId})? _attempt;
  Map<String, dynamic>? _result;
  bool _busy = false;

  Future<void> _answer(LearnKey key, Map<String, dynamic> q, int index) async {
    final attempt = _attempt ??= (index: index, clientId: _uuid());
    setState(() => _busy = true);
    try {
      final r = await ref.read(apiProvider).post(
        '/children/${key.childId}/learning/answers',
        body: {'questionId': q['id'], 'chosenIndex': attempt.index, 'clientId': attempt.clientId},
      ) as Map<String, dynamic>;
      if (!mounted) return;
      setState(() {
        _result = r;
        _busy = false;
      });
      ref.invalidate(learnMasteryProvider(key));
    } catch (e) {
      if (!mounted) return;
      setState(() => _busy = false);
      showError(context, e);
    }
  }

  Future<void> _next(LearnKey key) async {
    setState(() {
      _attempt = null;
      _result = null;
      _busy = true;
    });
    try {
      ref.invalidate(learnNextProvider(key));
      await ref.read(learnNextProvider(key).future);
    } catch (e) {
      if (mounted) showError(context, e);
    }
    if (mounted) setState(() => _busy = false);
  }

  @override
  Widget build(BuildContext context) {
    final child = ref.watch(currentChildProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Practice')),
      body: child == null
          ? const EmptyState(icon: Icons.child_care, title: 'No child selected', message: 'Add a child first.')
          : ListView(padding: const EdgeInsets.all(16), children: [_body(context, (childId: child.id, subjectId: widget.subjectId))]),
    );
  }

  Widget _body(BuildContext context, LearnKey key) => AsyncBody<Map<String, dynamic>>(
        value: ref.watch(learnNextProvider(key)),
        onRetry: () => ref.invalidate(learnNextProvider(key)),
        builder: (n) {
          final q = n['question'] as Map<String, dynamic>?;
          if (n['kind'] == 'DONE') {
            return EmptyState(
              icon: Icons.emoji_events_outlined,
              title: 'All mastered',
              message: n['reason'] as String,
              action: FilledButton(onPressed: () => context.pop(), child: const Text('Back')),
            );
          }
          if (q == null) {
            return EmptyState(
              icon: Icons.help_outline,
              title: 'No questions yet',
              message: 'There are no practice questions for this concept yet.',
              action: FilledButton(onPressed: () => context.pop(), child: const Text('Back')),
            );
          }
          final options = (q['options'] as List).cast<String>();
          final result = _result;
          final chosen = _attempt?.index;
          final correctIndex = result?['correctIndex'] as int?;
          return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            SectionCard(title: 'Why this question', child: Text(n['reason'] as String, style: TextStyle(color: context.fg.muted))),
            const SizedBox(height: 12),
            SectionCard(child: Text(q['stem'] as String, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w600))),
            const SizedBox(height: 12),
            for (var i = 0; i < options.length; i++)
              Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: OutlinedButton(
                  style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(52), alignment: Alignment.centerLeft),
                  onPressed: (result != null || _busy) ? null : () => _answer(key, q, i),
                  child: Row(children: [
                    Expanded(child: Text(options[i])),
                    if (result != null && i == correctIndex) Icon(Icons.check_circle, color: context.fg.ok, semanticLabel: 'Correct answer'),
                    if (result != null && i == chosen && i != correctIndex) Icon(Icons.cancel, color: context.fg.danger, semanticLabel: 'Your answer'),
                  ]),
                ),
              ),
            if (result != null) ...[
              const SizedBox(height: 4),
              SectionCard(
                title: result['isCorrect'] == true ? 'Correct' : 'Not quite',
                trailing: StatusChip(result['isCorrect'] == true ? 'Correct' : 'Incorrect', result['isCorrect'] == true ? ChipKind.ok : ChipKind.warn,
                    icon: result['isCorrect'] == true ? Icons.check : Icons.close),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  if (result['explanation'] != null) Text(result['explanation'] as String),
                  const SizedBox(height: 8),
                  Text(
                    'Estimated mastery of this concept: ${_pct((result['mastery'] as Map<String, dynamic>)['p'] as num)}',
                    style: TextStyle(fontSize: 12, color: context.fg.muted),
                  ),
                ]),
              ),
              const SizedBox(height: 12),
              FilledButton(onPressed: _busy ? null : () => _next(key), child: const Text('Next question')),
            ],
          ]);
        },
      );
}
