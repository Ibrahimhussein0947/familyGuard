import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';

final _e164 = RegExp(r'^\+[1-9]\d{6,14}$');

/// Call controls for one child: block numbers, quiet hours for incoming calls, who called (not what was said), an alert for repeated
/// unknown callers, and a "call me" prompt. Blocking and quiet hours are applied by the child's phone from a signed policy and need the
/// child to give FamilyGuard call screening; the log needs the child's own switch on the phone. The screen says which of these is missing.
class CallsScreen extends ConsumerWidget {
  const CallsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: tr('Calls'),
        subtitle: (c) => c.name,
        onRefresh: (c) async {
          ref.invalidate(callControlsProvider(c.id));
          ref.invalidate(callLogProvider(c.id));
        },
        builder: (context, child) => _Body(child: child),
      );
}

class _Body extends ConsumerWidget {
  const _Body({required this.child});
  final Child child;

  @override
  Widget build(BuildContext context, WidgetRef ref) => AsyncBody<Map<String, dynamic>>(
        value: ref.watch(callControlsProvider(child.id)),
        onRetry: () => ref.invalidate(callControlsProvider(child.id)),
        builder: (v) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _Status(child: child, v: v),
          const SizedBox(height: 12),
          _Blocked(child: child, v: v),
          _Contacts(key: ValueKey(child.id), child: child, v: v),
          const SizedBox(height: 12),
          _Quiet(child: child, v: v),
          const SizedBox(height: 12),
          _Log(child: child, v: v),
          const SizedBox(height: 12),
          _CallMe(child: child, v: v),
          const SizedBox(height: 12),
          SectionCard(icon: Icons.info_outline, title: tr('What this does not do'), child: Text(tr('FamilyGuard never listens to or records calls, never reads text messages or chats, and never places a call from {child}\'s phone. The call list shows who and when, nothing more. Emergency numbers are never blocked.', {'child': child.name}), style: TextStyle(fontSize: 13, color: context.fg.muted))),
        ]),
      );
}

Future<void> _save(BuildContext context, WidgetRef ref, Child child, Map<String, dynamic> body) async {
  try {
    await ref.read(apiProvider).put('/children/${child.id}/call-controls', body: body);
    ref.invalidate(callControlsProvider(child.id));
    ref.invalidate(policyProvider(child.id));
    if (context.mounted) showInfo(context, tr('Saved. {child}\'s phone will apply this once it receives it.', {'child': child.name}));
  } catch (e) {
    if (context.mounted) showError(context, e);
  }
}

/// What stops these rules from working on the phone right now, in words.
class _Status extends StatelessWidget {
  const _Status({required this.child, required this.v});
  final Child child;
  final Map<String, dynamic> v;

  @override
  Widget build(BuildContext context) {
    final devices = (v['devices'] as List).cast<Map<String, dynamic>>();
    if (devices.isEmpty) {
      return SectionCard(icon: Icons.phone_android, title: tr('No phone paired'), child: Text(tr('Pair {child}\'s phone first. Call rules are applied by the phone.', {'child': child.name})));
    }
    final problems = [for (final d in devices) for (final b in (d['blockers'] as List).cast<Map<String, dynamic>>()) b['text'] as String];
    if (problems.isEmpty) return const SizedBox.shrink();
    return SectionCard(
      icon: Icons.warning_amber_rounded, title: tr('Not working on the phone yet'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [for (final p in problems) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(p))]),
    );
  }
}

// ───────── blocked numbers ─────────
class _Blocked extends ConsumerWidget {
  const _Blocked({required this.child, required this.v});
  final Child child;
  final Map<String, dynamic> v;

