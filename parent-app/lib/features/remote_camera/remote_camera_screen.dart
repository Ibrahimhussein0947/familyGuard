import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:path_provider/path_provider.dart';
import 'package:video_player/video_player.dart';

import '../../core/format.dart';
import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

bool _open(Map<String, dynamic>? r) => r != null && const {'PENDING', 'SENT', 'RECEIVED'}.contains(r['status']);

String _size(num bytes) => bytes >= 1000000 ? '${(bytes / 1000000).toStringAsFixed(1)} MB' : '${(bytes / 1000).round()} KB';

/// Remote camera: ask a child's phone for one photo or a short video, in plain view of the child, and look at what comes back.
/// Everything here says what stops a request (the guardian's switch, the child's own switch on the phone, a missing permission,
/// an offline phone) instead of letting a button fail silently.
class RemoteCameraScreen extends ConsumerStatefulWidget {
  const RemoteCameraScreen({required this.deviceId, super.key});
  final String deviceId;
  @override
  ConsumerState<RemoteCameraScreen> createState() => _RemoteCameraScreenState();
}

class _RemoteCameraScreenState extends ConsumerState<RemoteCameraScreen> {
  late final Poller _p = Poller(() {
    ref.invalidate(remoteCameraProvider(widget.deviceId));
    ref.invalidate(remoteMediaProvider(widget.deviceId));
  });
  String _facing = 'FRONT';
  double _seconds = 10;
  bool _busy = false;

  @override
  void dispose() {
    _p.dispose();
    super.dispose();
  }

  void _refresh() {
    ref.invalidate(remoteCameraProvider(widget.deviceId));
    ref.invalidate(remoteMediaProvider(widget.deviceId));
  }

  Future<void> _run(Future<void> Function() f, {String? ok}) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      await f();
      _refresh();
      if (ok != null && mounted) showInfo(context, ok);
    } catch (e) {
      _refresh();
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final async = ref.watch(remoteCameraProvider(widget.deviceId));
    final d = async.valueOrNull;
    // While a request is on its way, keep refreshing so "Waiting" turns into "Done" without a pull-to-refresh.
    _p.ensure(d != null && (d['recent'] as List).isNotEmpty && _open((d['recent'] as List).first as Map<String, dynamic>), every: const Duration(seconds: 2));
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(d == null ? tr('Remote camera') : tr('Remote camera: {name}', {'name': (d['device'] as Map)['name']}))),
      body: AsyncBody<Map<String, dynamic>>(
        value: async,
        onRetry: _refresh,
        builder: (d) => RefreshIndicator(
          onRefresh: () async => _refresh(),
          child: ListView(physics: const AlwaysScrollableScrollPhysics(), padding: const EdgeInsets.all(16), children: [
            _StatusCard(d: d),
            const SizedBox(height: 12),
            _SettingsCard(d: d, run: _run),
            const SizedBox(height: 12),
            _CaptureCard(
              d: d, facing: _facing, seconds: _seconds, busy: _busy,
              onFacing: (v) => setState(() => _facing = v), onSeconds: (v) => setState(() => _seconds = v),
              onAsk: (kind) => _run(() async {
                await ref.read(apiProvider).post('/devices/${widget.deviceId}/remote-camera/capture', body: {
                  'kind': kind, 'facing': _facing, if (kind == 'VIDEO') 'seconds': _seconds.round(),
                });
              }, ok: kind == 'PHOTO' ? tr('Asked the phone for a photo.') : tr('Asked the phone for a video.')),
            ),
            const SizedBox(height: 12),
            _RequestCard(d: d, run: _run, onOpen: _view),
            const SizedBox(height: 12),
            _Gallery(deviceId: widget.deviceId, onOpen: _view),
            const SizedBox(height: 12),
            SectionCard(
              icon: Icons.info_outline, title: tr('How this works'),
              child: Text(
                tr('The child sees every request: the camera opens on their screen, Android shows its camera indicator, and they can press Stop. Video has no sound. The phone only does it if the child switched it on in the FamilyGuard app. Android can still refuse while the phone is locked or in the background; the reason is shown here. Files are encrypted on the server and deleted automatically after the time you choose. Every request is logged, and the other guardians in the family are told.'),
                style: TextStyle(fontSize: 13, color: context.fg.muted),
              ),
            ),
          ]),
        ),
      ),
    );
  }

  Future<void> _view(String id, String kind) async {
    await Navigator.of(context).push(MaterialPageRoute<void>(builder: (_) => MediaViewerScreen(mediaId: id, kind: kind, deviceId: widget.deviceId)));
    _refresh();
  }
}

