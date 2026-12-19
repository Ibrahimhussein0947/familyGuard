import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/api_client.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// The parent or guardian declaration, asked the first time an account is created with Google.
Future<bool> askGuardianConsent(BuildContext context, {String? email}) async {
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(tr('Create your account')),
      content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (email != null) Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(tr('Signing up as {email}', {'email': email}))),
        Text(tr('I am the parent or legal guardian of the children I will add, and I will tell them how their device is supervised.')),
      ]),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(120, 44)), onPressed: () => Navigator.pop(ctx, true), child: Text(tr('I confirm'))),
      ],
    ),
  );
  return ok == true;
}

/// "Or" line between the password form and the Google button.
class OrDivider extends StatelessWidget {
  const OrDivider({super.key});
  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(vertical: 14),
        child: Row(children: [const Expanded(child: Divider()), Padding(padding: const EdgeInsets.symmetric(horizontal: 12), child: Text(tr('or'))), const Expanded(child: Divider())]),
      );
}

/// Signs in, or signs up, with Google. Shown only when this build has a Google client id.
class GoogleButton extends ConsumerStatefulWidget {
  const GoogleButton({super.key});
  @override
  ConsumerState<GoogleButton> createState() => _GoogleButtonState();
}

class _GoogleButtonState extends ConsumerState<GoogleButton> {
  bool _busy = false;

  Future<void> _go() async {
    setState(() => _busy = true);
    try {
      final token = await ref.read(googleAuthProvider).idToken();
      if (token == null || !mounted) return; // the person closed Google's chooser
      final auth = ref.read(authProvider.notifier);
      try {
        await auth.loginWithGoogle(token);
      } on ApiException catch (e) {
        if (e.code != 'GUARDIAN_CONSENT_REQUIRED') rethrow;
        if (!mounted || !await askGuardianConsent(context)) return;
        await auth.loginWithGoogle(token, guardianConfirmed: true);
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (!ref.watch(googleAuthProvider).available) return const SizedBox.shrink();
    return Column(children: [
      const OrDivider(),
      OutlinedButton.icon(
        onPressed: _busy ? null : _go,
        icon: _busy ? const SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2)) : const Icon(Icons.account_circle_outlined),
        label: Text(tr('Continue with Google')),
      ),
    ]);
  }
}
