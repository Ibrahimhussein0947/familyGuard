import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import '../../l10n/l10n.dart';

/// Everything about keeping the child safe in one place. Principles that show in the wording:
/// nothing here reads messages or page content, every alert says what was observed and nothing more,
/// and a feature that depends on something else (zones need location sharing) says so instead of looking active.
class SafetyScreen extends ConsumerWidget {
  const SafetyScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: tr('Safety'),
        subtitle: (c) => c.name,
        onRefresh: (c) async {
          ref.invalidate(sosProvider(c.id));
          ref.invalidate(safeZonesProvider(c.id));
          ref.invalidate(safetySignalsProvider(c.id));
          ref.invalidate(webSummaryProvider);
          ref.invalidate(trustedContactsProvider(c.id));
          ref.invalidate(contactRequestsProvider(c.id));
        },
        builder: (context, child) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _SosSection(child: child),
          const SizedBox(height: 12),
          _SignalsSection(child: child),
          const SizedBox(height: 12),
          _ZonesSection(child: child),
          const SizedBox(height: 12),
          _BatterySection(child: child),
          const SizedBox(height: 12),
          _WebSection(child: child),
          const SizedBox(height: 12),
          _ContactRequests(child: child),
          _TrustedSection(child: child),
          const SizedBox(height: 12),
          SectionCard(
            icon: Icons.phone_in_talk_outlined, title: tr('Calls'), onTap: () => context.push('/calls'),
            trailing: const Icon(Icons.chevron_right),
            child: Text(tr('Block numbers, quiet hours for calls, who called, and ask {child} to call you.', {'child': child.name}), style: TextStyle(fontSize: 13, color: context.fg.muted)),
          ),
        ]),
      );
}

Future<void> _openMaps(double lat, double lng) =>
    launchUrl(Uri.parse('https://www.google.com/maps/search/?api=1&query=$lat,$lng'), mode: LaunchMode.externalApplication);

// ───────── SOS ─────────
class _SosSection extends ConsumerWidget {
  const _SosSection({required this.child});
  final Child child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return AsyncBody<List<Map<String, dynamic>>>(
      value: ref.watch(sosProvider(child.id)),
      onRetry: () => ref.invalidate(sosProvider(child.id)),
      builder: (list) {
        final open = list.where((a) => a['acknowledgedAt'] == null).toList();
        return SectionCard(
          icon: Icons.sos_rounded, title: tr('SOS alerts'),
          trailing: open.isEmpty ? StatusChip(tr('None open'), ChipKind.ok, icon: Icons.check) : StatusChip(tr('{open} open', {'open': open.length}), ChipKind.bad, icon: Icons.sos),
          child: list.isEmpty
              ? Text(tr('{child} can press SOS in the FamilyGuard app to send you an alert with their location. None so far.', {'child': child.name}), style: TextStyle(color: context.fg.muted))
              : Column(children: [
                  for (final a in list.take(5))
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 6),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Icon(Icons.sos, color: a['acknowledgedAt'] == null ? context.fg.danger : context.fg.muted),
                        const SizedBox(width: 10),
                        Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text('${ago(DateTime.parse(a['createdAt'] as String))}${a['message'] != null ? ': "${a['message']}"' : ''}', style: const TextStyle(fontWeight: FontWeight.w600)),
                          Text(a['latitude'] == null ? tr('No location was available.') : '${(a['latitude'] as num).toStringAsFixed(5)}, ${(a['longitude'] as num).toStringAsFixed(5)}',
                              style: TextStyle(fontSize: 12, color: context.fg.muted)),
                          Wrap(spacing: 8, children: [
                            if (a['latitude'] != null)
                              TextButton.icon(onPressed: () => _openMaps((a['latitude'] as num).toDouble(), (a['longitude'] as num).toDouble()), icon: const Icon(Icons.map_outlined, size: 18), label: Text(tr('Open in Maps'))),
                            if (a['acknowledgedAt'] == null)
                              TextButton(
                                onPressed: () async {
                                  try {
                                    await ref.read(apiProvider).post('/sos/${a['id']}/acknowledge');
                                    ref.invalidate(sosProvider(child.id));
                                  } catch (e) {
                                    if (context.mounted) showError(context, e);
                                  }
                                },
                                child: Text(tr("I've seen this")),
                              ),
                          ]),
                        ])),
                      ]),
                    ),
                ]),
        );
      },
    );
  }
}