class _StatusCard extends StatelessWidget {
  const _StatusCard({required this.d});
  final Map<String, dynamic> d;
  @override
  Widget build(BuildContext context) {
    final dev = d['device'] as Map<String, dynamic>;
    final phone = d['phone'] as Map<String, dynamic>;
    final online = dev['online'] as bool;
    final allowed = phone['allowed'] == true;
    return SectionCard(
      title: dev['name'] as String,
      trailing: online ? StatusChip(tr('Online'), ChipKind.ok, icon: Icons.cloud_done_outlined) : StatusChip(tr('Offline'), ChipKind.bad, icon: Icons.cloud_off),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Wrap(spacing: 8, runSpacing: 6, children: [
          StatusChip(allowed ? tr('{name} allowed it', {'name': (d['child'] as Map)['name']}) : tr('Not allowed on the phone'), allowed ? ChipKind.ok : ChipKind.warn, icon: allowed ? Icons.check : Icons.block),
          StatusChip(phone['front'] == true ? tr('Front camera') : tr('No front camera'), phone['front'] == true ? ChipKind.ok : ChipKind.neutral, icon: Icons.camera_front_outlined),
          StatusChip(phone['back'] == true ? tr('Back camera') : tr('No back camera'), phone['back'] == true ? ChipKind.ok : ChipKind.neutral, icon: Icons.camera_rear_outlined),
          if (allowed) StatusChip(phone['permission'] == true ? tr('Camera permission on') : tr('Camera permission off'), phone['permission'] == true ? ChipKind.ok : ChipKind.bad),
        ]),
        const SizedBox(height: 8),
        Text(tr('Last seen {lastSeenAt}', {'lastSeenAt': ago(dev['lastSeenAt'] == null ? null : DateTime.parse(dev['lastSeenAt'] as String))}), style: TextStyle(color: context.fg.muted)),
        if (d['offlineNote'] != null) ...[
          const SizedBox(height: 6),
          Text(tr('This phone has not been in touch for a few minutes. A request waits up to 5 minutes for it to come back, then gives up.'), style: TextStyle(fontSize: 13, color: context.fg.warn)),
        ],
      ]),
    );
  }
}

