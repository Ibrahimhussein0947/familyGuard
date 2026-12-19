import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Language choice in Settings. Each language is named in itself so anyone can find theirs.
class LanguageCard extends ConsumerWidget {
  const LanguageCard({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lang = ref.watch(langProvider);
    return SectionCard(
      icon: Icons.translate_rounded, title: tr('Language'),
      child: Column(children: [
        for (final l in AppLang.values)
          RadioListTile<AppLang>(
            contentPadding: EdgeInsets.zero, dense: true, value: l, groupValue: lang, title: Text(l.nativeName),
            onChanged: (v) { if (v != null) ref.read(langProvider.notifier).set(v); },
          ),
      ]),
    );
  }
}

/// Small language switch for the welcome screen, so a parent can pick theirs before signing up.
class LanguageMenuButton extends ConsumerWidget {
  const LanguageMenuButton({super.key, this.color});
  final Color? color;
  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final lang = ref.watch(langProvider);
    return PopupMenuButton<AppLang>(
      tooltip: tr('Language'),
      initialValue: lang,
      onSelected: (l) => ref.read(langProvider.notifier).set(l),
      itemBuilder: (_) => [for (final l in AppLang.values) PopupMenuItem(value: l, child: Text(l.nativeName))],
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
        child: Row(mainAxisSize: MainAxisSize.min, children: [Icon(Icons.language, size: 18, color: color), const SizedBox(width: 6), Text(lang.nativeName, style: TextStyle(color: color))]),
      ),
    );
  }
}
