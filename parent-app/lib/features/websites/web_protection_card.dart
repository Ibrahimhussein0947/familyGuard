import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Internet protection for one child: block adult, gambling, scam/malware and dangerous-content websites, force safe search, and
/// (opt-in) let an AI check website names the lists do not know. Everything is off until a guardian turns it on.
class WebProtectionCard extends ConsumerStatefulWidget {
  const WebProtectionCard({super.key, required this.child});
  final Child child;
  @override
  ConsumerState<WebProtectionCard> createState() => _WebProtectionCardState();
}

class _WebProtectionCardState extends ConsumerState<WebProtectionCard> {
  bool _busy = false;

  Future<void> _set(Map<String, dynamic> current, String key, bool value) async {
    if (_busy) return;
    if (key == 'aiCheck' && value) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(tr('Turn on the AI check?')),
          content: Text(tr('When {child} opens a website FamilyGuard does not know, only its name (for example example.com) is sent to your family\'s server and to an AI to decide if it is adult, gambling, a scam or dangerous. Never the page, searches or anything typed. {child} is told this is on. An AI can be wrong, so a good site may be blocked.', {'child': widget.child.name})),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Turn on'))),
          ],
        ),
      );
      if (ok != true) return;
    }
    setState(() => _busy = true);
    try {
      final body = {
        'blockAdult': current['adult'] == true, 'blockGambling': current['gambling'] == true, 'blockHarmful': current['harmful'] == true,
        'blockDangerous': current['dangerous'] == true, 'safeSearch': current['safeSearch'] == true, 'aiCheck': current['aiCheck'] == true,
      };
      const field = {'adult': 'blockAdult', 'gambling': 'blockGambling', 'harmful': 'blockHarmful', 'dangerous': 'blockDangerous', 'safeSearch': 'safeSearch', 'aiCheck': 'aiCheck'};
      body[field[key]!] = value;
      final r = await ref.read(apiProvider).put('/children/${widget.child.id}/web-protection', body: body) as Map<String, dynamic>;
      ref.invalidate(webProtectionProvider(widget.child.id));
      ref.invalidate(policyProvider(widget.child.id));
      ref.invalidate(commandsProvider(widget.child.id));
      if (mounted) {
        final n = (r['commands'] as List).length;
        showInfo(context, n == 0 ? tr('Saved. It will apply when a device is paired.') : tr('Saved. Sent to {n} device(s). Track it under Alerts.', {'n': n}));
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final name = widget.child.name;
    return AsyncBody<Map<String, dynamic>>(
      value: ref.watch(webProtectionProvider(widget.child.id)),
      onRetry: () => ref.invalidate(webProtectionProvider(widget.child.id)),
      builder: (p) {
        final on = ['adult', 'gambling', 'harmful', 'dangerous', 'safeSearch'].where((k) => p[k] == true).length;
        final aiAvailable = p['aiAvailable'] == true;
        final blocking = ['adult', 'gambling', 'harmful', 'dangerous'].any((k) => p[k] == true);
        Widget tile(String key, String title, String subtitle, {bool enabled = true}) => SwitchListTile(
              contentPadding: EdgeInsets.zero,
              title: Text(title),
              subtitle: Text(subtitle, style: TextStyle(fontSize: 13, color: context.fg.muted)),
              value: p[key] == true,
              onChanged: (_busy || !enabled) ? null : (v) => _set(p, key, v),
            );
        return SectionCard(
          icon: Icons.shield_rounded,
          title: tr('Internet protection'),
          trailing: on == 0 ? StatusChip(tr('Off'), ChipKind.neutral) : StatusChip(tr('{n} on', {'n': on}), ChipKind.ok, icon: Icons.check),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tr('Blocks whole groups of websites on {v}\'s phone, with no need to list them one by one.', {'v': name}), style: TextStyle(color: context.fg.muted)),
            const SizedBox(height: 4),
            tile('adult', tr('Adult websites'), tr('Pornography and other sexual content.')),
            tile('gambling', tr('Gambling websites'), tr('Casinos, betting, poker and lotteries.')),
            tile('harmful', tr('Scams, phishing and malware'), tr('Fake prize and download sites, password-stealing pages and known malware.')),
            tile('dangerous', tr('Dangerous content'), tr('Graphic violence, self-harm, extremism, and the sale of drugs or weapons.')),
            tile('safeSearch', tr('Safe search'), tr('Google, Bing, YouTube and DuckDuckGo hide explicit results.')),
            const Divider(),
            tile(
              'aiCheck', tr('AI check for unknown websites'),
              aiAvailable
                  ? (blocking ? tr('An AI checks the names of websites the lists do not know yet. Only the name is sent.') : tr('Works together with the groups above: turn one on first.'))
                  : tr('Not set up on your server yet: it needs an AI key.'),
              enabled: aiAvailable && (blocking || p['aiCheck'] == true),
            ),
            if ((p['blockedAlertsLast7Days'] as int? ?? 0) > 0)
              Padding(
                padding: const EdgeInsets.only(top: 4),
                child: Text(tr('{n} blocked-site alert(s) in the last 7 days. See Safety.', {'n': p['blockedAlertsLast7Days']}), style: TextStyle(fontSize: 13, color: context.fg.warn)),
              ),
            const SizedBox(height: 8),
            Text(
              tr('This works on website names only. It cannot see what is on a page, and a browser that uses its own secure DNS can get around it. No list or AI is perfect: if a good site is blocked, add it under "Allow despite protection" below. It needs the FamilyGuard app on the phone and the VPN permission granted.'),
              style: TextStyle(fontSize: 13, color: context.fg.muted),
            ),
          ]),
        );
      },
    );
  }
}
