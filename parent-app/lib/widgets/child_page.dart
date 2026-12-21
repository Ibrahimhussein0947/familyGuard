import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/theme.dart';
import '../state/models.dart';
import '../state/providers.dart';
import 'common.dart';
import '../l10n/l10n.dart';

Future<void> showAddChildDialog(BuildContext context, WidgetRef ref) async {
  final name = TextEditingController();
  final year = TextEditingController();
  final formKey = GlobalKey<FormState>();
  final ok = await showDialog<bool>(
    context: context,
    builder: (ctx) => AlertDialog(
      title: Text(tr('Add a child')),
      content: Form(
        key: formKey,
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextFormField(
            controller: name, decoration: InputDecoration(labelText: tr('First name')), textCapitalization: TextCapitalization.words,
            validator: (v) => (v == null || v.trim().isEmpty) ? tr('Enter a name') : null,
          ),
          const SizedBox(height: 12),
          TextFormField(
            controller: year, decoration: InputDecoration(labelText: tr('Year of birth'), helperText: tr('Year only: we do not store full birth dates')),
            keyboardType: TextInputType.number,
            validator: (v) {
              final y = int.tryParse(v ?? '');
              return (y == null || y < 2000 || y > DateTime.now().year) ? tr('Enter a valid year') : null;
            },
          ),
        ]),
      ),
      actions: [
        TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
        FilledButton(
          style: FilledButton.styleFrom(minimumSize: const Size(100, 44)),
          onPressed: () { if (formKey.currentState!.validate()) Navigator.pop(ctx, true); },
          child: Text(tr('Add')),
        ),
      ],
    ),
  );
  if (ok != true) return;
  final familyId = ref.read(familyIdProvider);
  if (familyId == null || !context.mounted) return;
  try {
    final child = await ref.read(apiProvider).post('/families/$familyId/children', body: {'displayName': name.text.trim(), 'birthYear': int.parse(year.text)}) as Map<String, dynamic>;
    ref.invalidate(familiesProvider);
    ref.read(selectedChildIdProvider.notifier).state = child['id'] as String;
  } catch (e) {
    if (context.mounted) showError(context, e);
  }
}

/// Shared scaffold for the tab screens: app bar, child switcher, loading/error/no-child states.
class ChildPage extends ConsumerWidget {
  const ChildPage({required this.title, required this.builder, this.subtitle, this.actions, this.onRefresh, super.key});
  final String title;
  final String Function(Child)? subtitle;
  final Widget Function(BuildContext, Child) builder;
  final List<Widget>? actions;
  final Future<void> Function(Child)? onRefresh;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final fams = ref.watch(familiesProvider);
    final child = ref.watch(currentChildProvider);
    return Scaffold(
      appBar: AppBar(
        toolbarHeight: 72,
        flexibleSpace: DecoratedBox(
          decoration: BoxDecoration(
            gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: [context.fg.navy700, context.fg.navy900]),
            borderRadius: const BorderRadius.vertical(bottom: Radius.circular(24)),
          ),
        ),
        title: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(title, style: const TextStyle(fontSize: 22, fontWeight: FontWeight.w700)),
          if (child != null && subtitle != null) Text(subtitle!(child), style: const TextStyle(fontSize: 13, fontWeight: FontWeight.w400)),
        ]),
        actions: actions,
      ),
      body: fams.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => ErrorView(e, onRetry: () => ref.invalidate(familiesProvider)),
        data: (_) {
          if (child == null) {
            return EmptyState(
              icon: Icons.child_care, title: tr('Add your first child'),
              message: tr('Create a profile, then pair their phone to see screen time and set limits.'),
              action: FilledButton(onPressed: () => showAddChildDialog(context, ref), child: Text(tr('Add a child'))),
            );
          }
          return RefreshIndicator(
            onRefresh: () async {
              ref.invalidate(familiesProvider);
              await onRefresh?.call(child);
            },
            child: ListView(
              physics: const AlwaysScrollableScrollPhysics(),
              padding: const EdgeInsets.all(16),
              children: [const ChildSwitcher(), builder(context, child)],
            ),
          );
        },
      ),
    );
  }
}
