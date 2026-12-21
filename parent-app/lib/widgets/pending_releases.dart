import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../l10n/l10n.dart';
import '../state/providers.dart';
import 'common.dart';

/// A warning while support is about to release a child's phone, with the button that stops it. Empty otherwise.
class PendingReleases extends ConsumerWidget {
  const PendingReleases({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final family = ref.watch(familyIdProvider);
    if (family == null) return const SizedBox.shrink();
    final waiting = ref.watch(pendingReleasesProvider(family)).valueOrNull ?? const [];
    return Column(children: [
      for (final r in waiting)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: SectionCard(
            highlight: true,
            icon: Icons.warning_amber_rounded,
            title: tr('Support will release a phone'),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('{device} ({child}) stops being protected on {time}. If you did not ask for this, cancel it now.', {
                'device': '${r['deviceName']}', 'child': '${r['childName']}', 'time': _when(DateTime.parse('${r['releaseAt']}')),
              })),
              const SizedBox(height: 10),
              FilledButton(
                onPressed: () async {
                  try {
                    await ref.read(apiProvider).post('/releases/${r['id']}/cancel');
                    ref.invalidate(pendingReleasesProvider(family));
                  } catch (e) {
                    if (context.mounted) showError(context, e);
                  }
                },
                child: Text(tr('Cancel the release')),
              ),
            ]),
          ),
        ),
    ]);
  }

  String _when(DateTime t) {
    final l = t.toLocal();
    return '${l.day}/${l.month} ${l.hour.toString().padLeft(2, '0')}:${l.minute.toString().padLeft(2, '0')}';
  }
}
