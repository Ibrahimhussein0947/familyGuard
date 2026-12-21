import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/push.dart';
import '../core/theme.dart';
import '../l10n/l10n.dart';
import '../state/providers.dart';

/// Shows alerts that arrive while the app is open, and takes the parent to the right screen when one is tapped.
class PushListener extends ConsumerStatefulWidget {
  const PushListener({super.key, required this.messenger, required this.onOpen, required this.child});
  final GlobalKey<ScaffoldMessengerState> messenger;
  final void Function(String route) onOpen;
  final Widget child;

  @override
  ConsumerState<PushListener> createState() => _PushListenerState();
}

class _PushListenerState extends ConsumerState<PushListener> {
  final _subs = <StreamSubscription<PushMessage>>[];
  PushMessage? _waiting; // tapped before sign-in was restored

  @override
  void initState() {
    super.initState();
    final push = ref.read(pushProvider);
    _subs.add(push.received.listen(_show));
    _subs.add(push.opened.listen(_open));
  }

  @override
  void dispose() {
    for (final s in _subs) {
      s.cancel();
    }
    super.dispose();
  }

  void _open(PushMessage m) {
    if (ref.read(authProvider).status != AuthStatus.loggedIn) {
      _waiting = m;
      return;
    }
    _refresh();
    final childId = m.data['childId'] as String?;
    if (childId != null) ref.read(selectedChildIdProvider.notifier).state = childId;
    widget.onOpen(m.isSos ? '/safety' : '/alerts');
  }

  void _refresh() {
    ref.invalidate(notificationsProvider);
    ref.invalidate(sosProvider);
  }

  void _show(PushMessage m) {
    _refresh();
    final messenger = widget.messenger.currentState;
    if (messenger == null) return;
    messenger.showSnackBar(SnackBar(
      backgroundColor: m.isSos ? context.fg.danger : null,
      // an SOS stays until the parent deals with it
      duration: m.isSos ? const Duration(days: 1) : const Duration(seconds: 6),
      showCloseIcon: true,
      content: Text('${m.title}\n${m.body}'),
      action: SnackBarAction(label: tr('Open'), onPressed: () => _open(m)),
    ));
  }

  @override
  Widget build(BuildContext context) {
    ref.listen(authProvider.select((s) => s.status), (_, status) {
      final m = _waiting;
      if (status == AuthStatus.loggedIn && m != null) {
        _waiting = null;
        // after the router has finished its own redirect to the home screen
        WidgetsBinding.instance.addPostFrameCallback((_) => _open(m));
      }
    });
    return widget.child;
  }
}
