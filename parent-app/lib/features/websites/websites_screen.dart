import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';
import 'web_protection_card.dart';
import '../../l10n/l10n.dart';

/// What a guardian types, reduced to the bare domain the phone filters on: no scheme, "www.", port, path or query.
/// Returns null when the result is not a valid domain (the backend uses the same rule, so nothing valid is rejected later).
String? normalizeDomain(String input) {
  var s = input.trim().toLowerCase();
  s = s.replaceFirst(RegExp(r'^[a-z][a-z0-9+.-]*://'), '');
  s = s.split(RegExp(r'[/?#]')).first;
  s = s.split('@').last.split(':').first.replaceAll(RegExp(r'\.+$'), '');
  if (s.startsWith('www.')) s = s.substring(4);
  final ok = RegExp(r'^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$').hasMatch(s);
  return ok ? s : null;
}

class WebsiteRule {
  const WebsiteRule(this.mode, this.domain);
  final String mode; // BLOCK | ALLOW | UNBLOCK ("allow despite protection": never turns on "only these websites")
  final String domain;
  Map<String, String> toJson() => {'mode': mode, 'domain': domain};
}

/// Which websites the child can open, at domain level. Two kinds of rule:
/// block a site, or allow a site. As soon as one allow rule exists, everything not allowed is blocked ("only these").
class WebsitesScreen extends ConsumerWidget {
  const WebsitesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: tr('Websites'),
        subtitle: (c) => c.name,
        onRefresh: (c) async => ref.invalidate(policyProvider(c.id)),
        builder: (context, child) => AsyncBody<Map<String, dynamic>>(
          value: ref.watch(policyProvider(child.id)),
          onRetry: () => ref.invalidate(policyProvider(child.id)),
          builder: (policy) {
            final rules = [
              for (final r in (policy['websiteRules'] as List? ?? const [])) WebsiteRule((r as Map)['mode'] as String, r['domain'] as String),
            ];
            return _Body(child: child, rules: rules);
          },
        ),
      );
}

class _Body extends ConsumerStatefulWidget {
  const _Body({required this.child, required this.rules});
  final Child child;
  final List<WebsiteRule> rules;
  @override
  ConsumerState<_Body> createState() => _BodyState();
}

class _BodyState extends ConsumerState<_Body> {
  bool _busy = false;

  bool get _allowlist => widget.rules.any((r) => r.mode == 'ALLOW');