// ───────── signals ─────────
class _SignalsSection extends ConsumerWidget {
  const _SignalsSection({required this.child});
  final Child child;

  @override
  Widget build(BuildContext context, WidgetRef ref) => AsyncBody<List<Map<String, dynamic>>>(
        value: ref.watch(safetySignalsProvider(child.id)),
        onRetry: () => ref.invalidate(safetySignalsProvider(child.id)),
        builder: (list) => SectionCard(
          icon: Icons.notifications_active_rounded, title: tr('Safety signals'),
          trailing: list.isEmpty ? StatusChip(tr('Nothing to review'), ChipKind.ok, icon: Icons.check) : StatusChip(tr('{list} to review', {'list': list.length}), ChipKind.warn),
          child: list.isEmpty
              ? Text(tr('New apps and unusually high screen time show up here. FamilyGuard never reads messages.'), style: TextStyle(color: context.fg.muted))
              : Column(children: [
                  for (final s in list)
                    ListTile(
                      contentPadding: EdgeInsets.zero,
                      leading: Icon(switch (s['kind']) { 'NEW_APP' => Icons.new_releases_outlined, 'WEB_BLOCKED' => Icons.shield_rounded, _ => Icons.trending_up }, color: context.fg.warn),
                      title: Text(s['title'] as String),
                      subtitle: Text('${s['detail']}\n${ago(DateTime.parse(s['createdAt'] as String))}'),
                      isThreeLine: true,
                      trailing: TextButton(
                        onPressed: () async {
                          try {
                            await ref.read(apiProvider).post('/safety-signals/${s['id']}/dismiss');
                            ref.invalidate(safetySignalsProvider(child.id));
                          } catch (e) {
                            if (context.mounted) showError(context, e);
                          }
                        },
                        child: Text(tr('Dismiss')),
                      ),
                    ),
                ]),
        ),
      );
}

// ───────── safe zones ─────────
class _ZonesSection extends ConsumerWidget {
  const _ZonesSection({required this.child});
  final Child child;

