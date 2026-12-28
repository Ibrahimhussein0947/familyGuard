import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import 'game_friends_card.dart';

final phoneFreeProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, familyId) async => await ref.watch(apiProvider).get('/families/$familyId/phone-free') as Map<String, dynamic>);

final childExtrasProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, childId) async => await ref.watch(apiProvider).get('/children/$childId/extras') as Map<String, dynamic>);

final childLearnProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, childId) async => await ref.watch(apiProvider).get('/children/$childId/learn') as Map<String, dynamic>);

/// Things beyond limits: lessons, parents keeping a phone-free time too, questions that earn minutes, and a danger text message.
class ExtrasScreen extends StatelessWidget {
  const ExtrasScreen({super.key});
  @override
  Widget build(BuildContext context) => ChildPage(
        title: tr('Family extras'),
        builder: (context, child) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 12),
          const _PhoneFreeCard(),
          const SizedBox(height: 12),
          _ChildCards(key: ValueKey(child.id), child: child),
        ]),
      );
}

class _PhoneFreeCard extends ConsumerWidget {
  const _PhoneFreeCard();

  Future<void> _send(BuildContext context, WidgetRef ref, String familyId, Future<dynamic> Function() call) async {
    try {
      await call();
      ref.invalidate(phoneFreeProvider(familyId));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _choose(BuildContext context, WidgetRef ref, String familyId) async {
    final start = await showTimePicker(context: context, initialTime: const TimeOfDay(hour: 19, minute: 0), helpText: tr('Phone-free time starts'));
    if (start == null || !context.mounted) return;
    final end = await showTimePicker(context: context, initialTime: TimeOfDay(hour: (start.hour + 1) % 24, minute: start.minute), helpText: tr('Phone-free time ends'));
    if (end == null || !context.mounted) return;
    await _send(context, ref, familyId, () => ref.read(apiProvider).put('/families/$familyId/phone-free', body: {'startMinute': start.hour * 60 + start.minute, 'endMinute': end.hour * 60 + end.minute}));
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final familyId = ref.watch(familyIdProvider);
    final data = familyId == null ? null : ref.watch(phoneFreeProvider(familyId)).valueOrNull;
    String time(int m) => TimeOfDay(hour: m ~/ 60, minute: m % 60).format(context);
    final start = data?['startMinute'] as int?;
    return SectionCard(
      icon: Icons.family_restroom_rounded,
      title: tr('Parents keep the rules too'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          start == null ? tr('Choose a time when the whole family puts phones away. Your child sees whether you kept it.') : tr('Family phone-free time: {from} to {to}', {'from': time(start), 'to': time(data!['endMinute'] as int)}),
          style: TextStyle(color: context.fg.muted),
        ),
        if (start != null) ...[
          const SizedBox(height: 8),
          for (final p in data!['parents'] as List) Text(tr('{name}: kept it {kept} of {answered} days', {'name': (p as Map)['name'], 'kept': p['kept'], 'answered': p['answered']})),
          const SizedBox(height: 12),
          Text(tr('Did you keep it today?'), style: const TextStyle(fontWeight: FontWeight.w600)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, children: [
            for (final kept in const [true, false])
              ChoiceChip(
                label: Text(kept ? tr('I kept it') : tr('I missed it')),
                selected: data['keptToday'] == kept,
                onSelected: (_) => _send(context, ref, familyId!, () => ref.read(apiProvider).post('/families/$familyId/phone-free/today', body: {'kept': kept})),
              ),
          ]),
        ],
        const SizedBox(height: 12),
        if (familyId != null)
          Wrap(spacing: 8, runSpacing: 8, children: [
            OutlinedButton(onPressed: () => _choose(context, ref, familyId), child: Text(tr('Choose the time'))),
            if (start != null)
              TextButton(onPressed: () => _send(context, ref, familyId, () => ref.read(apiProvider).put('/families/$familyId/phone-free', body: {'startMinute': null, 'endMinute': null})), child: Text(tr('Switch off'))),
          ]),
      ]),
    );
  }
}

class _ChildCards extends ConsumerStatefulWidget {
  const _ChildCards({required this.child, super.key});
  final Child child;
  @override
  ConsumerState<_ChildCards> createState() => _ChildCardsState();
}

class _ChildCardsState extends ConsumerState<_ChildCards> {
  final _phone = TextEditingController();
  bool _filled = false;

  @override
  void dispose() {
    _phone.dispose();
    super.dispose();
  }