class _SettingsCard extends ConsumerWidget {
  const _SettingsCard({required this.d, required this.run});
  final Map<String, dynamic> d;
  final Future<void> Function(Future<void> Function() f, {String? ok}) run;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = d['settings'] as Map<String, dynamic>;
    final child = d['child'] as Map<String, dynamic>;
    final enabled = s['enabled'] == true;
    Future<void> save(Map<String, dynamic> body) => run(() async {
          await ref.read(apiProvider).put('/children/${child['id']}/remote-camera', body: {'enabled': enabled, ...body});
        });
    return SectionCard(
      icon: Icons.photo_camera_outlined, title: tr('Remote camera for {child}', {'child': child['name']}),
      trailing: enabled ? StatusChip(tr('On'), ChipKind.ok) : StatusChip(tr('Off'), ChipKind.neutral),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          title: Text(tr('Allow requests for photos and videos')),
          subtitle: Text(tr('Off until you turn it on. {child} must also allow it on their phone.', {'child': child['name']}), style: TextStyle(fontSize: 13, color: context.fg.muted)),
          value: enabled,
          onChanged: (v) async {
            if (v) {
              final ok = await showDialog<bool>(
                context: context,
                builder: (ctx) => AlertDialog(
                  title: Text(tr('Turn on the remote camera?')),
                  content: Text(tr('You will be able to ask {child}\'s phone for a photo or a short video. {child} is told this is on and must allow it on the phone first. Each time, the camera opens on their screen, Android shows its camera indicator and they can press Stop. Video has no sound. Every request is logged and the other guardians are told. Use it only to keep {child} safe.', {'child': child['name']})),
                  actions: [
                    TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
                    FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Turn on'))),
                  ],
                ),
              );
              if (ok != true) return;
            }
            await run(() async {
              await ref.read(apiProvider).put('/children/${child['id']}/remote-camera', body: {'enabled': v});
            }, ok: v ? tr('Turned on. {child} still has to allow it on the phone.', {'child': child['name']}) : tr('Turned off. Anything waiting was withdrawn.'));
          },
        ),
        if (enabled) ...[
          const SizedBox(height: 4),
          Row(children: [
            Expanded(child: Text(tr('Longest video'), style: const TextStyle(fontWeight: FontWeight.w600))),
            DropdownButton<int>(
              value: const [10, 15, 30, 60].contains(s['maxVideoSeconds']) ? s['maxVideoSeconds'] as int : 15,
              items: [for (final v in const [10, 15, 30, 60]) DropdownMenuItem(value: v, child: Text(tr('{n} seconds', {'n': v})))],
              onChanged: (v) => v == null ? null : save({'maxVideoSeconds': v}),
            ),
          ]),
          Row(children: [
            Expanded(child: Text(tr('Keep files for'), style: const TextStyle(fontWeight: FontWeight.w600))),
            DropdownButton<int>(
              value: const [7, 30, 90].contains(s['retentionDays']) ? s['retentionDays'] as int : 30,
              items: [for (final v in const [7, 30, 90]) DropdownMenuItem(value: v, child: Text(tr('{n} days', {'n': v})))],
              onChanged: (v) => v == null ? null : save({'retentionDays': v}),
            ),
          ]),
        ],
      ]),
    );
  }
}

class _CaptureCard extends StatelessWidget {
  const _CaptureCard({required this.d, required this.facing, required this.seconds, required this.busy, required this.onFacing, required this.onSeconds, required this.onAsk});
  final Map<String, dynamic> d;
  final String facing;
  final double seconds;
  final bool busy;
  final ValueChanged<String> onFacing;
  final ValueChanged<double> onSeconds;
  final void Function(String kind) onAsk;

