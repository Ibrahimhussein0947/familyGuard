import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

/// How often the family is told where the phone last was. The choices are fixed so a notification can never become
/// a stream of pings, and the hours are the family's own local time.
List<(int?, String)> get checkinChoices => [
  (null, tr('Off')), (60, tr('Every hour')), (120, tr('Every 2 hours')), (180, tr('Every 3 hours')), (240, tr('Every 4 hours')), (360, tr('Every 6 hours')), (720, tr('Twice a day')),
];

class LocationCheckinsCard extends ConsumerStatefulWidget {
  const LocationCheckinsCard({required this.child, super.key});
  final Child child;
  @override
  ConsumerState<LocationCheckinsCard> createState() => _CheckinsState();
}

class _CheckinsState extends ConsumerState<LocationCheckinsCard> {
  bool saving = false;

  Future<void> _save(Map<String, dynamic> body) async {
    setState(() => saving = true);
    try {
      await ref.read(apiProvider).put('/children/${widget.child.id}/location/checkins', body: body);
      ref.invalidate(locationCheckinsProvider(widget.child.id));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  Future<void> _pick(Map<String, dynamic> c, {required bool start}) async {
    final current = (start ? c['fromMinute'] : c['toMinute']) as int;
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: current ~/ 60, minute: current % 60));
    if (t == null || !mounted) return;
    final m = t.hour * 60 + t.minute;
    final from = start ? m : c['fromMinute'] as int;
    final to = start ? c['toMinute'] as int : m;
    if (from >= to) {
      showInfo(context, tr('The start time must be before the end time.'));
      return;
    }
    await _save({'minutes': c['minutes'], 'fromMinute': from, 'toMinute': to});
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.child.name;
    return AsyncBody<Map<String, dynamic>>(
      value: ref.watch(locationCheckinsProvider(widget.child.id)),
      onRetry: () => ref.invalidate(locationCheckinsProvider(widget.child.id)),
      builder: (c) {
        final minutes = c['minutes'] as int?;
        return SectionCard(
          icon: Icons.pin_drop_rounded, title: tr('Location check-ins'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Choose how often the family gets a notification saying where {v}\'s phone last was. It names a saved place such as School, and never shows coordinates on the lock screen.', {'v': name}),
                style: TextStyle(color: context.fg.muted, fontSize: 13)),
            const SizedBox(height: 10),
            Wrap(spacing: 8, runSpacing: 8, children: [
              for (final (value, label) in checkinChoices)
                ChoiceChip(label: Text(label), selected: minutes == value, onSelected: saving ? null : (_) => _save({'minutes': value})),
            ]),
            if (minutes != null) ...[
              const SizedBox(height: 8),
              ListTile(
                contentPadding: EdgeInsets.zero, dense: true, title: Text(tr('Only after')),
                trailing: Text(fmtClock(c['fromMinute'] as int), style: const TextStyle(fontWeight: FontWeight.w700)),
                onTap: saving ? null : () => _pick(c, start: true),
              ),
              ListTile(
                contentPadding: EdgeInsets.zero, dense: true, title: Text(tr('and before')),
                trailing: Text(fmtClock(c['toMinute'] as int), style: const TextStyle(fontWeight: FontWeight.w700)),
                onTap: saving ? null : () => _pick(c, start: false),
              ),
              Text(tr('Check-ins use your own time zone and only report location {v} already shares. Turning location sharing off stops them.', {'v': name}),
                  style: TextStyle(color: context.fg.muted, fontSize: 12)),
            ],
          ]),
        );
      },
    );
  }
}
