import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';

final phoneFreeProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, familyId) async => await ref.watch(apiProvider).get('/families/$familyId/phone-free') as Map<String, dynamic>);

final childExtrasProvider = FutureProvider.autoDispose.family<Map<String, dynamic>, String>(
    (ref, childId) async => await ref.watch(apiProvider).get('/children/$childId/extras') as Map<String, dynamic>);

/// Three things beyond limits: parents keeping a phone-free time too, questions that earn minutes, and a danger text message.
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