  Future<void> _save(BuildContext context, WidgetRef ref, List<Map<String, dynamic>> numbers) async {
    try {
      await ref.read(apiProvider).put('/children/${child.id}/blocked-numbers', body: {'numbers': [for (final n in numbers) {'name': n['name'], 'phone': n['phone']}]});
      ref.invalidate(callControlsProvider(child.id));
      ref.invalidate(policyProvider(child.id));
      if (context.mounted) showInfo(context, tr('Saved. {child}\'s phone will apply this once it receives it.', {'child': child.name}));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  Future<void> _add(BuildContext context, WidgetRef ref, List<Map<String, dynamic>> current) async {
    final name = TextEditingController();
    final phone = TextEditingController();
    final key = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Block a number')),
        content: Form(key: key, child: Column(mainAxisSize: MainAxisSize.min, children: [
          TextFormField(controller: name, decoration: InputDecoration(labelText: tr('Name'), hintText: tr('Spam, unknown…')), validator: (x) => (x == null || x.trim().isEmpty) ? tr('Enter a name') : null),
          TextFormField(controller: phone, decoration: InputDecoration(labelText: tr('Phone number'), hintText: '+201001234567', helperText: tr('International format, starting with +')), keyboardType: TextInputType.phone,
              validator: (x) => _e164.hasMatch((x ?? '').replaceAll(' ', '')) ? null : tr('Use the form +201001234567')),
        ])),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(tr('Block'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    await _save(context, ref, [...current, {'name': name.text.trim(), 'phone': phone.text.replaceAll(' ', '')}]);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final blocked = (v['blocked'] as List).cast<Map<String, dynamic>>();
    return SectionCard(
      icon: Icons.phone_disabled_outlined, title: tr('Blocked numbers'),
      trailing: TextButton.icon(onPressed: () => _add(context, ref, blocked), icon: const Icon(Icons.add), label: Text(tr('Block'))),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(blocked.isEmpty
            ? tr('No numbers blocked. Calls to and from a number you add here are stopped once your child has allowed call blocking on their phone.')
            : tr('Calls to and from these numbers are stopped once your child has allowed call blocking on their phone.'), style: TextStyle(fontSize: 13, color: context.fg.muted)),
        for (final n in blocked)
          ListTile(
            contentPadding: EdgeInsets.zero, leading: const Icon(Icons.block),
            title: Text(n['name'] as String),
            subtitle: Text(n['addedByChild'] == true ? '${n['phone']}\n${tr('Blocked by {child}', {'child': child.name})}' : n['phone'] as String),
            trailing: IconButton(
              tooltip: tr('Unblock {name}', {'name': n['name']}), icon: const Icon(Icons.delete_outline),
              onPressed: () => _save(context, ref, blocked.where((x) => x['phone'] != n['phone']).toList()),
            ),
          ),
      ]),
    );
  }
}

// ───────── the child's contacts ─────────
/// The same number however it is written: phones compare the last nine digits.
bool _sameNumber(String a, String b) {
  String tail(String s) {
    final d = s.replaceAll(RegExp(r'\D'), '');
    return d.length < 9 ? d : d.substring(d.length - 9);
  }
  return tail(a) == tail(b);
}

class _Contacts extends ConsumerStatefulWidget {
  const _Contacts({required this.child, required this.v, super.key});
  final Child child;
  final Map<String, dynamic> v;
  @override
  ConsumerState<_Contacts> createState() => _ContactsState();
}

class _ContactsState extends ConsumerState<_Contacts> {
  String _query = '';

  Future<void> _block(Map<String, dynamic> contact) async {
    final child = widget.child;
    final blocked = (widget.v['blocked'] as List).cast<Map<String, dynamic>>();
    try {
      await ref.read(apiProvider).put('/children/${child.id}/blocked-numbers', body: {
        'numbers': [for (final n in [...blocked, contact]) {'name': n['name'], 'phone': n['phone']}],
      });
      ref.invalidate(callControlsProvider(child.id));
      ref.invalidate(policyProvider(child.id));
      if (mounted) showInfo(context, tr('Saved. {child}\'s phone will apply this once it receives it.', {'child': child.name}));
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    final sharedAt = widget.v['contactsSharedAt'] as String?;
    final blocked = (widget.v['blocked'] as List).cast<Map<String, dynamic>>();
    final trusted = (widget.v['trusted'] as List).cast<Map<String, dynamic>>();
    final muted = TextStyle(fontSize: 13, color: context.fg.muted);
    final q = _query.trim().toLowerCase();
    final found = [
      for (final c in ((widget.v['contacts'] ?? const []) as List).cast<Map<String, dynamic>>())
        if (q.isEmpty || (c['name'] as String).toLowerCase().contains(q) || (c['phone'] as String).contains(q)) c,
    ];
    return SectionCard(
      icon: Icons.contacts_outlined,
      title: tr('{child}\'s contacts', {'child': widget.child.name}),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (sharedAt == null)
          Text(tr('{child} has not shared their contacts. To share them, on their phone open FamilyGuard, then My contacts and blocked numbers.', {'child': widget.child.name}), style: muted)
        else ...[
          Text(tr('As the phone had them on {date}.', {'date': _when(sharedAt)}), style: muted),
          TextField(
            decoration: InputDecoration(prefixIcon: const Icon(Icons.search), labelText: tr('Search a name or number')),
            onChanged: (x) => setState(() => _query = x),
          ),
          for (final c in found.take(100))
            ListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(c['name'] as String),
              subtitle: Text(c['phone'] as String),
              trailing: blocked.any((b) => _sameNumber(b['phone'] as String, c['phone'] as String))
                  ? Text(tr('Blocked'), style: TextStyle(color: context.fg.danger, fontWeight: FontWeight.w700))
                  : trusted.any((t) => _sameNumber(t['phone'] as String, c['phone'] as String))
                      ? Text(tr('Trusted'), style: TextStyle(color: context.fg.ok))
                      : TextButton(onPressed: () => _block(c), child: Text(tr('Block'))),
            ),
          if (found.length > 100) Text(tr('Search to find the others.'), style: muted),
        ],
      ]),
    );
  }

