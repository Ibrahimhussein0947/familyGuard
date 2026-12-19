import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import 'starter_profiles.dart';
import '../../l10n/l10n.dart';

class SchedulesScreen extends ConsumerWidget {
  const SchedulesScreen({super.key});
  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: tr('Limits and schedules'),
        subtitle: (c) => c.name,
        onRefresh: (c) async => ref.invalidate(policyProvider(c.id)),
        builder: (context, child) => AsyncBody<Map<String, dynamic>>(
          value: ref.watch(policyProvider(child.id)),
          onRetry: () => ref.invalidate(policyProvider(child.id)),
          // keyed by child so switching children rebuilds the form with that child's values
          builder: (policy) => _Editor(key: ValueKey('${child.id}-${policy['serverTime']}'), child: child, policy: policy),
        ),
      );
}

class _Editor extends ConsumerStatefulWidget {
  const _Editor({required this.child, required this.policy, super.key});
  final Child child;
  final Map<String, dynamic> policy;
  @override
  ConsumerState<_Editor> createState() => _EditorState();
}

class _EditorState extends ConsumerState<_Editor> {
  late double weekday, weekend, social, games;
  late bool socialOn, gamesOn, studyOn, entOn;
  late int bedStart, bedEnd, studyStart, studyEnd, entStart, entEnd, entDays;
  bool saving = false;
  List<CommandView> sent = [];

  List get _limits => (widget.policy['limits'] as List?) ?? [];
  List get _schedules => (widget.policy['schedules'] as List?) ?? [];

  Map? _limit(String scope, [String? cat]) {
    for (final l in _limits) {
      if (l['scope'] == scope && (cat == null || l['categoryKey'] == cat)) return l as Map;
    }
    return null;
  }

  Map? _sched(String type) {
    for (final s in _schedules) {
      if (s['type'] == type) return s as Map;
    }
    return null;
  }

  @override
  void initState() {
    super.initState();
    final dev = _limit('DEVICE');
    weekday = (dev?['weekdayMinutes'] ?? 180).toDouble();
    weekend = (dev?['weekendMinutes'] ?? 240).toDouble();
    final so = _limit('CATEGORY', 'social');
    final ga = _limit('CATEGORY', 'games');
    socialOn = so != null; social = (so?['weekdayMinutes'] ?? 45).toDouble();
    gamesOn = ga != null; games = (ga?['weekdayMinutes'] ?? 30).toDouble();
    final bed = _sched('BEDTIME');
    bedStart = bed?['startMinute'] ?? 21 * 60 + 30;
    bedEnd = bed?['endMinute'] ?? 6 * 60;
    final st = _sched('STUDY');
    studyOn = st != null;
    studyStart = st?['startMinute'] ?? 19 * 60;
    studyEnd = st?['endMinute'] ?? 21 * 60;
    final en = _firstEntertainment;
    entOn = en != null;
    entStart = en?['startMinute'] ?? 16 * 60;
    entEnd = en?['endMinute'] ?? 18 * 60;
    entDays = en?['daysMask'] ?? 127;
  }

  /// This screen edits one entertainment window; any further windows (made elsewhere) are kept untouched on save.
  Map? get _firstEntertainment {
    for (final s in _schedules) {
      if (s['type'] == 'ENTERTAINMENT') return s as Map;
    }
    return null;
  }

  Future<int> _pick(int current) async {
    final t = await showTimePicker(context: context, initialTime: TimeOfDay(hour: current ~/ 60, minute: current % 60));
    return t == null ? current : t.hour * 60 + t.minute;
  }

