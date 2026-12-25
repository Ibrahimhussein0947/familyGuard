import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../state/providers.dart';

/// A coloured tile for a well-known app. Drawn in code (Material icon + brand colours), so no logo files are shipped.
class AppBadge {
  const AppBadge(this.name, this.icon, this.colors, {this.dark = false, this.letter = false});
  final String name;
  final IconData icon;
  final List<Color> colors;
  final bool dark; // dark glyph on a light tile
  final bool letter; // show the app's first letter instead of the icon

  static const youtube = AppBadge('YouTube', Icons.play_arrow_rounded, [Color(0xFFFF3D3D), Color(0xFFC4001D)]);
  static const instagram = AppBadge('Instagram', Icons.camera_alt_rounded, [Color(0xFFFEDA75), Color(0xFFD62976), Color(0xFF4F5BD5)]);
  static const tiktok = AppBadge('TikTok', Icons.music_note_rounded, [Color(0xFF25F4EE), Color(0xFF111111), Color(0xFFFE2C55)]);
  static const whatsapp = AppBadge('WhatsApp', Icons.chat_rounded, [Color(0xFF4FE07A), Color(0xFF0E9F47)]);
  static const facebook = AppBadge('Facebook', Icons.thumb_up_alt_rounded, [Color(0xFF3B8BFF), Color(0xFF0A4FC4)]);
  static const snapchat = AppBadge('Snapchat', Icons.visibility_rounded, [Color(0xFFFFF35C), Color(0xFFF5C400)], dark: true);
  static const telegram = AppBadge('Telegram', Icons.send_rounded, [Color(0xFF4FC3F7), Color(0xFF1C93D6)]);
  static const games = AppBadge('Games', Icons.sports_esports_rounded, [Color(0xFFA06BFF), Color(0xFF5B2FD0)]);
  static const browser = AppBadge('Browser', Icons.public_rounded, [Color(0xFF5B8CFF), Color(0xFF2F6BFF)]);

  static const showcase = [youtube, instagram, tiktok, whatsapp, facebook, snapchat, telegram, games];

  /// Best-effort match on an app's display label. Null when it is not a known app.
  static AppBadge? match(String label) {
    // Match whole words only, so "Knowledge" is not "edge" and "Operator" is not "opera".
    final l = label.toLowerCase();
    final words = l.split(RegExp(r'[^a-z0-9]+')).where((w) => w.isNotEmpty).toSet();
    final phrase = ' ${words.join(' ')} ';
    bool has(List<String> k) => k.any((x) => x.contains(' ') ? phrase.contains(' $x ') : words.contains(x));
    if (has(['youtube'])) return youtube;
    if (has(['instagram'])) return instagram;
    if (has(['tiktok', 'tik tok'])) return tiktok;
    if (has(['whatsapp'])) return whatsapp;
    if (has(['facebook', 'messenger'])) return facebook;
    if (has(['snapchat'])) return snapchat;
    if (has(['telegram'])) return telegram;
    if (has(['chrome', 'firefox', 'browser', 'opera', 'edge'])) return browser;
    if (has(['game', 'games', 'minecraft', 'roblox', 'fortnite', 'pubg', 'free fire', 'candy'])) return games;
    return null;
  }
}

class AppIcon extends StatelessWidget {
  const AppIcon(this.badge, {this.size = 52, this.shadow = true, super.key});

  /// Icon for an app label: a known brand tile, or a neutral tile with the app's first letter.
  factory AppIcon.forLabel(String label, {double size = 40, Key? key}) {
    final b = AppBadge.match(label);
    // a colour picked from the name, so letter tiles are told apart at a glance and keep their colour
    final colors = _letterColors[label.codeUnits.fold(0, (sum, c) => sum + c) % _letterColors.length];
    return AppIcon(b ?? AppBadge(label, Icons.apps_rounded, colors, letter: true), size: size, shadow: false, key: key);
  }

  static const _letterColors = [
    [Color(0xFF5B8CFF), Color(0xFF2F55C9)],
    [Color(0xFF2BB894), Color(0xFF137A62)],
    [Color(0xFFE8894A), Color(0xFFB35A20)],
    [Color(0xFFA678E8), Color(0xFF6B42B5)],
    [Color(0xFFE5677A), Color(0xFFB0374C)],
    [Color(0xFF3FAFD0), Color(0xFF1D718F)],
  ];

  final AppBadge badge;
  final double size;
  final bool shadow;

  @override
  Widget build(BuildContext context) => Tooltip(
        message: badge.name,
        child: Container(
          width: size, height: size,
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(size * 0.29),
            gradient: LinearGradient(begin: Alignment.topLeft, end: Alignment.bottomRight, colors: badge.colors),
            boxShadow: shadow ? [BoxShadow(color: Colors.black.withValues(alpha: 0.28), blurRadius: 10, offset: const Offset(0, 4))] : null,
          ),
          child: badge.letter
              ? Center(child: Text(badge.name.isEmpty ? '?' : badge.name[0].toUpperCase(), style: TextStyle(color: Colors.white, fontSize: size * 0.44, fontWeight: FontWeight.w700)))
              : Icon(badge.icon, size: size * 0.54, color: badge.dark ? Colors.black87 : Colors.white),
        ),
      );
}

/// The app's own icon from the selected child's phone; the drawn tile until that phone has sent one.
class ChildAppIcon extends ConsumerWidget {
  const ChildAppIcon({required this.packageName, required this.label, this.size = 40, super.key});
  final String? packageName;
  final String label;
  final double size;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final child = ref.watch(currentChildProvider);
    final png = child == null ? null : ref.watch(appIconsProvider(child.id)).valueOrNull?[packageName];
    final fallback = AppIcon.forLabel(label, size: size);
    if (png == null) return fallback;
    return ClipRRect(
      borderRadius: BorderRadius.circular(size * 0.22),
      child: Image.memory(png, width: size, height: size, gaplessPlayback: true, filterQuality: FilterQuality.medium, errorBuilder: (_, __, ___) => fallback),
    );
  }
}