  Future<void> _add(BuildContext context, WidgetRef ref) async {
    final name = TextEditingController(); final lat = TextEditingController(); final lng = TextEditingController(); final radius = TextEditingController(text: '200');
    var kind = 'HOME';
    final key = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(builder: (ctx, setState) => AlertDialog(
        title: Text(tr('Add a safe zone')),
        content: SingleChildScrollView(child: Form(key: key, child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextFormField(controller: name, decoration: InputDecoration(labelText: tr('Name'), hintText: tr('Home, School…')), validator: (v) => (v == null || v.trim().isEmpty) ? tr('Enter a name') : null),
          const SizedBox(height: 8),
          DropdownButtonFormField<String>(
            value: kind, decoration: InputDecoration(labelText: tr('Type')),
            items: [DropdownMenuItem(value: 'HOME', child: Text(tr('Home'))), DropdownMenuItem(value: 'SCHOOL', child: Text(tr('School'))), DropdownMenuItem(value: 'OTHER', child: Text(tr('Other')))],
            onChanged: (v) => setState(() => kind = v ?? 'OTHER'),
          ),
          const SizedBox(height: 8),
          TextFormField(controller: lat, decoration: InputDecoration(labelText: tr('Latitude')), keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
              validator: (v) { final d = double.tryParse(v ?? ''); return (d == null || d < -90 || d > 90) ? tr('Between -90 and 90') : null; }),
          TextFormField(controller: lng, decoration: InputDecoration(labelText: tr('Longitude')), keyboardType: const TextInputType.numberWithOptions(decimal: true, signed: true),
              validator: (v) { final d = double.tryParse(v ?? ''); return (d == null || d < -180 || d > 180) ? tr('Between -180 and 180') : null; }),
          TextButton.icon(
            icon: const Icon(Icons.my_location, size: 18), label: Text(tr("Use {child}'s last known location", {'child': child.name})),
            onPressed: () async {
              try {
                final r = await ref.read(apiProvider).get('/children/${child.id}/location/latest') as Map<String, dynamic>;
                final d = (r['devices'] as List).cast<Map<String, dynamic>>().where((d) => d['latitude'] != null).firstOrNull;
                if (d == null) {
                  if (ctx.mounted) showInfo(ctx, tr('No location yet. Turn on location sharing first, or type the coordinates.'));
                  return;
                }
                lat.text = (d['latitude'] as num).toStringAsFixed(6); lng.text = (d['longitude'] as num).toStringAsFixed(6);
              } catch (e) {
                if (ctx.mounted) showError(ctx, e);
              }
            },
          ),
          TextFormField(controller: radius, decoration: InputDecoration(labelText: tr('Radius (metres)'), helperText: tr('50 to 5000. Very small zones can misfire because GPS is not that exact.')), keyboardType: TextInputType.number,
              validator: (v) { final d = int.tryParse(v ?? ''); return (d == null || d < 50 || d > 5000) ? tr('Between 50 and 5000') : null; }),
        ]))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(tr('Add'))),
        ],
      )),
    );
    if (ok != true) return;
    try {
      await ref.read(apiProvider).post('/children/${child.id}/safe-zones', body: {
        'name': name.text.trim(), 'kind': kind, 'latitude': double.parse(lat.text), 'longitude': double.parse(lng.text), 'radiusM': int.parse(radius.text),
      });
      ref.invalidate(safeZonesProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => AsyncBody<Map<String, dynamic>>(
        value: ref.watch(safeZonesProvider(child.id)),
        onRetry: () => ref.invalidate(safeZonesProvider(child.id)),
        builder: (r) {
          final zones = (r['zones'] as List).cast<Map<String, dynamic>>();
          final sharing = r['locationSharingEnabled'] as bool;
          return SectionCard(
            icon: Icons.fence_rounded, title: tr('Safe zones'),
            trailing: TextButton.icon(onPressed: () => _add(context, ref), icon: const Icon(Icons.add), label: Text(tr('Add'))),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (!sharing)
                Container(
                  padding: const EdgeInsets.all(10), margin: const EdgeInsets.only(bottom: 8),
                  decoration: BoxDecoration(color: context.fg.warnBg, borderRadius: BorderRadius.circular(12)),
                  child: Text(tr('Location sharing is off, so you will not get arrival or leaving alerts yet. Turn it on in Location.'), style: TextStyle(color: context.fg.warn, fontSize: 13)),
                ),
              if (zones.isEmpty) Text(tr('Add Home or School to hear when {child} arrives or leaves. You get an alert only when they cross the edge, not a live feed.', {'child': child.name}), style: TextStyle(color: context.fg.muted)),
              for (final z in zones)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: Icon(switch (z['kind']) { 'HOME' => Icons.home_outlined, 'SCHOOL' => Icons.school_outlined, _ => Icons.place_outlined }),
                  title: Text(z['name'] as String),
                  subtitle: Text('${tr('{m} m radius', {'m': z['radiusM']})} · ${z['inside'] == null ? tr('waiting for the first location') : (z['inside'] as bool) ? tr('{child} is inside', {'child': child.name}) : tr('{child} is outside', {'child': child.name})}'),
                  trailing: IconButton(
                    tooltip: tr('Remove {name}', {'name': z['name']}), icon: const Icon(Icons.delete_outline),
                    onPressed: () async {
                      try {
                        await ref.read(apiProvider).delete('/safe-zones/${z['id']}');
                        ref.invalidate(safeZonesProvider(child.id));
                      } catch (e) {
                        if (context.mounted) showError(context, e);
                      }
                    },
                  ),
                ),
            ]),
          );
        },
      );
}

// ───────── battery & offline ─────────
class _BatterySection extends ConsumerWidget {
  const _BatterySection({required this.child});
  final Child child;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    // The per-child device list carries the battery level; the family list the rest of the app uses does not.
    final all = ref.watch(devicesProvider(child.id));
    if (all.hasError) return ErrorView(all.error!, onRetry: () => ref.invalidate(devicesProvider(child.id)));
    final devices = (all.valueOrNull ?? child.devices).where((d) => d.isActive).toList();
    return SectionCard(
      icon: Icons.smartphone_rounded, title: tr('Phone status'),
      child: devices.isEmpty
          ? Text(tr('No paired phone yet.'), style: TextStyle(color: context.fg.muted))
          : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final d in devices)
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 6),
                  child: Row(children: [
                    const Icon(Icons.phone_android),
                    const SizedBox(width: 10),
                    Expanded(child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text(d.name, style: const TextStyle(fontWeight: FontWeight.w600)),
                      Text(tr('Seen {lastSeenAt}', {'lastSeenAt': ago(d.lastSeenAt)}), style: TextStyle(fontSize: 12, color: context.fg.muted)),
                    ])),
                    BatteryChip(percent: d.batteryPercent, charging: d.batteryCharging),
                  ]),
                ),
              const SizedBox(height: 4),
              Text(tr('You are told when the battery is low, when the phone goes offline and when it comes back.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
            ]),
    );
  }
}