  @override
  Widget build(BuildContext context) {
    final ready = d['ready'] == true;
    final phone = d['phone'] as Map<String, dynamic>;
    final recent = (d['recent'] as List).cast<Map<String, dynamic>>();
    final inFlight = recent.isNotEmpty && _open(recent.first);
    final maxS = ((d['settings'] as Map)['maxVideoSeconds'] as num).toInt();
    final len = seconds.clamp(3, maxS).toDouble();
    final left = (d['requestsLeftThisHour'] as num).toInt();
    final canAsk = ready && !inFlight && !busy && left > 0;
    final blockers = (d['blockers'] as List).cast<Map<String, dynamic>>();
    final facingOk = facing == 'FRONT' ? phone['front'] == true : phone['back'] == true;
    return SectionCard(
      icon: Icons.camera_alt_outlined, title: tr('Ask the phone'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (blockers.isNotEmpty)
          Container(
            width: double.infinity,
            padding: const EdgeInsets.all(10), margin: const EdgeInsets.only(bottom: 10),
            decoration: BoxDecoration(color: context.fg.warnBg, borderRadius: BorderRadius.circular(12)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              for (final b in blockers) Text(_blocker(b['code'] as String, d), style: TextStyle(color: context.fg.warn, fontSize: 13)),
            ]),
          ),
        SegmentedButton<String>(
          segments: [
            ButtonSegment(value: 'FRONT', label: Text(tr('Front camera')), icon: const Icon(Icons.camera_front_outlined), enabled: phone['front'] == true || !(phone['back'] == true)),
            ButtonSegment(value: 'BACK', label: Text(tr('Back camera')), icon: const Icon(Icons.camera_rear_outlined), enabled: phone['back'] == true || !(phone['front'] == true)),
          ],
          selected: {facing},
          onSelectionChanged: (s) => onFacing(s.first),
        ),
        if (!facingOk && (phone['front'] == true || phone['back'] == true))
          Padding(padding: const EdgeInsets.only(top: 6), child: Text(tr('This phone has no {which} camera.', {'which': facing == 'FRONT' ? tr('front') : tr('back')}), style: TextStyle(fontSize: 13, color: context.fg.warn))),
        const SizedBox(height: 12),
        Text(tr('Video length: {n} s', {'n': len.round()}), style: const TextStyle(fontWeight: FontWeight.w600)),
        Slider(min: 3, max: maxS.toDouble(), divisions: maxS - 3, value: len, label: '${len.round()} s', onChanged: onSeconds),
        const SizedBox(height: 4),
        Row(children: [
          Expanded(child: FilledButton.icon(onPressed: canAsk && facingOk ? () => onAsk('PHOTO') : null, icon: const Icon(Icons.photo_camera), label: Text(tr('Capture photo')))),
          const SizedBox(width: 10),
          Expanded(child: FilledButton.tonalIcon(onPressed: canAsk && facingOk ? () => onAsk('VIDEO') : null, icon: const Icon(Icons.videocam), label: Text(tr('Record video')))),
        ]),
        const SizedBox(height: 6),
        Text(
          left == 0 ? tr('No more requests for this phone this hour.') : tr('{n} requests left this hour for this phone.', {'n': left}),
          style: TextStyle(fontSize: 12, color: context.fg.muted),
        ),
      ]),
    );
  }

  String _blocker(String code, Map<String, dynamic> d) {
    final child = (d['child'] as Map)['name'];
    return switch (code) {
      'FEATURE_OFF' => tr('Remote camera is off for {child}. Turn it on above first.', {'child': child}),
      'CHILD_HAS_NOT_ALLOWED' => tr('{child} has not allowed the remote camera on the phone yet. It is a switch in the FamilyGuard app on their phone.', {'child': child}),
      'CAMERA_PERMISSION_MISSING' => tr('Android\'s camera permission is not granted to the FamilyGuard app on that phone.'),
      'NO_CAMERA' => tr('This phone did not report a camera.'),
      'DEVICE_NOT_PAIRED' => tr('This phone is no longer paired.'),
      _ => code,
    };
  }
}

