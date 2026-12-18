import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../state/models.dart';
import '../../state/providers.dart';
import '../../widgets/child_page.dart';
import '../../widgets/common.dart';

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
  final String mode; // BLOCK | ALLOW
  final String domain;
  Map<String, String> toJson() => {'mode': mode, 'domain': domain};
}

/// Which websites the child can open, at domain level. Two kinds of rule:
/// block a site, or allow a site. As soon as one allow rule exists, everything not allowed is blocked ("only these").
class WebsitesScreen extends ConsumerWidget {
  const WebsitesScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) => ChildPage(
        title: 'Websites',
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
        showInfo(context, n == 0 ? '$done It will apply when a device is paired.' : '$done Sent to $n device(s). Track it under Alerts.');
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
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(block ? 'Block a website' : 'Allow a website'),
        content: Form(
          key: key,
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            TextFormField(
              controller: ctl, autofocus: true, keyboardType: TextInputType.url,
              decoration: const InputDecoration(labelText: 'Website', hintText: 'example.com'),
              validator: (v) {
                final d = normalizeDomain(v ?? '');
                if (d == null) return 'Enter a website like example.com';
                if (widget.rules.any((r) => r.domain == d && r.mode == mode)) return 'Already on the list';
                return null;
              },
            ),
            const SizedBox(height: 8),
            Text(
              block
                  ? 'This also blocks its subpages and subdomains (for example m.example.com). It cannot block one page or one search on a site.'
                  : 'This also allows its subdomains. ${_allowlist ? '' : 'Once you allow a first website, every website that is not allowed is blocked.'}',
              style: TextStyle(fontSize: 13, color: context.fg.muted),
            ),
          ]),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
          FilledButton(onPressed: () { if (key.currentState!.validate()) Navigator.pop(ctx, true); }, child: Text(block ? 'Block' : 'Allow')),
        ],
      ),
    );
    if (ok != true) return;
    final d = normalizeDomain(ctl.text)!;
    if (widget.rules.length >= 500) {
      if (mounted) showInfo(context, 'You can have up to 500 website rules.');
      return;
    }
    await _save([...widget.rules, WebsiteRule(mode, d)], block ? '$d is blocked.' : '$d is allowed.');
  }

  Future<void> _remove(WebsiteRule r) async {
    final rest = widget.rules.where((x) => !(x.domain == r.domain && x.mode == r.mode)).toList();
    final lastAllow = r.mode == 'ALLOW' && !rest.any((x) => x.mode == 'ALLOW');
    if (lastAllow) {
      final ok = await showDialog<bool>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: const Text('Turn off "only these websites"?'),
          content: Text('That was the last allowed website. Without it, ${widget.child.name} can open any website again, except the ones you block.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(ctx, false), child: const Text('Cancel')),
            FilledButton(onPressed: () => Navigator.pop(ctx, true), child: const Text('Remove')),
          ],
        ),
      );
      if (ok != true) return;
    }
    await _save(rest, '${r.domain} removed.');
  }

  @override
  Widget build(BuildContext context) {
    final blocks = widget.rules.where((r) => r.mode == 'BLOCK').toList();
    final allows = widget.rules.where((r) => r.mode == 'ALLOW').toList();
    final name = widget.child.name;
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      SectionCard(
        title: 'How it works now',
        trailing: _allowlist ? const StatusChip('Only allowed sites', ChipKind.warn, icon: Icons.lock_outline) : (blocks.isEmpty ? const StatusChip('Nothing blocked', ChipKind.neutral) : const StatusChip('Some blocked', ChipKind.info, icon: Icons.block)),
        child: Text(
          _allowlist
              ? '$name can only open the websites in "Allowed" below (and their subdomains). Everything else is blocked.'
              : blocks.isEmpty
                  ? '$name can open any website. Block a site below, or allow a few sites to limit $name to only those.'
                  : '$name can open any website except the ones in "Blocked" below.',
          style: TextStyle(color: context.fg.muted),
        ),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: 'Blocked',
        trailing: TextButton.icon(onPressed: _busy ? null : () => _add('BLOCK'), icon: const Icon(Icons.add), label: const Text('Block a site')),
        child: blocks.isEmpty
            ? Text('No blocked websites.', style: TextStyle(color: context.fg.muted))
            : Column(children: [for (final r in blocks) _row(r, Icons.block)]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: 'Allowed',
        trailing: TextButton.icon(onPressed: _busy ? null : () => _add('ALLOW'), icon: const Icon(Icons.add), label: const Text('Allow a site')),
        child: allows.isEmpty
            ? Text('No allowed websites. Allowing a site turns on "only these websites".', style: TextStyle(color: context.fg.muted))
            : Column(children: [for (final r in allows) _row(r, Icons.check_circle_outline)]),
      ),
      const SizedBox(height: 12),
      SectionCard(
        title: 'What this can and cannot do',
        child: Text(
          'It works on website names only, using the phone\'s DNS lookups. $name sees the Android "VPN" icon and is told about these rules. '
          'It cannot block a single page, and a browser that uses its own secure DNS can get around it. '
          'It needs the FamilyGuard app on the phone and the VPN permission granted. While rules are on, FamilyGuard also counts which websites were looked up (names only) for the Safety screen.',
          style: TextStyle(fontSize: 13, color: context.fg.muted),
        ),
      ),
    ]);
  }

  Widget _row(WebsiteRule r, IconData icon) => ListTile(
        contentPadding: EdgeInsets.zero,
        leading: Icon(icon),
        title: Text(r.domain),
        trailing: IconButton(tooltip: 'Remove ${r.domain}', icon: const Icon(Icons.delete_outline), onPressed: _busy ? null : () => _remove(r)),
      );
}