/// Honest about not knowing: a phone that has not reported a battery level shows "Battery unknown", not a made-up number.
class BatteryChip extends StatelessWidget {
  const BatteryChip({required this.percent, required this.charging, super.key});
  final int? percent;
  final bool? charging;
  @override
  Widget build(BuildContext context) {
    final p = percent;
    if (p == null) return StatusChip(tr('Battery unknown'), ChipKind.neutral, icon: Icons.battery_unknown);
    final low = p <= 15 && charging != true;
    return StatusChip('$p%${charging == true ? ' · ${tr('charging')}' : ''}', low ? ChipKind.bad : ChipKind.ok, icon: charging == true ? Icons.battery_charging_full : (low ? Icons.battery_alert : Icons.battery_full));
  }
}

// ───────── browsing summary ─────────
class _WebSection extends ConsumerStatefulWidget {
  const _WebSection({required this.child});
  final Child child;
  @override
  ConsumerState<_WebSection> createState() => _WebSectionState();
}

class _WebSectionState extends ConsumerState<_WebSection> {
  late final DateTime _now = DateTime.now(); // computed once so the provider key stays stable across rebuilds

  @override
  Widget build(BuildContext context) {
    final range = (childId: widget.child.id, from: isoDay(_now.subtract(const Duration(days: 6))), to: isoDay(_now));
    return AsyncBody<Map<String, dynamic>>(
      value: ref.watch(webSummaryProvider(range)),
      onRetry: () => ref.invalidate(webSummaryProvider),
      builder: (s) {
        final cats = (s['byCategory'] as List).cast<Map<String, dynamic>>();
        final domains = (s['topDomains'] as List).cast<Map<String, dynamic>>();
        final total = (s['totalVisits'] as num).toInt();
        return SectionCard(
          icon: Icons.public_rounded, title: tr('Browsing, last 7 days'),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            if (total == 0)
              Text(tr('Nothing reported yet. It appears after {child}\'s phone sends its first browsing summary.', {'child': widget.child.name}), style: TextStyle(color: context.fg.muted))
            else ...[
              for (final c in cats.take(6))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 4),
                  child: Row(children: [
                    SizedBox(width: 92, child: Text(_cap(c['category'] as String))),
                    Expanded(child: ClipRRect(borderRadius: BorderRadius.circular(6), child: LinearProgressIndicator(value: (c['visits'] as num) / total, minHeight: 10))),
                    const SizedBox(width: 8),
                    Text('${c['visits']}', style: TextStyle(color: context.fg.muted, fontSize: 12)),
                  ]),
                ),
              const SizedBox(height: 8),
              Text(tr('Most visited'), style: TextStyle(fontWeight: FontWeight.w700)),
              for (final d in domains.take(8))
                Padding(
                  padding: const EdgeInsets.symmetric(vertical: 3),
                  child: Row(children: [
                    Expanded(child: Text(d['domain'] as String)),
                    Text(tr('{visits} visits', {'visits': d['visits']}), style: TextStyle(color: context.fg.muted, fontSize: 12)),
                  ]),
                ),
            ],
            const SizedBox(height: 8),
            Text(tr('Website names and categories only. FamilyGuard never records full addresses, page titles, searches or content.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
          ]),
        );
      },
    );
  }

  String _cap(String s) => s.isEmpty ? s : s[0].toUpperCase() + s.substring(1);
}

// ───────── trusted contacts ─────────
final contactRequestsProvider = FutureProvider.autoDispose.family<List<dynamic>, String>(
    (ref, childId) async => await ref.watch(apiProvider).get('/children/$childId/contact-requests') as List<dynamic>);

/// "Please add this number": what the child has asked for. Nothing shows while there is nothing to answer.
class _ContactRequests extends ConsumerWidget {
  const _ContactRequests({required this.child});
  final Child child;