  Future<void> _save(List<WebsiteRule> next, String done) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final r = await ref.read(apiProvider).put('/children/${widget.child.id}/websites', body: {'rules': [for (final x in next) x.toJson()]}) as Map<String, dynamic>;
      ref.invalidate(policyProvider(widget.child.id));
      ref.invalidate(commandsProvider(widget.child.id));
      if (mounted) {
        final n = (r['commands'] as List).length;
        showInfo(context, n == 0 ? tr('{done} It will apply when a device is paired.', {'done': done}) : tr('{done} Sent to {n} device(s). Track it under Alerts.', {'done': done, 'n': n}));
      }
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _add(String mode) async {
    final ctl = TextEditingController();
    final key = GlobalKey<FormState>();
    final block = mode == 'BLOCK';
    final unblock = mode == 'UNBLOCK';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(block ? tr('Block a website') : (unblock ? tr('Allow despite protection') : tr('Allow a website'))),
        content: Form(
          key: key,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextFormField(
              controller: ctl, autofocus: true, keyboardType: TextInputType.url,
              decoration: InputDecoration(labelText: tr('Website'), hintText: 'example.com'),
              validator: (v) {
                final d = normalizeDomain(v ?? '');
                if (d == null) return tr('Enter a website like example.com');
                if (widget.rules.any((r) => r.domain == d && r.mode == mode)) return tr('Already on the list');
                return null;
              },
            ),
            const SizedBox(height: 8),
            Text(
              block
                  ? tr('This also blocks its subpages and subdomains (for example m.example.com). It cannot block one page or one search on a site.')
                  : unblock
                      ? tr('Internet protection will not block this website or its subdomains. Other websites stay as they are.')
                      : (_allowlist ? tr('This also allows its subdomains.') : tr('This also allows its subdomains. Once you allow a first website, every website that is not allowed is blocked.')),
              style: TextStyle(fontSize: 13, color: context.fg.muted),
            ),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(block ? tr('Block') : tr('Allow'))),
        ],
      ),
    );
    if (ok != true) return;
    final d = normalizeDomain(ctl.text)!;
    if (widget.rules.length >= 500) {
      if (mounted) showInfo(context, tr('You can have up to 500 website rules.'));
      return;
    }
    await _save([...widget.rules, WebsiteRule(mode, d)], block ? tr('{d} is blocked.', {'d': d}) : tr('{d} is allowed.', {'d': d}));
  }

  Future<void> _remove(WebsiteRule r) async {
    final rest = widget.rules.where((x) => !(x.domain == r.domain && x.mode == r.mode)).toList();
    final lastAllow = r.mode == 'ALLOW' && !rest.any((x) => x.mode == 'ALLOW');
    if (lastAllow) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text(tr('Turn off "only these websites"?')),
          content: Text(tr('That was the last allowed website. Without it, {child} can open any website again, except the ones you block.', {'child': widget.child.name})),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Remove'))),
          ],
        ),
      );
      if (ok != true) return;
    }
    await _save(rest, tr('{domain} removed.', {'domain': r.domain}));
  }

  @override
  Widget build(BuildContext context) {
    final blocks = widget.rules.where((r) => r.mode == 'BLOCK').toList();
    final allows = widget.rules.where((r) => r.mode == 'ALLOW').toList();
    final trusted = widget.rules.where((r) => r.mode == 'UNBLOCK').toList();
    final name = widget.child.name;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      WebProtectionCard(child: widget.child),
      const SizedBox(height: 12),
      SectionCard(
        title: tr('How it works now'),
        trailing: _allowlist ? StatusChip(tr('Only allowed sites'), ChipKind.warn, icon: Icons.lock_outline) : (blocks.isEmpty ? StatusChip(tr('Nothing blocked'), ChipKind.neutral) : StatusChip(tr('Some blocked'), ChipKind.info, icon: Icons.block)),
        child: Text(
          _allowlist
              ? tr('{v} can only open the websites in "Allowed" below (and their subdomains). Everything else is blocked.', {'v': name})
              : blocks.isEmpty
                  ? tr('{v} can open any website. Block a site below, or allow a few sites to limit {v} to only those.', {'v': name})
                  : tr('{v} can open any website except the ones in "Blocked" below.', {'v': name}),
          style: TextStyle(color: context.fg.muted),
        ),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: tr('Blocked'),
        trailing: TextButton.icon(onPressed: _busy ? null : () => _add('BLOCK'), icon: const Icon(Icons.add), label: Text(tr('Block a site'))),
        child: blocks.isEmpty
            ? Text(tr('No blocked websites.'), style: TextStyle(color: context.fg.muted))
            : Column(children: [for (final r in blocks) _row(r, Icons.block)]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: tr('Allowed'),
        trailing: TextButton.icon(onPressed: _busy ? null : () => _add('ALLOW'), icon: const Icon(Icons.add), label: Text(tr('Allow a site'))),
        child: allows.isEmpty
            ? Text(tr('No allowed websites. Allowing a site turns on "only these websites".'), style: TextStyle(color: context.fg.muted))
            : Column(children: [for (final r in allows) _row(r, Icons.check_circle_outline)]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: tr('Allow despite protection'),
        trailing: TextButton.icon(onPressed: _busy ? null : () => _add('UNBLOCK'), icon: const Icon(Icons.add), label: Text(tr('Add a site'))),
        child: trusted.isEmpty
            ? Text(tr('For a good site that internet protection blocked by mistake. It does not limit {v} to only these sites.', {'v': name}), style: TextStyle(color: context.fg.muted))
            : Column(children: [for (final r in trusted) _row(r, Icons.verified_outlined)]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        icon: Icons.info_rounded, title: tr('What this can and cannot do'),
        child: Text(
          tr('It works on website names only, using the phone\'s DNS lookups. {v} sees the Android "VPN" icon and is told about these rules. It cannot block a single page, and a browser that uses its own secure DNS can get around it. It needs the FamilyGuard app on the phone and the VPN permission granted. While rules are on, FamilyGuard also counts which websites were looked up (names only) for the Safety screen.', {'v': name}),
          style: TextStyle(fontSize: 13, color: context.fg.muted),
        ),
      ),
    ]);
  }

  Widget _row(WebsiteRule r, IconData icon) => ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Icon(icon),
        title: Text(r.domain),
        trailing: IconButton(tooltip: tr('Remove {domain}', {'domain': r.domain}), icon: const Icon(Icons.delete_outline), onPressed: _busy ? null : () => _remove(r)),
      );
}