class _RequestCard extends ConsumerWidget {
  const _RequestCard({required this.d, required this.run, required this.onOpen});
  final Map<String, dynamic> d;
  final Future<void> Function(Future<void> Function() f, {String? ok}) run;
  final void Function(String id, String kind) onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final recent = (d['recent'] as List).cast<Map<String, dynamic>>();
    if (recent.isEmpty) return const SizedBox.shrink();
    final r = recent.first;
    final status = r['status'] as String;
    final what = r['kind'] == 'PHOTO' ? tr('Photo') : tr('Video');
    final (label, kind, icon) = switch (status) {
      'PENDING' => (tr('Waiting to reach the phone'), ChipKind.info, Icons.hourglass_empty),
      'SENT' => (tr('Sent to the phone'), ChipKind.info, Icons.send_outlined),
      'RECEIVED' => (r['kind'] == 'PHOTO' ? tr('The phone is taking the photo') : tr('The phone is recording'), ChipKind.info, Icons.camera_alt_outlined),
      'EXECUTED' => (tr('Done'), ChipKind.ok, Icons.check),
      _ => (tr('Not done'), ChipKind.bad, Icons.error_outline),
    };
    return SectionCard(
      title: tr('Latest request: {what}', {'what': what}),
      trailing: StatusChip(label, kind, icon: icon),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        if (_open(r)) ...[
          const LinearProgressIndicator(),
          const SizedBox(height: 8),
          Text(tr('The child sees this on the phone. It gives up by itself after a few minutes.'), style: TextStyle(fontSize: 13, color: context.fg.muted)),
          Align(
            alignment: Alignment.centerRight,
            child: TextButton(onPressed: () => run(() async { await ref.read(apiProvider).post('/remote-camera/requests/${r['id']}/cancel'); }, ok: tr('Request cancelled.')), child: Text(tr('Cancel request'))),
          ),
        ] else if (status == 'EXECUTED' && r['mediaId'] != null)
          FilledButton.tonalIcon(onPressed: () => onOpen(r['mediaId'] as String, r['kind'] as String), icon: Icon(r['kind'] == 'PHOTO' ? Icons.image_outlined : Icons.play_circle_outline), label: Text(tr('View it')))
        else
          Text(_why(r), style: TextStyle(color: context.fg.warn)),
      ]),
    );
  }

  String _why(Map<String, dynamic> r) {
    final text = r['failureText'] as String?;
    return text == null ? tr('The phone did not say why.') : tr('Could not do it: {reason}.', {'reason': text});
  }
}

class _Gallery extends ConsumerWidget {
  const _Gallery({required this.deviceId, required this.onOpen});
  final String deviceId;
  final void Function(String id, String kind) onOpen;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final media = ref.watch(remoteMediaProvider(deviceId));
    return SectionCard(
      icon: Icons.photo_library_outlined, title: tr('Received photos and videos'),
      child: media.when(
        loading: () => const Padding(padding: EdgeInsets.all(8), child: LinearProgressIndicator()),
        error: (e, _) => Text(tr('Could not load the list. Pull down to try again.'), style: TextStyle(color: context.fg.danger)),
        data: (list) => list.isEmpty
            ? Text(tr('Nothing received yet. A photo or video you ask for shows up here.'), style: TextStyle(color: context.fg.muted))
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                for (final m in list)
                  ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: CircleAvatar(child: Icon(m['kind'] == 'PHOTO' ? Icons.image_outlined : Icons.videocam_outlined)),
                    title: Text('${m['kind'] == 'PHOTO' ? tr('Photo') : tr('Video')} · ${m['facing'] == 'FRONT' ? tr('front camera') : tr('back camera')}'),
                    subtitle: Text('${ago(DateTime.parse(m['createdAt'] as String))} · ${_size(m['sizeBytes'] as num)}${m['durationMs'] != null ? ' · ${((m['durationMs'] as num) / 1000).round()} s' : ''}'),
                    trailing: m['viewedAt'] == null ? StatusChip(tr('New'), ChipKind.info) : const Icon(Icons.chevron_right),
                    onTap: () => onOpen(m['id'] as String, m['kind'] as String),
                  ),
                Text(tr('Files are deleted automatically after the time you chose.'), style: TextStyle(fontSize: 12, color: context.fg.muted)),
              ]),
      ),
    );
  }
}

/// Shows one received file, and lets the guardian save or share it, or delete it. The file is fetched from the server on demand
/// (decrypted there for this guardian only) and is not kept on this phone beyond what is needed to play a video.
class MediaViewerScreen extends ConsumerStatefulWidget {
  const MediaViewerScreen({required this.mediaId, required this.kind, required this.deviceId, super.key});
  final String mediaId;
  final String kind; // PHOTO | VIDEO
  final String deviceId;
  @override
  ConsumerState<MediaViewerScreen> createState() => _MediaViewerScreenState();
}

class _MediaViewerScreenState extends ConsumerState<MediaViewerScreen> {
  late final Future<Uint8List> _bytes = ref.read(apiProvider).download('/remote-camera/media/${widget.mediaId}/file');
  VideoPlayerController? _video;
  File? _tmp;
  Object? _videoError;
  bool _preparing = false;