  Future<void> _decide(BuildContext context, WidgetRef ref, String id, bool approve) async {
    try {
      await ref.read(apiProvider).post('/contact-requests/$id/decision', body: {'approve': approve});
      ref.invalidate(contactRequestsProvider(child.id));
      ref.invalidate(trustedContactsProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(contactRequestsProvider(child.id)).valueOrNull ?? const [];
    if (list.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: SectionCard(
        icon: Icons.person_add_alt_1_rounded,
        title: tr('Numbers {child} asked for', {'child': child.name}),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          for (final r in list.cast<Map>()) ...[
            Text('${r['name']}  ${r['phone']}', style: const TextStyle(fontWeight: FontWeight.w600)),
            Wrap(spacing: 8, children: [
              OutlinedButton(onPressed: () => _decide(context, ref, r['id'] as String, true), child: Text(tr('Approve'))),
              TextButton(onPressed: () => _decide(context, ref, r['id'] as String, false), child: Text(tr('Decline'))),
            ]),
          ],
        ]),
      ),
    );
  }
}

class _TrustedSection extends ConsumerWidget {
  const _TrustedSection({required this.child});
  final Child child;

  Future<void> _save(BuildContext context, WidgetRef ref, bool enabled, List<Map<String, dynamic>> contacts) async {
    try {
      await ref.read(apiProvider).put('/children/${child.id}/trusted-contacts', body: {
        'enabled': enabled, 'contacts': [for (final c in contacts) {'name': c['name'], 'phone': c['phone']}],
      });
      ref.invalidate(trustedContactsProvider(child.id));
      ref.invalidate(policyProvider(child.id));
      if (context.mounted) showInfo(context, enabled ? tr('Saved. {child}\'s phone will apply this once it receives it.', {'child': child.name}) : tr('Saved.'));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _add(BuildContext context, WidgetRef ref, bool enabled, List<Map<String, dynamic>> current) async {
    final name = TextEditingController(); final phone = TextEditingController();
    final key = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Add a trusted contact')),
        content: Form(key: key, child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextFormField(controller: name, decoration: InputDecoration(labelText: tr('Name'), hintText: tr('Mum, Nana…')), validator: (v) => (v == null || v.trim().isEmpty) ? tr('Enter a name') : null),
          TextFormField(controller: phone, decoration: InputDecoration(labelText: tr('Phone number'), hintText: '+201001234567', helperText: tr('International format, starting with +')), keyboardType: TextInputType.phone,
              validator: (v) => RegExp(r'^\+[1-9]\d{6,14}$').hasMatch((v ?? '').replaceAll(' ', '')) ? null : tr('Use the form +201001234567')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(tr('Add'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    await _save(context, ref, enabled, [...current, {'name': name.text.trim(), 'phone': phone.text.replaceAll(' ', '')}]);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) => AsyncBody<Map<String, dynamic>>(
        value: ref.watch(trustedContactsProvider(child.id)),
        onRetry: () => ref.invalidate(trustedContactsProvider(child.id)),
        builder: (r) {
          final enabled = r['enabled'] as bool;
          final contacts = (r['contacts'] as List).cast<Map<String, dynamic>>();
          return SectionCard(
            icon: Icons.contacts_rounded, title: tr('Trusted contacts'),
            trailing: TextButton.icon(onPressed: () => _add(context, ref, enabled, contacts), icon: const Icon(Icons.add), label: Text(tr('Add'))),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                title: Text(enabled ? tr('Only these numbers') : tr('Off')),
                subtitle: Text(enabled
                    ? tr('Calls on {child}\'s phone are limited to the numbers below. Emergency numbers always work. Text messages are not controlled.', {'child': child.name})
                    : tr('For younger children: limit calls to numbers you approve. Add at least one contact first.')),
                value: enabled,
                onChanged: (v) {
                  if (v && contacts.isEmpty) {
                    showInfo(context, tr('Add at least one trusted contact first, or {child} could not reach anyone.', {'child': child.name}));
                    return;
                  }
                  _save(context, ref, v, contacts);
                },
              ),
              for (final c in contacts)
                ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: const Icon(Icons.contact_phone_outlined),
                  title: Text(c['name'] as String), subtitle: Text(c['phone'] as String),
                  trailing: IconButton(
                    tooltip: tr('Remove {name}', {'name': c['name']}), icon: const Icon(Icons.delete_outline),
                    onPressed: () {
                      final rest = contacts.where((x) => x['phone'] != c['phone']).toList();
                      if (enabled && rest.isEmpty) {
                        showInfo(context, tr('Turn the mode off before removing the last contact.'));
                        return;
                      }
                      _save(context, ref, enabled, rest);
                    },
                  ),
                ),
              const SizedBox(height: 4),
              Text(tr('Needs the latest FamilyGuard app on the child\'s phone. The list is sent signed and applied by the phone.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
            ]),
          );
        },
      );
}