  Future<void> _save() async {
    final tz = (ref.read(authProvider).me?['timezone'] as String?) ?? 'UTC';
    setState(() => saving = true);
    try {
      final api = ref.read(apiProvider);
      // keep every limit/schedule this screen does not edit, so saving never silently deletes rules
      final keepLimits = _limits.where((l) => !(l['scope'] == 'DEVICE' || (l['scope'] == 'CATEGORY' && (l['categoryKey'] == 'social' || l['categoryKey'] == 'games'))));
      Map<String, dynamic> lim(l) => {
            'scope': l['scope'], if (l['categoryKey'] != null) 'categoryKey': l['categoryKey'], if (l['packageName'] != null) 'packageName': l['packageName'],
            'weekdayMinutes': l['weekdayMinutes'], 'weekendMinutes': l['weekendMinutes'], 'enabled': l['enabled'] ?? true,
          };
      final limits = [
        {'scope': 'DEVICE', 'weekdayMinutes': weekday.round(), 'weekendMinutes': weekend.round()},
        if (socialOn) {'scope': 'CATEGORY', 'categoryKey': 'social', 'weekdayMinutes': social.round(), 'weekendMinutes': social.round()},
        if (gamesOn) {'scope': 'CATEGORY', 'categoryKey': 'games', 'weekdayMinutes': games.round(), 'weekendMinutes': games.round()},
        ...keepLimits.map(lim),
      ];
      final firstEnt = _firstEntertainment;
      final keepSched = _schedules.where((s) => s['type'] != 'BEDTIME' && s['type'] != 'STUDY' && !identical(s, firstEnt));
      Map<String, dynamic> sc(s) => {
            'type': s['type'], if (s['name'] != null) 'name': s['name'], 'daysMask': s['daysMask'], 'startMinute': s['startMinute'],
            'endMinute': s['endMinute'], 'timezone': s['timezone'], 'enabled': s['enabled'] ?? true,
          };
      if (bedStart == bedEnd || (studyOn && studyStart == studyEnd) || (entOn && entStart == entEnd)) throw ArgumentError(tr('Start and end times must differ.'));
      final schedules = [
        {'type': 'BEDTIME', 'daysMask': 127, 'startMinute': bedStart, 'endMinute': bedEnd, 'timezone': tz},
        if (studyOn) {'type': 'STUDY', 'daysMask': 31, 'startMinute': studyStart, 'endMinute': studyEnd, 'timezone': tz},
        if (entOn) {'type': 'ENTERTAINMENT', 'daysMask': entDays, 'startMinute': entStart, 'endMinute': entEnd, 'timezone': tz},
        ...keepSched.map(sc),
      ];
      final r1 = await api.put('/children/${widget.child.id}/limits', body: {'limits': limits}) as Map<String, dynamic>;
      final r2 = await api.put('/children/${widget.child.id}/schedules', body: {'schedules': schedules}) as Map<String, dynamic>;
      sent = [...(r1['commands'] as List), ...(r2['commands'] as List)].map((c) => CommandView.fromJson(c as Map<String, dynamic>)).toList();
      ref.invalidate(policyProvider(widget.child.id));
      ref.invalidate(commandsProvider(widget.child.id));
      if (mounted) {
        showInfo(context, sent.isEmpty ? tr('Saved. It will apply when a device is paired.') : tr('Saved and sent to {activeDevices} device(s). Track it under Alerts.', {'activeDevices': widget.child.activeDevices.length}));
      }
    } on ArgumentError catch (e) {
      if (mounted) showInfo(context, e.message.toString());
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => saving = false);
    }
  }

  /// Fills the sliders with a starting point for the child's age. Nothing is saved or sent until the parent presses Save.
  Future<void> _suggest() async {
    final p = starterProfileFor(widget.child.birthYear);
    if (p == null) return;
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('A starting point for {child}', {'child': widget.child.name})),
        content: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(p.label, style: const TextStyle(fontWeight: FontWeight.w700)),
          const SizedBox(height: 8),
          for (final line in p.summary) Padding(padding: const EdgeInsets.only(bottom: 4), child: Text(line)),
          const SizedBox(height: 8),
          Text(tr('These are common starting values, not rules. Every child is different, so adjust them. Nothing is sent until you press Save.'), style: TextStyle(fontSize: 12)),
        ]),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Not now'))),
          FilledButton(style: FilledButton.styleFrom(minimumSize: const Size(110, 44)), onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Use these'))),
        ],
      ),
    );
    if (ok != true || !mounted) return;
    setState(() {
      weekday = p.weekday.toDouble();
      weekend = p.weekend.toDouble();
      socialOn = p.social > 0;
      if (p.social > 0) social = p.social.toDouble();
      gamesOn = p.games > 0;
      if (p.games > 0) games = p.games.toDouble();
      bedStart = p.bedStart;
      bedEnd = p.bedEnd;
    });
    if (mounted) showInfo(context, tr('Filled in. Look it over, then press Save and send to device.'));
  }

  Widget _slider(String label, double v, double max, ValueChanged<double> on) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text(label), Container(padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4), decoration: BoxDecoration(color: context.fg.accentBg, borderRadius: BorderRadius.circular(99)), child: Text(v == 0 ? tr('No time') : fmtMinutes(v.round()), style: TextStyle(fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.primary)))]),
        Slider(value: v, min: 0, max: max, divisions: (max / 15).round(), label: fmtMinutes(v.round()), onChanged: on),
      ]);

  Widget _time(String label, int minute, ValueChanged<int> on) => ListTile(
        contentPadding: EdgeInsets.zero, dense: true, title: Text(label), trailing: Container(padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6), decoration: BoxDecoration(color: context.fg.accentBg, borderRadius: BorderRadius.circular(10)), child: Text(fmtClock(minute), style: TextStyle(fontWeight: FontWeight.w700, color: Theme.of(context).colorScheme.primary))),
        onTap: () async { final m = await _pick(minute); setState(() => on(m)); },
      );

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (starterProfileFor(widget.child.birthYear) != null) ...[
          SectionCard(
            icon: Icons.auto_awesome_rounded,
            title: tr('Not sure where to start?'),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(tr('Fill in common limits and a bedtime for {child}\'s age, then change whatever you like.', {'child': widget.child.name}), style: TextStyle(color: context.fg.muted)),
              const SizedBox(height: 8),
              OutlinedButton.icon(onPressed: _suggest, icon: const Icon(Icons.auto_awesome_outlined), label: Text(tr('Suggest limits for their age'))),
            ]),
          ),
          const SizedBox(height: 12),
        ],
        SectionCard(icon: Icons.hourglass_bottom_rounded, title: tr('Daily screen time'), child: Column(children: [
          _slider(tr('Weekdays'), weekday, 480, (v) => setState(() => weekday = v)),
          _slider(tr('Weekends'), weekend, 480, (v) => setState(() => weekend = v)),
        ])),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.category_rounded, title: tr('Category limits (per day)'), child: Column(children: [
          SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(tr('Social media')), value: socialOn, onChanged: (v) => setState(() => socialOn = v)),
          if (socialOn) _slider(tr('Social media'), social, 240, (v) => setState(() => social = v)),
          SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(tr('Games')), value: gamesOn, onChanged: (v) => setState(() => gamesOn = v)),
          if (gamesOn) _slider(tr('Games'), games, 240, (v) => setState(() => games = v)),
        ])),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.bedtime_rounded, title: tr('Bedtime (every day)'), child: Column(children: [
          _time(tr('Starts'), bedStart, (m) => bedStart = m),
          _time(tr('Ends'), bedEnd, (m) => bedEnd = m),
          Text(tr('Overnight is fine: 9:30 PM to 6:00 AM runs through the night.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
        ])),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.menu_book_rounded, title: tr('Study time (school days)'), child: Column(children: [
          SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(tr('Enable')), value: studyOn, onChanged: (v) => setState(() => studyOn = v)),
          if (studyOn) ...[_time(tr('Starts'), studyStart, (m) => studyStart = m), _time(tr('Ends'), studyEnd, (m) => studyEnd = m)],
        ])),
        const SizedBox(height: 12),
        SectionCard(icon: Icons.sports_esports_rounded, title: tr('Entertainment hours'), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          SwitchListTile(contentPadding: EdgeInsets.zero, title: Text(tr('Only allow games, social and video during these hours')), value: entOn, onChanged: (v) => setState(() => entOn = v)),
          if (entOn) ...[
            _time(tr('From'), entStart, (m) => entStart = m),
            _time(tr('Until'), entEnd, (m) => entEnd = m),
            const SizedBox(height: 8),
            SegmentedButton<int>(
              segments: [
                ButtonSegment(value: 127, label: Text(tr('Every day'))),
                ButtonSegment(value: 31, label: Text(tr('Mon-Fri'))),
                ButtonSegment(value: 96, label: Text(tr('Sat-Sun'))),
              ],
              selected: {entDays},
              onSelectionChanged: (s) => setState(() => entDays = s.first),
            ),
            const SizedBox(height: 8),
            Text(tr('At all other times, including days you did not pick, these apps are blocked. Other apps are not affected. Apps that do not declare a category are not covered.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
          ],
        ])),
        const SizedBox(height: 16),
        FilledButton(onPressed: saving ? null : _save, child: saving ? const SizedBox(width: 22, height: 22, child: CircularProgressIndicator(strokeWidth: 2)) : Text(tr('Save and send to device'))),
        if (sent.isNotEmpty) ...[
          const SizedBox(height: 12),
          SectionCard(icon: Icons.outbox_rounded, title: tr('Delivery status'), child: Column(children: [
            for (final c in sent)
              Padding(padding: const EdgeInsets.symmetric(vertical: 4), child: Row(children: [Expanded(child: Text(c.type == 'UPDATE_SCREEN_TIME_LIMIT' ? tr('Limits') : tr('Schedules'))), commandChip(c, desiredBlocked: false)])),
            Text(tr('Status updates when the device confirms. See Alerts for results.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
          ])),
        ],
        const SizedBox(height: 24),
      ]);
}