  String _when(String iso) {
    final d = DateTime.parse(iso).toLocal();
    return '${d.day}/${d.month}/${d.year}';
  }
}

// ───────── quiet hours ─────────
class _Quiet extends ConsumerWidget {
  const _Quiet({required this.child, required this.v});
  final Child child;
  final Map<String, dynamic> v;

  Future<void> _pick(BuildContext context, WidgetRef ref, String key, int current) async {
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: current ~/ 60, minute: current % 60));
    if (t == null || !context.mounted) return;
    await _save(context, ref, child, {key: t.hour * 60 + t.minute});
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = v['settings'] as Map<String, dynamic>;
    final on = s['quietEnabled'] as bool;
    final mask = s['quietDaysMask'] as int;
    final trusted = (v['trusted'] as List);
    final days = [tr('Mon'), tr('Tue'), tr('Wed'), tr('Thu'), tr('Fri'), tr('Sat'), tr('Sun')];
    return SectionCard(
      icon: Icons.bedtime_outlined, title: tr('Call quiet hours'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(on ? tr('On') : tr('Off')),
          subtitle: Text(tr('Incoming calls are rejected during these hours, except from the trusted contacts list. Calls {child} makes are not affected.', {'child': child.name})),
          value: on,
          onChanged: (x) => _save(context, ref, child, {'quietEnabled': x}),
        ),
        if (on) ...[
          Row(children: [
            Expanded(child: OutlinedButton.icon(onPressed: () => _pick(context, ref, 'quietStartMinute', s['quietStartMinute'] as int), icon: const Icon(Icons.nights_stay_outlined), label: Text(tr('From {time}', {'time': fmtClock(s['quietStartMinute'] as int)})))),
            const SizedBox(width: 8),
            Expanded(child: OutlinedButton.icon(onPressed: () => _pick(context, ref, 'quietEndMinute', s['quietEndMinute'] as int), icon: const Icon(Icons.wb_sunny_outlined), label: Text(tr('Until {time}', {'time': fmtClock(s['quietEndMinute'] as int)})))),
          ]),
          const SizedBox(height: 8),
          Wrap(spacing: 6, children: [
            for (var i = 0; i < 7; i++)
              FilterChip(
                label: Text(days[i]), selected: mask & (1 << i) != 0,
                onSelected: (sel) {
                  final next = sel ? mask | (1 << i) : mask & ~(1 << i);
                  if (next == 0) { showInfo(context, tr('Choose at least one day.')); return; }
                  _save(context, ref, child, {'quietDaysMask': next});
                },
              ),
          ]),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading,
            title: Text(tr('Also during bedtime')), value: s['quietDuringBedtime'] as bool,
            onChanged: (x) => _save(context, ref, child, {'quietDuringBedtime': x ?? false}),
          ),
          CheckboxListTile(
            contentPadding: EdgeInsets.zero, controlAffinity: ListTileControlAffinity.leading,
            title: Text(tr('Also during school time')), value: s['quietDuringSchool'] as bool,
            onChanged: (x) => _save(context, ref, child, {'quietDuringSchool': x ?? false}),
          ),
          Text(trusted.isEmpty
              ? tr('No trusted contacts yet, so every incoming call is rejected during quiet hours. Add family numbers under Safety › Trusted contacts to let them through.')
              : tr('{n} trusted contacts can still call during quiet hours.', {'n': '${trusted.length}'}), style: TextStyle(fontSize: 12, color: context.fg.muted)),
        ],
      ]),
    );
  }
}

