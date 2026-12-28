import 'dart:math' as math;

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/api_client.dart';
import '../core/theme.dart';
import '../state/models.dart';
import '../state/providers.dart';
import '../l10n/l10n.dart';

enum ChipKind { info, ok, warn, bad, neutral }

/// Status is never conveyed by colour alone: every chip has an icon and a text label.
class StatusChip extends StatelessWidget {
  const StatusChip(this.label, this.kind, {this.icon, super.key});
  final String label;
  final ChipKind kind;
  final IconData? icon;

  @override
  Widget build(BuildContext context) {
    final fg = context.fg;
    final accent = Theme.of(context).colorScheme.primary;
    final (bg, color) = switch (kind) {
      ChipKind.ok => (fg.okBg, fg.ok),
      ChipKind.warn => (fg.warnBg, fg.warn),
      ChipKind.bad => (fg.dangerBg, fg.danger),
      ChipKind.neutral => (fg.border, fg.muted),
      ChipKind.info => (fg.accentBg, accent),
    };
    return Semantics(
      label: tr('Status: {label}', {'label': label}),
      excludeSemantics: true, // read once ("Status: …"), not again from the inner text
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(99)),
        child: Row(mainAxisSize: MainAxisSize.min, children: [
          if (icon != null) ...[Icon(icon, size: 14, color: color), const SizedBox(width: 4)],
          Flexible(child: Text(label, style: TextStyle(color: color, fontSize: 12, fontWeight: FontWeight.w600), overflow: TextOverflow.ellipsis)),
        ]),
      ),
    );
  }
}

class TierBadge extends StatelessWidget {
  const TierBadge({required this.strong, super.key});
  final bool strong;
  @override
  Widget build(BuildContext context) => StatusChip(strong ? tr('Strong enforcement') : tr('Basic (can be bypassed)'),
      strong ? ChipKind.ok : ChipKind.warn, icon: strong ? Icons.verified_user : Icons.shield_outlined);
}

/// How hard the phone is to uninstall. Says plainly when there is no protection.
class RemovalBadge extends StatelessWidget {
  const RemovalBadge({required this.level, super.key});
  final String level;
  @override
  Widget build(BuildContext context) => switch (level) {
        'LOCKED' => StatusChip(tr('Removal blocked by the phone'), ChipKind.ok, icon: Icons.lock),
        'ADMIN' => StatusChip(tr('Removal needs admin switched off first'), ChipKind.warn, icon: Icons.lock_open),
        _ => StatusChip(tr('Can be uninstalled freely'), ChipKind.bad, icon: Icons.no_encryption_gmailerrorred),
      };
}

/// Honest chip for the latest command on an app. Never says "Blocked" before the device confirms.
StatusChip commandChip(CommandView? c, {required bool desiredBlocked}) {
  if (c == null) {
    return desiredBlocked
        ? StatusChip(tr('Waiting for a device'), ChipKind.neutral, icon: Icons.hourglass_empty)
        : StatusChip(tr('Allowed'), ChipKind.neutral, icon: Icons.check);
  }
  final undo = c.type == 'UNBLOCK_APPLICATION';
  switch (c.status) {
    case 'PENDING':
      return StatusChip(tr('Queued'), ChipKind.info, icon: Icons.schedule);
    case 'SENT':
      return StatusChip(tr('Sent'), ChipKind.info, icon: Icons.send);
    case 'RECEIVED':
      return StatusChip(tr('Received'), ChipKind.info, icon: Icons.inbox);
    case 'EXECUTED':
      if (undo) return StatusChip(tr('Allowed (confirmed)'), ChipKind.ok, icon: Icons.check_circle);
      final t = c.tier == 'STRONG' ? tr('Strong') : tr('Basic');
      return StatusChip(tr('Enforced · {t}', {'t': t}), c.tier == 'STRONG' ? ChipKind.ok : ChipKind.warn, icon: Icons.verified_user);
    case 'FAILED':
      return StatusChip(tr('Failed: {code}', {'code': c.failureCode ?? tr('unknown')}), ChipKind.bad, icon: Icons.error_outline);
    case 'EXPIRED':
      return c.failureCode == 'SUPERSEDED'
          ? StatusChip(tr('Replaced'), ChipKind.neutral, icon: Icons.swap_horiz)
          : StatusChip(tr('Not confirmed in time'), ChipKind.bad, icon: Icons.timer_off);
  }
  return StatusChip(c.status, ChipKind.neutral);
}

