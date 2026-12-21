import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// The family owner lets FamilyGuard support read screen-time reports for 24 hours. Off unless turned on.
class SupportAccessCard extends ConsumerWidget {
  const SupportAccessCard({super.key, required this.me});
  final Map<String, dynamic>? me;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final owned = ((me?['families'] as List?) ?? const []).cast<Map<String, dynamic>>().where((f) => f['role'] == 'OWNER').toList();
    if (owned.isEmpty) return const SizedBox.shrink();
    final until = DateTime.tryParse('${owned.first['supportAccessUntil'] ?? ''}');
    final on = until != null && until.isAfter(DateTime.now());
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        icon: Icons.support_agent_rounded,
        title: tr('Support access'),
        child: SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(tr('Let support see screen-time reports')),
          subtitle: Text(tr('For 24 hours FamilyGuard staff can read your children\'s app names and screen time. Never location or camera. You can turn it off at any time.')),
          value: on,
          onChanged: (v) async {
            try {
              await ref.read(apiProvider).put('/families/${owned.first['id']}/support-access', body: {'enabled': v});
              await ref.read(authProvider.notifier).refreshMe();
            } catch (e) {
              if (context.mounted) showError(context, e);
            }
          },
        ),
      ),
    );
  }
}
