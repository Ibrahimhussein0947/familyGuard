import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Connect or disconnect the parent's Google account. Hidden when this build has no Google client id and nothing is connected.
class GoogleAccountCard extends ConsumerWidget {
  const GoogleAccountCard({super.key, required this.me});
  final Map<String, dynamic>? me;

  Future<void> _connect(BuildContext context, WidgetRef ref) async {
    try {
      final token = await ref.read(googleAuthProvider).idToken();
      if (token == null) return;
      await ref.read(apiProvider).post('/auth/google/link', body: {'idToken': token});
      await ref.read(authProvider.notifier).refreshMe();
      if (context.mounted) showInfo(context, tr('Google is connected. You can now sign in with it.'));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _disconnect(BuildContext context, WidgetRef ref) async {
    try {
      await ref.read(apiProvider).delete('/auth/google/link');
      await ref.read(googleAuthProvider).signOut();
      await ref.read(authProvider.notifier).refreshMe();
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final linked = me?['googleLinked'] == true;
    final hasPassword = me?['hasPassword'] != false;
    if (!linked && !ref.watch(googleAuthProvider).available) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        icon: Icons.account_circle_rounded, title: tr('Google account'),
        trailing: StatusChip(linked ? tr('Connected') : tr('Not connected'), linked ? ChipKind.ok : ChipKind.neutral),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(linked ? tr('You can sign in with Google or with your password.') : tr('Connect Google to sign in without typing your password.')),
          if (linked && !hasPassword) ...[
            const SizedBox(height: 6),
            Text(tr('Google is the only way into this account, so it cannot be disconnected.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
          ],
          Align(
            alignment: Alignment.centerRight,
            child: linked
                ? (hasPassword ? TextButton(onPressed: () => _disconnect(context, ref), child: Text(tr('Disconnect Google'), style: TextStyle(color: context.fg.danger))) : const SizedBox.shrink())
                : TextButton.icon(onPressed: () => _connect(context, ref), icon: const Icon(Icons.link), label: Text(tr('Connect Google'))),
          ),
        ]),
      ),
    );
  }
}