class UsageRing extends StatelessWidget {
  const UsageRing({required this.fraction, required this.center, required this.caption, this.size = 120, this.onDark = false, super.key});
  final double fraction;
  final String center, caption;
  final double size;
  /// Drawn in white for use on the gradient hero card.
  final bool onDark;

  @override
  Widget build(BuildContext context) {
    final over = fraction >= 1;
    return Semantics(
      label: '$center $caption',
      child: SizedBox(
        width: size, height: size,
        child: Stack(alignment: Alignment.center, children: [
          CustomPaint(
            size: Size.square(size),
            painter: onDark
                ? _RingPainter(fraction.clamp(0, 1).toDouble(), Colors.white24, over ? const Color(0xFFFFB4AB) : Colors.white)
                : _RingPainter(fraction.clamp(0, 1).toDouble(), context.fg.border, over ? context.fg.danger : Theme.of(context).colorScheme.primary),
          ),
          Column(mainAxisSize: MainAxisSize.min, children: [
            Text(center, style: TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: onDark ? Colors.white : null)),
            Text(caption, style: TextStyle(fontSize: 11, color: onDark ? Colors.white70 : context.fg.muted)),
          ]),
        ]),
      ),
    );
  }
}

class _RingPainter extends CustomPainter {
  _RingPainter(this.f, this.track, this.color);
  final double f;
  final Color track, color;
  @override
  void paint(Canvas canvas, Size s) {
    const w = 12.0;
    final r = Rect.fromCircle(center: s.center(Offset.zero), radius: (s.width - w) / 2);
    final p = Paint()..style = PaintingStyle.stroke..strokeWidth = w..strokeCap = StrokeCap.round;
    canvas.drawArc(r, 0, math.pi * 2, false, p..color = track);
    canvas.drawArc(r, -math.pi / 2, math.pi * 2 * f, false, p..color = color);
  }

  @override
  bool shouldRepaint(_RingPainter o) => o.f != f || o.color != color;
}

class MiniBars extends StatelessWidget {
  const MiniBars({required this.values, required this.labels, this.highlight, this.valueLabel, this.color, this.max, super.key});
  /// Every bar in this colour; without it only the highlighted bar stands out.
  final Color? color;
  /// The value of a full-height bar, when the tallest one should not decide it (100 for percentages).
  final double? max;
  final List<double> values;
  final List<String> labels;
  final int? highlight;
  final String Function(double)? valueLabel;

  @override
  Widget build(BuildContext context) {
    final maxV = max ?? values.fold<double>(0, math.max);
    final summary = [for (var i = 0; i < values.length; i++) '${labels[i]} ${valueLabel?.call(values[i]) ?? values[i]}'].join(', ');
    return Semantics(
      label: tr('Chart. {summary}', {'summary': summary}),
      child: SizedBox(
        height: 120,
        child: Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          for (var i = 0; i < values.length; i++)
            Expanded(
              child: Column(mainAxisAlignment: MainAxisAlignment.end, children: [
                Text(valueLabel?.call(values[i]) ?? '', softWrap: false, maxLines: 1, style: TextStyle(fontSize: 10, color: context.fg.muted)),
                const SizedBox(height: 2),
                Container(
                  height: maxV == 0 ? 2 : math.max(2, 70 * values[i] / maxV), margin: EdgeInsets.symmetric(horizontal: values.length > 12 ? 1 : 6), // dense charts (a month) need thin gaps
                  decoration: BoxDecoration(color: values[i] > 0 && color != null ? color : i == highlight ? Theme.of(context).colorScheme.primary : context.fg.border, borderRadius: BorderRadius.circular(6)),
                ),
                const SizedBox(height: 4),
                Text(labels[i], softWrap: false, maxLines: 1, style: TextStyle(fontSize: 11, color: context.fg.muted)),
              ]),
            ),
        ]),
      ),
    );
  }
}