// ───────── the call list ─────────
class _Log extends ConsumerWidget {
  const _Log({required this.child, required this.v});
  final Child child;
  final Map<String, dynamic> v;

  static IconData _icon(String d) => switch (d) {
        'INCOMING' => Icons.call_received,
        'OUTGOING' => Icons.call_made,
        'MISSED' => Icons.call_missed,
        'REJECTED' => Icons.call_end,
        _ => Icons.block,
      };

  String _label(String d) => switch (d) {
        'INCOMING' => tr('Incoming'),
        'OUTGOING' => tr('Outgoing'),
        'MISSED' => tr('Missed'),
        'REJECTED' => tr('Rejected'),
        _ => tr('Blocked'),
      };

  Future<void> _clear(BuildContext context, WidgetRef ref) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Clear the call list?')),
        content: Text(tr('The calls already received are deleted for every guardian and cannot be recovered. New calls will still appear.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Clear'))),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      await ref.read(apiProvider).delete('/children/${child.id}/calls');
      ref.invalidate(callLogProvider(child.id));
    } catch (e) {
      if (context.mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = v['settings'] as Map<String, dynamic>;
    final on = s['logEnabled'] as bool;
    final alert = s['unknownAlertEnabled'] as bool;
    final devices = (v['devices'] as List).cast<Map<String, dynamic>>();
    final allowed = devices.any((d) => d['logAllowed'] == true);
    return SectionCard(
      icon: Icons.history, title: tr('Who called'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(on ? tr('On') : tr('Off')),
          subtitle: Text(tr('See who {child} called or was called by, when, and for how long. {child} is told and must allow it on the phone. Only calls from then on are shown, for 30 days.', {'child': child.name})),
          value: on,
          onChanged: (x) async {
            await _save(context, ref, child, (!x && alert) ? {'logEnabled': false, 'unknownAlertEnabled': false} : {'logEnabled': x});
          },
        ),
        if (on) ...[
          Wrap(spacing: 8, children: [
            allowed ? StatusChip(tr('{name} allowed it', {'name': child.name}), ChipKind.ok, icon: Icons.check_circle_outline) : StatusChip(tr('Not allowed on the phone'), ChipKind.warn, icon: Icons.hourglass_empty),
          ]),
          SwitchListTile(
            contentPadding: EdgeInsets.zero,
            title: Text(tr('Alert me about repeated unknown callers')),
            subtitle: Text(tr('Tell me when a number that is not saved on the phone and not a trusted contact calls {n} times in a day.', {'n': '${s['unknownAlertThreshold']}'})),
            value: alert,
            onChanged: (x) => _save(context, ref, child, {'unknownAlertEnabled': x}),
          ),
          if (alert)
            Row(children: [
              Text(tr('Alert after')), const SizedBox(width: 8),
              DropdownButton<int>(
                value: s['unknownAlertThreshold'] as int,
                items: [for (final n in [2, 3, 4, 5, 8, 10]) DropdownMenuItem(value: n, child: Text(tr('{n} calls', {'n': '$n'})))],
                onChanged: (x) { if (x != null) _save(context, ref, child, {'unknownAlertThreshold': x}); },
              ),
            ]),
          const Divider(),
          AsyncBody<List<Map<String, dynamic>>>(
            value: ref.watch(callLogProvider(child.id)),
            onRetry: () => ref.invalidate(callLogProvider(child.id)),
            builder: (rows) => rows.isEmpty
                ? Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(tr('No calls reported yet.'), style: TextStyle(color: context.fg.muted)))
                : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    for (final r in rows.take(40))
                      ListTile(
                        contentPadding: EdgeInsets.zero, dense: true, leading: Icon(_icon(r['direction'] as String)),
                        title: Text((r['name'] as String?) ?? (r['phone'] as String)),
                        subtitle: Text('${_label(r['direction'] as String)} · ${ago(DateTime.parse(r['startedAt'] as String))}${(r['durationSec'] as int) > 0 ? ' · ${fmtMs((r['durationSec'] as int) * 1000)}' : ''}${r['name'] != null ? ' · ${r['phone']}' : ''}'),
                        trailing: r['unknown'] == true ? StatusChip(tr('Unknown'), ChipKind.warn) : null,
                      ),
                    Align(alignment: Alignment.centerRight, child: TextButton.icon(onPressed: () => _clear(context, ref), icon: const Icon(Icons.delete_outline), label: Text(tr('Clear the list')))),
                  ]),
          ),
        ],
      ]),
    );
  }
}

