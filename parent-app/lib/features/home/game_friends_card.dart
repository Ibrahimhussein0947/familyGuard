import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

final gameFriendsProvider = FutureProvider.autoDispose.family<List<dynamic>, String>(
    (ref, childId) async => await ref.watch(apiProvider).get('/children/$childId/game-friends') as List<dynamic>);

/// Who the child may race in Brain Garden. Nothing is shared with another child until a parent on each side says yes.
class GameFriendsCard extends ConsumerWidget {
  const GameFriendsCard({required this.child, super.key});
  final Child child;

  Future<void> _do(BuildContext context, WidgetRef ref, Future<dynamic> Function() action) async {
    try {
      await action();
      ref.invalidate(gameFriendsProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final friends = ref.watch(gameFriendsProvider(child.id)).valueOrNull;
    final path = '/children/${child.id}/game-friends';
    return SectionCard(
      icon: Icons.landscape_rounded,
      title: tr('Game friends'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('In the Summit Race, friends see each other\'s first name and how high they climbed. There are no messages. Say yes only to a friend your child knows in real life.'),
            style: TextStyle(fontSize: 13, color: context.fg.muted)),
        if (friends != null && friends.isEmpty) Padding(padding: const EdgeInsets.only(top: 8), child: Text(tr('No friend requests yet.'))),
        for (final f in (friends ?? const []).cast<Map<String, dynamic>>())
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(f['name'] as String),
            subtitle: Text(f['approved'] != true
                ? tr('Waiting for your answer')
                : f['otherApproved'] == true
                    ? tr('Racing together')
                    : tr('Waiting for the other parent')),
            trailing: Wrap(spacing: 4, children: [
              if (f['approved'] != true)
                FilledButton(onPressed: () => _do(context, ref, () => ref.read(apiProvider).post('$path/${f['id']}/approve')), child: Text(tr('Allow'))),
              IconButton(
                tooltip: tr('Remove'),
                icon: const Icon(Icons.close),
                onPressed: () => _do(context, ref, () => ref.read(apiProvider).delete('$path/${f['id']}')),
              ),
            ]),
          ),
      ]),
    );
  }
}