  Future<void> _prepareVideo(Uint8List bytes) async {
    if (_preparing) return;
    _preparing = true;
    try {
      final dir = await getTemporaryDirectory();
      final f = File('${dir.path}/fg_${widget.mediaId}.mp4');
      await f.writeAsBytes(bytes, flush: true);
      _tmp = f;
      final c = VideoPlayerController.file(f);
      await c.initialize();
      if (mounted) {
        setState(() => _video = c);
      } else {
        await c.dispose();
      }
    } catch (e) {
      if (mounted) setState(() => _videoError = e);
    }
  }

  @override
  void dispose() {
    _video?.dispose();
    final f = _tmp;
    if (f != null) {
      f.delete().then((_) => f).catchError((_) => f); // nothing is left behind on this phone
    }
    super.dispose();
  }

  Future<void> _save(Uint8List bytes) async {
    final ext = widget.kind == 'PHOTO' ? 'jpg' : 'mp4';
    await ref.read(mediaSaverProvider)('familyguard-${widget.kind.toLowerCase()}-${widget.mediaId.length > 8 ? widget.mediaId.substring(0, 8) : widget.mediaId}.$ext', bytes, widget.kind == 'PHOTO' ? 'image/jpeg' : 'video/mp4');
  }

  Future<void> _delete() async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(tr('Delete this file?')),
        content: Text(tr('It is removed from the server for every guardian and cannot be recovered.')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(ctx, false), child: Text(tr('Cancel'))),
          FilledButton(onPressed: () => Navigator.pop(ctx, true), child: Text(tr('Delete'))),
        ],
      ),
    );
    if (ok != true) return;
    try {
      await ref.read(apiProvider).delete('/remote-camera/media/${widget.mediaId}');
      ref.invalidate(remoteMediaProvider(widget.deviceId));
      ref.invalidate(remoteCameraProvider(widget.deviceId));
      if (mounted) Navigator.of(context).pop();
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(widget.kind == 'PHOTO' ? tr('Photo') : tr('Video')), actions: [
        FutureBuilder<Uint8List>(
          future: _bytes,
          builder: (_, s) => IconButton(tooltip: tr('Save or share'), icon: const Icon(Icons.download_outlined), onPressed: s.hasData ? () => _save(s.data!) : null),
        ),
        IconButton(tooltip: tr('Delete'), icon: const Icon(Icons.delete_outline), onPressed: _delete),
      ]),
      body: FutureBuilder<Uint8List>(
        future: _bytes,
        builder: (context, s) {
          if (s.connectionState != ConnectionState.done) return const Center(child: CircularProgressIndicator());
          if (s.hasError) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(tr('Could not load this file. It may have been deleted.'), textAlign: TextAlign.center)));
          final bytes = s.data!;
          if (widget.kind == 'PHOTO') {
            return InteractiveViewer(child: Center(child: Image.memory(bytes, errorBuilder: (_, __, ___) => Text(tr('This photo could not be shown.')))));
          }
          if (_video == null && _videoError == null) _prepareVideo(bytes);
          if (_videoError != null) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(tr('This video could not be played here. Use Save or share to open it in another app.'), textAlign: TextAlign.center)));
          final v = _video;
          if (v == null) return const Center(child: CircularProgressIndicator());
          return Column(mainAxisAlignment: MainAxisAlignment.center, children: [
            AspectRatio(aspectRatio: v.value.aspectRatio, child: VideoPlayer(v)),
            ValueListenableBuilder<VideoPlayerValue>(
              valueListenable: v,
              builder: (_, val, __) => IconButton(
                iconSize: 56,
                icon: Icon(val.isPlaying ? Icons.pause_circle_outline : Icons.play_circle_outline),
                onPressed: () => val.isPlaying ? v.pause() : v.play(),
              ),
            ),
          ]);
        },
      ),
    );
  }
}