// ───────── "call me" ─────────
class _CallMe extends ConsumerStatefulWidget {
  const _CallMe({required this.child, required this.v});
  final Child child;
  final Map<String, dynamic> v;
  @override
  ConsumerState<_CallMe> createState() => _CallMeState();
}

class _CallMeState extends ConsumerState<_CallMe> {
  bool _busy = false;

  Future<void> _ask(Map<String, dynamic> device) async {
    final trusted = (widget.v['trusted'] as List).cast<Map<String, dynamic>>();
    final me = ref.read(callbackNumberProvider);
    final name = TextEditingController(text: me?.$1 ?? (trusted.isNotEmpty ? trusted.first['name'] as String : ''));
    final phone = TextEditingController(text: me?.$2 ?? (trusted.isNotEmpty ? trusted.first['phone'] as String : ''));
    final note = TextEditingController();
    final key = GlobalKey<FormState>();
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Ask {child} to call you', {'child': widget.child.name})),
        content: SingleChildScrollView(child: Form(key: key, child: Column(mainAxisSize: MainAxisSize.min, children: [
          Text(tr('{child} gets a notification. Tapping it opens the phone with this number ready; {child} decides whether to call.', {'child': widget.child.name}), style: TextStyle(fontSize: 13, color: context.fg.muted)),
          TextFormField(controller: name, decoration: InputDecoration(labelText: tr('Who to call'), hintText: tr('Mum')), validator: (x) => (x == null || x.trim().isEmpty) ? tr('Enter a name') : null),
          TextFormField(controller: phone, decoration: InputDecoration(labelText: tr('Phone number'), hintText: '+201001234567', helperText: tr('International format, starting with +')), keyboardType: TextInputType.phone,
              validator: (x) => _e164.hasMatch((x ?? '').replaceAll(' ', '')) ? null : tr('Use the form +201001234567')),
          TextFormField(controller: note, maxLength: 120, decoration: InputDecoration(labelText: tr('Message (optional)'), hintText: tr('Please call me when you can'))),
        ]))),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(tr('Send'))),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    ref.read(callbackNumberProvider.notifier).state = (name.text.trim(), phone.text.replaceAll(' ', ''));
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).post('/devices/${device['id']}/call-me', body: {
        'name': name.text.trim(), 'phone': phone.text.replaceAll(' ', ''), if (note.text.trim().isNotEmpty) 'note': note.text.trim(),
      });
      ref.invalidate(callControlsProvider(widget.child.id));
      if (mounted) showInfo(context, tr('Sent. {child} will see it on the phone.', {'child': widget.child.name}));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _state(String s) => switch (s) {
        'EXECUTED' => tr('Shown on the phone'),
        'FAILED' => tr('The phone could not show it'),
        'EXPIRED' => tr('Not delivered in time'),
        _ => tr('Waiting for the phone'),
      };

  @override
  Widget build(BuildContext context) {
    final devices = (widget.v['devices'] as List).cast<Map<String, dynamic>>();
    final recent = (widget.v['callMe'] as List).cast<Map<String, dynamic>>();
    return SectionCard(
      icon: Icons.phone_callback_outlined, title: tr('Ask {child} to call you', {'child': widget.child.name}),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(tr('Sends a one-tap prompt to the phone. Nothing is dialled for {child}.', {'child': widget.child.name}), style: TextStyle(fontSize: 13, color: context.fg.muted)),
        const SizedBox(height: 8),
        for (final d in devices)
          FilledButton.icon(onPressed: _busy ? null : () => _ask(d), icon: const Icon(Icons.phone_callback), label: Text(devices.length > 1 ? tr('Ask {name}', {'name': d['name']}) : tr('Ask to call me'))),
        for (final r in recent.take(3))
          Padding(
            padding: const EdgeInsets.only(top: 6),
            child: Text('${ago(DateTime.parse(r['createdAt'] as String))} · ${(r['payload'] as Map?)?['name'] ?? ''} · ${_state(r['status'] as String)}', style: TextStyle(fontSize: 12, color: context.fg.muted)),
          ),
      ]),
    );
  }
}
