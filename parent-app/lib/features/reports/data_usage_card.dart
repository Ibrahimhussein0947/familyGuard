import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/app_icon.dart';
import '../../widgets/common.dart';

String fmtBytes(num b) => b >= 1e9 ? '${(b / 1e9).toStringAsFixed(1)} GB' : '${(b / 1e6).toStringAsFixed(1)} MB';

/// Which apps used the child's mobile data on one day. Nothing is shown until the phone has reported some.
class DataUsageCard extends ConsumerWidget {
  const DataUsageCard({required this.childId, required this.date, super.key});
  final String childId;
  final String date;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final data = ref.watch(dataUsageProvider((childId: childId, from: date, to: date))).valueOrNull;
    final apps = (data?['apps'] as List? ?? const []).cast<Map<String, dynamic>>();
    if (apps.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        icon: Icons.data_usage_rounded,
        title: tr('Mobile data'),
        trailing: Text(fmtBytes(data!['totalBytes'] as num), style: const TextStyle(fontWeight: FontWeight.w700)),
        child: Column(children: [
          for (final a in apps.take(10))
            Padding(
              padding: const EdgeInsets.symmetric(vertical: 6),
              child: Row(children: [
                ChildAppIcon(packageName: a['packageName'] as String, label: _name(a), size: 36),
                const SizedBox(width: 12),
                Expanded(child: Text(_name(a), style: const TextStyle(fontWeight: FontWeight.w600))),
                Text(fmtBytes(a['bytes'] as num), style: TextStyle(color: context.fg.muted, fontWeight: FontWeight.w600)),
              ]),
            ),
          Text(tr('Mobile data only, not Wi-Fi. The figures are close, not exact.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
        ]),
      ),
    );
  }

  String _name(Map<String, dynamic> a) => switch (a['packageName']) {
        'system.hotspot' => tr('Hotspot sharing'),
        'system.other' => tr('Phone system'),
        'com.familyguard.child' => 'FamilyGuard',
        _ => (a['label'] ?? a['packageName']) as String,
      };
}