/// The gradient behind a top bar, used as its flexibleSpace so every main screen shares one look.
class BarBackground extends StatelessWidget {
  const BarBackground({super.key});
  @override
  Widget build(BuildContext context) => DecoratedBox(
        decoration: BoxDecoration(
          gradient: brandGradient,
          borderRadius: const BorderRadius.vertical(bottom: Radius.circular(24)),
        ),
        child: const SizedBox.expand(),
      );
}

/// A row in a list of links: a coloured icon, a title and an arrow.
class LinkTile extends StatelessWidget {
  const LinkTile({required this.icon, required this.color, required this.title, required this.onTap, super.key});
  final IconData icon;
  final Color color;
  final String title;
  final VoidCallback onTap;
  @override
  Widget build(BuildContext context) => Card(
        color: Color.alphaBlend(color.withValues(alpha: 0.07), Theme.of(context).colorScheme.surface),
        child: InkWell(
          borderRadius: BorderRadius.circular(22),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
            child: Row(children: [
              Container(
                width: 42, height: 42,
                decoration: BoxDecoration(color: color.withValues(alpha: 0.14), borderRadius: BorderRadius.circular(14)),
                child: Icon(icon, color: color, size: 23),
              ),
              const SizedBox(width: 14),
              Expanded(child: Text(title, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600))),
              Icon(Icons.arrow_forward_rounded, size: 20, color: context.fg.muted),
            ]),
          ),
        ),
      );
}

/// Fades a section in and lifts it a few pixels; [index] staggers a list so it settles top to bottom.
class Reveal extends StatelessWidget {
  const Reveal({required this.child, this.index = 0, super.key});
  final Widget child;
  final int index;
  @override
  Widget build(BuildContext context) => TweenAnimationBuilder<double>(
        tween: Tween(begin: 0, end: 1),
        duration: Duration(milliseconds: 320 + 70 * index.clamp(0, 6)),
        curve: Curves.easeOutCubic,
        builder: (context, t, child) => Opacity(opacity: t, child: Transform.translate(offset: Offset(0, 14 * (1 - t)), child: child)),
        child: child,
      );
}

class SectionCard extends StatelessWidget {
  const SectionCard({this.title, required this.child, this.trailing, this.onTap, this.icon, this.highlight = false, super.key});
  /// An outlined, lightly tinted card for something new that needs a look (an unread alert).
  final bool highlight;
  final String? title;
  final IconData? icon;
  final Widget child;
  final Widget? trailing;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Card(
        color: highlight ? Color.alphaBlend(Theme.of(context).colorScheme.primary.withValues(alpha: 0.07), Theme.of(context).colorScheme.surface) : null,
        shape: highlight ? RoundedRectangleBorder(borderRadius: BorderRadius.circular(22), side: BorderSide(color: Theme.of(context).colorScheme.primary.withValues(alpha: 0.45), width: 1.4)) : null,
        child: InkWell(
          borderRadius: BorderRadius.circular(22), onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              if (title != null)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Row(children: [
                    if (icon != null) ...[
                      Container(
                        padding: const EdgeInsets.all(8),
                        decoration: BoxDecoration(color: context.fg.accentBg, borderRadius: BorderRadius.circular(12)),
                        child: Icon(icon, size: 20, color: Theme.of(context).colorScheme.primary),
                      ),
                      const SizedBox(width: 12),
                    ],
                    Expanded(child: Text(title!, style: const TextStyle(fontSize: 15, fontWeight: FontWeight.w700))),
                    ?trailing,
                  ]),
                ),
              child,
            ]),
          ),
        ),
      );
}

class EmptyState extends StatelessWidget {
  const EmptyState({required this.icon, required this.title, required this.message, this.action, super.key});
  final IconData icon;
  final String title, message;
  final Widget? action;
  @override
  Widget build(BuildContext context) => Center(
        child: Padding(
          padding: const EdgeInsets.all(32),
          child: Column(mainAxisSize: MainAxisSize.min, children: [
            Icon(icon, size: 48, color: context.fg.muted),
            const SizedBox(height: 12),
            Text(title, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700), textAlign: TextAlign.center),
            const SizedBox(height: 6),
            Text(message, textAlign: TextAlign.center, style: TextStyle(color: context.fg.muted)),
            if (action != null) ...[const SizedBox(height: 16), action!],
          ]),
        ),
      );
}

