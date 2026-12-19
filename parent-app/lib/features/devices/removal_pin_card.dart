import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Checks a new removal password before it is sent. Returns the problem in plain words, or null if it is fine.
/// The server applies the same rules; this just saves a round trip.
String? validateRemovalPin(String pin, String confirm) {
  if (!RegExp(r'^\d{6,8}$').hasMatch(pin)) return 'Use 6 to 8 digits.';
  if (_isSimple(pin)) return 'Pick something that is not a simple pattern like 123456 or 000000.';
  if (pin != confirm) return 'The two passwords do not match.';
  return null;
}

bool _isSimple(String p) {
  if (RegExp(r'^(\d)\1+$').hasMatch(p)) return true;
  const asc = '01234567890123456789', desc = '98765432109876543210';
  return asc.contains(p) || desc.contains(p) || const ['123123', '121212', '112233'].contains(p);
}

/// Lets a guardian require a password before FamilyGuard can be removed from the child's phone.
class RemovalPinCard extends ConsumerWidget {
  const RemovalPinCard({required this.child, super.key});
  final Child child;

  Future<void> _set(BuildContext context, WidgetRef ref, {required bool change}) async {
    final value = await showDialog<String>(context: context, builder: (_) => _PinDialog(childName: child.name, change: change));
    if (value == null || !context.mounted) return;
    try {
      await ref.read(apiProvider).put('/children/${child.id}/removal-pin', body: {'pin': value});
      ref.invalidate(removalPinProvider(child.id));
      if (context.mounted) showInfo(context, 'Removal password saved. ${child.name}\'s phone will ask for it.');
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _clear(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Turn off the removal password?'),
        content: Text('${child.name}\'s phone will no longer ask for a password. Removal protection and your alerts stay as they are.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Keep it')),
          FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(96, 44)), onPressed: () => Navigator.pop(ctx, true), child: const Text('Turn off')),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      await ref.read(apiProvider).delete('/children/${child.id}/removal-pin');
      ref.invalidate(removalPinProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final status = ref.watch(removalPinProvider(child.id));
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        title: 'Removal password',
        trailing: status.maybeWhen(data: (s) => StatusChip(s['set'] == true ? 'On' : 'Off', s['set'] == true ? ChipKind.ok : ChipKind.neutral), orElse: () => null),
        child: status.when(
          loading: () => const Padding(padding: EdgeInsets.symmetric(vertical: 8), child: LinearProgressIndicator()),
          error: (e, _) => Text('Could not load this setting. Pull to refresh and try again.', style: TextStyle(color: context.fg.muted)),
          data: (s) {
            final isSet = s['set'] == true;
            final setAt = s['setAt'] is String ? DateTime.tryParse(s['setAt'] as String) : null;
            return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(
                isSet
                    ? 'Set ${setAt == null ? '' : ago(setAt)}. ${child.name}\'s phone asks for it before FamilyGuard can be removed. Five wrong tries lock removal for 15 minutes and you are told.'
                    : 'Ask for a password before FamilyGuard can be removed from ${child.name}\'s phone.',
              ),
              const SizedBox(height: 8),
              Text(
                'On a phone set up in managed mode this is a real lock. On other phones Android lets your child switch protection off in Settings without this password; you are still alerted the moment that happens.',
                style: TextStyle(fontSize: 12, color: context.fg.muted),
              ),
              const SizedBox(height: 8),
              Wrap(alignment: WrapAlignment.end, spacing: 4, children: [
                if (isSet) TextButton(onPressed: () => _clear(context, ref), child: Text('Turn off', style: TextStyle(color: context.fg.danger))),
                TextButton.icon(onPressed: () => _set(context, ref, change: isSet), icon: const Icon(Icons.password), label: Text(isSet ? 'Change password' : 'Set a password')),
              ]),
            ]);
          },
        ),
      ),
    );
  }
}

/// Owns its text controllers so they are disposed only after the dialog has fully closed. Pops the new password, or null.
class _PinDialog extends StatefulWidget {
  const _PinDialog({required this.childName, required this.change});
  final String childName;
  final bool change;
  @override
  State<_PinDialog> createState() => _PinDialogState();
}

class _PinDialogState extends State<_PinDialog> {
  final pin = TextEditingController();
  final again = TextEditingController();
  String? error;

  @override
  void dispose() { pin.dispose(); again.dispose(); super.dispose(); }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.change ? 'Change removal password' : 'Set a removal password'),
        content: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text('${widget.childName} must type this before FamilyGuard can be removed from their phone. Keep it to yourself and do not reuse a code you use elsewhere.', style: TextStyle(color: context.fg.muted)),
            const SizedBox(height: 12),
            TextField(
              controller: pin, obscureText: true, keyboardType: TextInputType.number, maxLength: 8,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: const InputDecoration(labelText: 'Password (6 to 8 digits)', counterText: ''),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: again, obscureText: true, keyboardType: TextInputType.number, maxLength: 8,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly],
              decoration: InputDecoration(labelText: 'Type it again', counterText: '', errorText: error),
            ),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          FilledButton(
            style: FilledButton.styleFrom(minimumSize: const Size(96, 44)),
            onPressed: () {
              final e = validateRemovalPin(pin.text, again.text);
              if (e != null) { setState(() => error = e); return; }
              Navigator.pop(context, pin.text);
            },
            child: const Text('Save'),
          ),
        ],
      );
}