  Future<void> _save(Map<String, dynamic> body) async {
    try {
      await ref.read(apiProvider).put('/children/${widget.child.id}/extras', body: body);
      ref.invalidate(childExtrasProvider(widget.child.id));
      if (mounted) showInfo(context, tr('Saved.'));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(childExtrasProvider(widget.child.id)).valueOrNull;
    if (data == null) return const Center(child: CircularProgressIndicator());
    if (!_filled) {
      _phone.text = (data['sosSmsPhone'] as String?) ?? '';
      _filled = true;
    }
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      SectionCard(
        icon: Icons.school_rounded,
        title: tr('Answer to unlock'),
        child: SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(tr('Questions can earn extra time')),
          subtitle: Text(tr('5 right maths answers give 10 more minutes of daily limits, twice a day at most. Bedtime and school time do not change.')),
          value: data['quizEnabled'] == true,
          onChanged: (v) => _save({'quizEnabled': v}),
        ),
      ),
      const SizedBox(height: 12),
      if (data['gamesEnabled'] != false) ...[GameFriendsCard(child: widget.child), const SizedBox(height: 12)],
      SectionCard(
        icon: Icons.menu_book_rounded,
        title: tr('Learning helper'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(tr('New apps need my OK')),
            subtitle: Text(tr('An app installed or reinstalled from now on stays locked until you allow it on the Apps screen.')),
            value: data['approveNewApps'] == true,
            onChanged: (v) => _save({'approveNewApps': v}),
          ),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(tr('Brain Garden games')),
            subtitle: Text(tr('Small thinking games on your child\'s phone. They rest during bedtime and your other rules.')),
            value: data['gamesEnabled'] != false,
            onChanged: (v) => _save({'gamesEnabled': v}),
          ),
          if (data['gamesEnabled'] != false) ...[
            Text(tr('Game minutes a day')),
            Wrap(spacing: 8, children: [
              for (final m in const [5, 10, 15, 30, 45])
                ChoiceChip(label: Text('$m'), selected: (data['gamesMinutes'] ?? 15) == m, onSelected: (_) => _save({'gamesMinutes': m})),
            ]),
          ],
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(tr('Show the Learn button')),
            subtitle: Text(tr('Your child picks a class, practises and asks an AI tutor. 4 of 5 right earns 10 minutes. What your child types to the tutor is sent to an AI service and is not saved by FamilyGuard. The AI can be wrong.')),
            value: data['learnEnabled'] == true,
            onChanged: (v) => _save({'learnEnabled': v}),
          ),
          if (data['learnEnabled'] == true) ...[
            SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(tr('Allow homework photos and documents')),
              subtitle: Text(tr('Photos and pages are sent to an AI service. FamilyGuard keeps the text of documents, not photos. Turning this off deletes the documents.')),
              value: data['uploadsEnabled'] == true,
              onChanged: (v) => _save({'uploadsEnabled': v}),
            ),
            _LearnProgress(childId: widget.child.id),
          ],
          const SizedBox(height: 8),
          OutlinedButton(onPressed: () => context.push('/learning'), child: Text(tr('See learning progress and goals'))),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.data_usage_rounded,
        title: tr('Mobile data limit'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('When the limit is used up, mobile internet stops on your child\'s phone until tomorrow. Wi-Fi, calls and text messages still work. Your child must allow VPN in their app. The count can run a few minutes behind.'), style: TextStyle(color: context.fg.muted)),
          const SizedBox(height: 12),
          Wrap(spacing: 8, runSpacing: 8, children: [
            for (final mb in <int?>{null, 100, 250, 500, 1000, data['dataLimitMb'] as int?})
              ChoiceChip(
                label: Text(mb == null ? tr('No limit') : tr('{mb} MB a day', {'mb': mb})),
                selected: data['dataLimitMb'] == mb,
                onSelected: (_) => _save({'dataLimitMb': mb}),
              ),
          ]),
        ]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.sos_rounded,
        title: tr('Danger help without internet'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('Your child presses the power button 4 times quickly. The phone texts its location to this number, without showing anything. Your child must allow text messages in their app. Not every phone model supports this, so test it together.'), style: TextStyle(color: context.fg.muted)),
          const SizedBox(height: 12),
          TextField(controller: _phone, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Phone number to text'), hintText: '+251911234567')),
          const SizedBox(height: 12),
          OutlinedButton(onPressed: () => _save({'sosSmsPhone': _phone.text.trim().isEmpty ? null : _phone.text.replaceAll(' ', '')}), child: Text(tr('Save'))),
        ]),
      ),
    ]);
  }
}

class _LearnProgress extends ConsumerWidget {
  const _LearnProgress({required this.childId});
  final String childId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(childLearnProvider(childId)).valueOrNull;
    if (data == null || data['subjects'] == null) return const SizedBox.shrink();
    String name(Object? s) => switch (s) { 'math' => tr('Math'), 'english' => tr('English'), 'physics' => tr('Physics'), 'chemistry' => tr('Chemistry'), 'biology' => tr('Biology'), _ => tr('General Science') };
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(data['grade'] == null ? tr('Your child has not chosen a class yet.') : tr('Class: grade {grade}', {'grade': data['grade']})),
      for (final s in (data['subjects'] as List).cast<Map>())
        if ((s['sets'] as int) > 0) Text(tr('{subject}: {right} of {total} right in the last 30 days', {'subject': name(s['subject']), 'right': s['right'], 'total': s['of']})),
    ]);
  }
}