class ErrorView extends StatelessWidget {
  const ErrorView(this.error, {required this.onRetry, super.key});
  final Object error;
  final VoidCallback onRetry;
  @override
  Widget build(BuildContext context) {
    final offline = error is ApiException && (error as ApiException).isNetwork;
    return EmptyState(
      icon: offline ? Icons.cloud_off : Icons.error_outline,
      title: offline ? tr('You appear to be offline') : tr('Something went wrong'),
      message: error is ApiException ? (error as ApiException).message : tr('Please try again.'),
      action: FilledButton(onPressed: onRetry, child: Text(tr('Try again'))),
    );
  }
}

/// Renders an AsyncValue with consistent loading / error states.
class AsyncBody<T> extends StatelessWidget {
  const AsyncBody({required this.value, required this.onRetry, required this.builder, super.key});
  final AsyncValue<T> value;
  final VoidCallback onRetry;
  final Widget Function(T) builder;
  @override
  Widget build(BuildContext context) => value.when(
        data: builder,
        loading: () => const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
        error: (e, _) => ErrorView(e, onRetry: onRetry),
      );
}

void showError(BuildContext context, Object e) {
  final msg = e is ApiException ? e.message : tr('Something went wrong. Please try again.');
  ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating));
}

void showInfo(BuildContext context, String msg) => ScaffoldMessenger.of(context)
  ..hideCurrentSnackBar()
  ..showSnackBar(SnackBar(content: Text(msg), behavior: SnackBarBehavior.floating));

/// Child selector shown at the top of every tab: one chip per child, the selected one filled and ticked.
/// The chips wrap onto more lines, so with several children none is squeezed or hidden off screen.
class ChildSwitcher extends ConsumerWidget {
  const ChildSwitcher({this.pinned = false, super.key});

  /// Held above a scrolling list: it brings its own margins and scrolls by itself past about two rows.
  final bool pinned;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final fams = ref.watch(familiesProvider).valueOrNull;
    final current = ref.watch(currentChildProvider);
    final kids = fams?.expand((f) => f.children).toList() ?? [];
    if (kids.length < 2) return const SizedBox.shrink();
    final chips = Wrap(spacing: 8, runSpacing: 8, children: [
      for (final c in kids)
        _ChildChip(name: c.name, selected: c.id == current?.id, onTap: () => ref.read(selectedChildIdProvider.notifier).state = c.id),
    ]);
    if (!pinned) return Padding(padding: const EdgeInsets.only(bottom: 12), child: chips);
    return ConstrainedBox(
      constraints: const BoxConstraints(maxHeight: 120),
      child: SingleChildScrollView(padding: const EdgeInsets.fromLTRB(16, 12, 16, 0), child: Align(alignment: AlignmentDirectional.centerStart, heightFactor: 1, child: chips)),
    );
  }
}

class _ChildChip extends StatelessWidget {
  const _ChildChip({required this.name, required this.selected, required this.onTap});
  final String name;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final scheme = Theme.of(context).colorScheme;
    final text = selected ? Colors.white : scheme.onSurface;
    return Semantics(
      button: true, selected: selected, label: name, onTap: onTap, excludeSemantics: true,
      child: Material(
        color: selected ? scheme.primary : scheme.surface,
        shape: StadiumBorder(side: BorderSide(color: selected ? scheme.primary : context.fg.border, width: 1.2)),
        child: InkWell(
          customBorder: const StadiumBorder(), onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.fromLTRB(6, 6, 14, 6),
            child: Row(mainAxisSize: MainAxisSize.min, children: [
              CircleAvatar(
                radius: 16,
                backgroundColor: selected ? Colors.white : context.fg.accentBg,
                child: selected
                    ? Icon(Icons.check_rounded, size: 20, color: scheme.primary)
                    : Text(name.isEmpty ? '?' : name.characters.first.toUpperCase(), style: TextStyle(color: scheme.primary, fontWeight: FontWeight.w800)),
              ),
              const SizedBox(width: 8),
              ConstrainedBox(
                constraints: const BoxConstraints(maxWidth: 180),
                child: Text(name, maxLines: 1, overflow: TextOverflow.ellipsis, style: TextStyle(color: text, fontWeight: selected ? FontWeight.w700 : FontWeight.w500)),
              ),
            ]),
          ),
        ),
      ),
    );
  }
}
