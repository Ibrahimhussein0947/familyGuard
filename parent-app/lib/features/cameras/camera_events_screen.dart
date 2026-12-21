import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

/// What one camera has seen. Only PERSON events alert; MOTION and UNKNOWN sit here for context.
/// The snapshot itself is fetched on demand, never embedded in the list.
class CameraEventsScreen extends ConsumerWidget {
  const CameraEventsScreen({required this.cameraId, super.key});
  final String cameraId;

  @override
  Widget build(BuildContext context, WidgetRef ref) => Scaffold(
        appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(tr('History'))),
        body: RefreshIndicator(
          onRefresh: () async => ref.invalidate(cameraEventsProvider(cameraId)),
          child: AsyncBody<List<Map<String, dynamic>>>(
            value: ref.watch(cameraEventsProvider(cameraId)),
            onRetry: () => ref.invalidate(cameraEventsProvider(cameraId)),
            builder: (events) => events.isEmpty
                ? ListView(children: [
                    EmptyState(icon: Icons.history, title: tr('Nothing yet'), message: tr('Events appear here once the camera\'s bridge sends in a snapshot.')),
                  ])
                : ListView.separated(
                    padding: const EdgeInsets.all(16), itemCount: events.length, separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (context, i) => _EventTile(cameraId: cameraId, event: events[i]),
                  ),
          ),
        ),
      );
}

class _EventTile extends ConsumerWidget {
  const _EventTile({required this.cameraId, required this.event});
  final String cameraId;
  final Map<String, dynamic> event;

  (IconData, ChipKind, String) get _presentation => switch (event['kind'] as String) {
        'PERSON' => (Icons.person, ChipKind.warn, tr('Person')),
        'MOTION' => (Icons.directions_run, ChipKind.info, tr('Motion')),
        _ => (Icons.help_outline, ChipKind.neutral, tr('Unclear')),
      };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final (icon, kind, label) = _presentation;
    final hasImage = event['hasImage'] as bool;
    return SectionCard(
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (hasImage)
          ClipRRect(
            borderRadius: BorderRadius.circular(10),
            child: SizedBox(
              width: 64, height: 64,
              child: _Thumbnail(cameraId: cameraId, eventId: event['id'] as String),
            ),
          )
        else
          Container(
            width: 64, height: 64,
            decoration: BoxDecoration(color: context.fg.border, borderRadius: BorderRadius.circular(10)),
            child: Icon(Icons.image_not_supported_outlined, color: context.fg.muted),
          ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [StatusChip(label, kind, icon: icon), const Spacer(), Text(ago(DateTime.parse(event['createdAt'] as String)), style: TextStyle(color: context.fg.muted, fontSize: 12))]),
            if (event['note'] != null) ...[const SizedBox(height: 6), Text(event['note'] as String)],
            if (!hasImage) ...[const SizedBox(height: 4), Text(tr('The snapshot was deleted after a few days, as FamilyGuard always does.'), style: TextStyle(color: context.fg.muted, fontSize: 12))],
          ]),
        ),
      ]),
    );
  }
}

class _Thumbnail extends ConsumerWidget {
  const _Thumbnail({required this.cameraId, required this.eventId});
  final String cameraId, eventId;

  @override
  Widget build(BuildContext context, WidgetRef ref) => FutureBuilder<Uint8List>(
        future: ref.read(apiProvider).download('/cameras/$cameraId/events/$eventId/snapshot'),
        builder: (context, snap) {
          if (!snap.hasData) return Container(color: context.fg.border, child: const Center(child: SizedBox(width: 18, height: 18, child: CircularProgressIndicator(strokeWidth: 2))));
          return GestureDetector(
            onTap: () => showDialog<void>(context: context, builder: (_) => Dialog(child: Image.memory(snap.data!))),
            child: Image.memory(snap.data!, fit: BoxFit.cover),
          );
        },
      );
}
