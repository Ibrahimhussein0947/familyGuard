import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// "Unlock now": pauses bedtime, school time, study time and limits for a short while, without waiting for a request.
class UnlockCard extends ConsumerStatefulWidget {
  const UnlockCard({required this.child, required this.policy, super.key});
  final Child child;
  final Map<String, dynamic> policy;

  @override
  ConsumerState<UnlockCard> createState() => _UnlockCardState();
}

class _UnlockCardState extends ConsumerState<UnlockCard> {
  bool _busy = false;

  Future<void> _send(int? minutes) async {
    setState(() => _busy = true);
    try {
      final api = ref.read(apiProvider);
      final path = '/children/${widget.child.id}/unlock';
      if (minutes == null) {
        await api.delete(path);
      } else {
        await api.post(path, body: {'minutes': minutes});
      }
      ref.invalidate(policyProvider(widget.child.id));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final until = DateTime.tryParse(widget.policy['parentUnlockUntil'] as String? ?? '')?.toLocal();
    final open = until != null && until.isAfter(DateTime.now());
    return SectionCard(
      icon: Icons.lock_open_rounded,
      title: tr('Unlock now'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(
          open
              ? tr('Unlocked until {time}.', {'time': TimeOfDay.fromDateTime(until).format(context)})
              : tr('Pause bedtime, school time and limits for a short while. Blocked apps and websites stay blocked.'),
          style: TextStyle(color: context.fg.muted),
        ),
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (open)
            OutlinedButton(onPressed: _busy ? null : () => _send(null), child: Text(tr('Lock again')))
          else
            for (final m in const [15, 30, 60]) OutlinedButton(onPressed: _busy ? null : () => _send(m), child: Text(tr('{n} minutes', {'n': m}))),
        ]),
      ]),
    );
  }
}
