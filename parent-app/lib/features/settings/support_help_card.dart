import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

String _clock(DateTime t) {
  final l = t.toLocal();
  return '${l.day}/${l.month} ${l.hour.toString().padLeft(2, '0')}:${l.minute.toString().padLeft(2, '0')}';
}

/// The family owner lets FamilyGuard support change settings for 1 or 24 hours. Off unless turned on; every change is listed here.
class SupportHelpCard extends ConsumerStatefulWidget {
  const SupportHelpCard({super.key, required this.me});
  final Map<String, dynamic>? me;
  @override
  ConsumerState<SupportHelpCard> createState() => _SupportHelpCardState();
}

class _SupportHelpCardState extends ConsumerState<SupportHelpCard> {
  Map<String, dynamic>? _log;

  String? get _familyId {
    final owned = ((widget.me?['families'] as List?) ?? const []).cast<Map<String, dynamic>>().where((f) => f['role'] == 'OWNER');
    return owned.isEmpty ? null : owned.first['id'] as String;
  }

  Future<void> _load() async {
    final id = _familyId;
    if (id == null) return;
    try {
      final r = await ref.read(apiProvider).get('/families/$id/support-help');
      if (mounted) setState(() => _log = Map<String, dynamic>.from(r as Map));
    } catch (_) {}
  }

  @override
  void initState() {
    super.initState();
    _load();
  }

  Future<void> _set(int hours) async {
    try {
      await ref.read(apiProvider).put('/families/$_familyId/support-help', body: {'hours': hours});
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    if (_familyId == null) return const SizedBox.shrink();
    final until = DateTime.tryParse('${_log?['supportHelpUntil'] ?? ''}');
    final on = until != null && until.isAfter(DateTime.now());
    final changes = ((_log?['changes'] as List?) ?? const []).cast<Map<String, dynamic>>();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        icon: Icons.handyman_rounded,
        title: tr('Let support help me'),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(tr('Support can change limits, app blocks, bedtime and website rules for you. They can never see location, camera or calls, or use find-phone or erase. You see every change below and can stop it at any time.')),
          const SizedBox(height: 10),
          if (on) ...[
            Text(tr('Help is on until {time}', {'time': _clock(until)}), style: const TextStyle(fontWeight: FontWeight.w700)),
            const SizedBox(height: 8),
            OutlinedButton(onPressed: () => _set(0), child: Text(tr('Turn off'))),
          ] else
            Wrap(spacing: 8, runSpacing: 8, children: [
              FilledButton(onPressed: () => _set(1), child: Text(tr('Allow for 1 hour'))),
              OutlinedButton(onPressed: () => _set(24), child: Text(tr('Allow for 24 hours'))),
            ]),
          const SizedBox(height: 12),
          Text(tr('Changes made by support'), style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 4),
          if (changes.isEmpty) Text(tr('Nothing yet')),
          for (final c in changes)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text('${_clock(DateTime.parse('${c['at']}'))}  ${tr('{what} for {child}: {why}', {'what': '${c['what']}', 'child': '${c['child']}', 'why': '${c['why']}'})}'),
            ),
        ]),
      ),
    );
  }
}
