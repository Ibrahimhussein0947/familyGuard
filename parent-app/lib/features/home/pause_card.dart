import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// "Pause now": covers the child's phone for a bounded time. The end time travels in the signed policy, so the
/// phone lifts the pause by itself even if it is offline when the time is up. Essentials (phone, home) keep working.
class PauseCard extends ConsumerStatefulWidget {
  const PauseCard({super.key, required this.child});
  final Child child;

  @override
  ConsumerState<PauseCard> createState() => _PauseCardState();
}

class _PauseCardState extends ConsumerState<PauseCard> {
  bool _busy = false;
  static const _choices = [(15, '15 min'), (30, '30 min'), (60, '1 hour'), (120, '2 hours')];

  Future<void> _run(Future<dynamic> Function() call, String done) async {
    setState(() => _busy = true);
    try {
      await call();
      ref.invalidate(policyProvider(widget.child.id));
      if (mounted) showInfo(context, done);
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final child = widget.child;
    final policy = ref.watch(policyProvider(child.id)).valueOrNull;
    final raw = policy?['pausedUntil'];
    final until = raw is String ? DateTime.tryParse(raw)?.toLocal() : null;
    final active = until != null && until.isAfter(DateTime.now());
    final api = ref.read(apiProvider);

    if (active) {
      return SectionCard(
        title: 'Phone paused',
        trailing: const StatusChip('Paused', ChipKind.warn, icon: Icons.pause_circle),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text('${child.name}\'s phone is paused until ${fmtClock(until.hour * 60 + until.minute)}. Phone calls and the home screen still work.',
              style: TextStyle(color: context.fg.muted)),
          const SizedBox(height: 4),
          Text('The phone applies this as soon as it is online, and lifts it by itself at that time.', style: TextStyle(fontSize: 12, color: context.fg.muted)),
          const SizedBox(height: 12),
          FilledButton.icon(
            onPressed: _busy ? null : () => _run(() => api.delete('/children/${child.id}/pause'), 'Pause ended. ${child.name} can use the phone again.'),
            icon: const Icon(Icons.play_arrow),
            label: const Text('Resume now'),
          ),
        ]),
      );
    }

    return SectionCard(
      title: 'Pause phone',
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Cover ${child.name}\'s phone right now, for dinner, homework or a talk. It ends by itself.', style: TextStyle(color: context.fg.muted)),
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 8, children: [
          for (final (minutes, label) in _choices)
            OutlinedButton(
              onPressed: _busy ? null : () => _run(() => api.put('/children/${child.id}/pause', body: {'minutes': minutes}), 'Pause sent for $label.'),
              child: Text(label),
            ),
        ]),
      ]),
    );
  }
}
