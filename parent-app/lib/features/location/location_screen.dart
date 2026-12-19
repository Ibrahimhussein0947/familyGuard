import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import 'checkins_card.dart';

/// Last-known location per device, not a live tracker: the phone reports roughly once per sync pass (about every
/// 15 seconds while active, up to 15 minutes otherwise), and only while a guardian has turned sharing on AND the
/// child has granted the location permission on their phone.
class LocationScreen extends ConsumerWidget {
  const LocationScreen({super.key});

  Future<void> _setSharing(BuildContext context, WidgetRef ref, Child child, bool enabled) async {
    try {
      await ref.read(apiProvider).put('/children/${child.id}/location-sharing', body: {'enabled': enabled});
      ref.invalidate(policyProvider(child.id));
      ref.invalidate(latestLocationProvider(child.id));
      ref.invalidate(locationCheckinsProvider(child.id));
      if (context.mounted) {
        showInfo(context, enabled ? '${child.name} will be asked to allow location on their phone. It starts once they agree.' : 'Location sharing turned off. Past locations are not deleted by this.');
      }
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: 'Location',
        subtitle: (c) => c.name,
        onRefresh: (c) async {
          ref.invalidate(policyProvider(c.id));
          ref.invalidate(latestLocationProvider(c.id));
        },
        builder: (context, child) {
          final policy = ref.watch(policyProvider(child.id)).valueOrNull;
          final sharing = (policy?['locationSharingEnabled'] as bool?) ?? false;
          return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            SectionCard(
              title: 'Share location',
              child: SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: sharing,
                title: Text(sharing ? 'On' : 'Off'),
                subtitle: Text(sharing
                    ? '${child.name} is asked to allow it on their phone before anything is shared.'
                    : 'Off by default. Turning this on asks ${child.name} to allow it on their phone; nothing is shared until they agree.'),
                onChanged: policy == null ? null : (v) => _setSharing(context, ref, child, v),
              ),
            ),
            const SizedBox(height: 12),
            if (sharing) ...[
              AsyncBody<Map<String, dynamic>>(
                value: ref.watch(latestLocationProvider(child.id)),
                onRetry: () => ref.invalidate(latestLocationProvider(child.id)),
                builder: (r) => _Devices(devices: (r['devices'] as List).cast<Map<String, dynamic>>()),
              ),
              const SizedBox(height: 12),
              LocationCheckinsCard(child: child),
              const SizedBox(height: 12),
              _History(childId: child.id),
            ] else
              SectionCard(child: Text('Turn sharing on above to see where ${child.name}\'s phone was last.', style: TextStyle(color: context.fg.muted))),
            const SizedBox(height: 12),
            Text(
              'This shows the last known location, updated roughly every 15 minutes while the phone is online — it is not a live, real-time tracker. Locations are kept for 14 days.',
              style: TextStyle(fontSize: 12, color: context.fg.muted),
            ),
          ]);
        },
      );
}

class _Devices extends StatelessWidget {
  const _Devices({required this.devices});
  final List<Map<String, dynamic>> devices;

  Future<void> _openMaps(double lat, double lng) =>
      launchUrl(Uri.parse('https://www.google.com/maps/search/?api=1&query=$lat,$lng'), mode: LaunchMode.externalApplication);

  @override
  Widget build(BuildContext context) {
    if (devices.isEmpty) return SectionCard(child: Text('No paired device yet.', style: TextStyle(color: context.fg.muted)));
    return Column(children: [
      for (final d in devices)
        Padding(
          padding: const EdgeInsets.only(bottom: 12),
          child: SectionCard(
            title: d['deviceName'] as String,
            trailing: _statusChip(d),
            child: d['latitude'] == null
                ? Text(
                    (d['locationPermission'] as bool) ? 'Waiting for the first update from this phone.' : 'Waiting for the location permission to be granted on this phone.',
                    style: TextStyle(color: context.fg.muted),
                  )
                : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('${(d['latitude'] as num).toStringAsFixed(5)}, ${(d['longitude'] as num).toStringAsFixed(5)}'
                        '${d['accuracyM'] != null ? '  (±${(d['accuracyM'] as num).round()} m)' : ''}'),
                    const SizedBox(height: 8),
                    OutlinedButton.icon(
                      onPressed: () => _openMaps((d['latitude'] as num).toDouble(), (d['longitude'] as num).toDouble()),
                      icon: const Icon(Icons.map_outlined), label: const Text('Open in Maps'),
                    ),
                  ]),
          ),
        ),
    ]);
  }

  Widget _statusChip(Map<String, dynamic> d) {
    if (d['latitude'] != null) return StatusChip('Last known ${ago(DateTime.parse(d['capturedAt'] as String))}', ChipKind.ok, icon: Icons.my_location);
    if (d['locationPermission'] as bool) return const StatusChip('Waiting for first update', ChipKind.neutral, icon: Icons.hourglass_empty);
    return const StatusChip('Waiting for permission', ChipKind.warn, icon: Icons.location_off);
  }
}

class _History extends ConsumerStatefulWidget {
  const _History({required this.childId});
  final String childId;
  @override
  ConsumerState<_History> createState() => _HistoryState();
}

class _HistoryState extends ConsumerState<_History> {
  // Computed once: a fresh DateTime.now() on every build would change the provider's family key on every
  // rebuild, tearing down the in-flight (autoDispose) request before it ever gets to finish.
  late final DateTime _now = DateTime.now();

  @override
  Widget build(BuildContext context) {
    final range = (childId: widget.childId, from: _now.subtract(const Duration(hours: 24)).toIso8601String(), to: _now.toIso8601String());
    final value = ref.watch(locationHistoryProvider(range));
    return AsyncBody<List<Map<String, dynamic>>>(
      value: value,
      onRetry: () => ref.invalidate(locationHistoryProvider),
      builder: (fixes) => SectionCard(
        title: 'Last 24 hours',
        child: fixes.isEmpty
            ? Text('No locations recorded yet.', style: TextStyle(color: context.fg.muted))
            : Column(children: [
                for (final f in fixes.reversed.take(20))
                  Padding(
                    padding: const EdgeInsets.symmetric(vertical: 4),
                    child: Row(children: [
                      Expanded(child: Text('${(f['latitude'] as num).toStringAsFixed(5)}, ${(f['longitude'] as num).toStringAsFixed(5)}')),
                      Text(ago(DateTime.parse(f['capturedAt'] as String)), style: TextStyle(color: context.fg.muted, fontSize: 12)),
                    ]),
                  ),
              ]),
      ),
    );
  }
}
