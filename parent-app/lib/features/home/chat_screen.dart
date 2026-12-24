import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Family Chat with the selected child. Checked every 10 seconds while open.
class ChatScreen extends ConsumerStatefulWidget {
  const ChatScreen({super.key});
  @override
  ConsumerState<ChatScreen> createState() => _ChatScreenState();
}

class _ChatScreenState extends ConsumerState<ChatScreen> {
  final _input = TextEditingController();
  Timer? _timer;
  List<dynamic>? _messages;
  bool _sending = false;

  @override
  void initState() {
    super.initState();
    _load();
    _timer = Timer.periodic(const Duration(seconds: 10), (_) => _load());
  }

  @override
  void dispose() {
    _timer?.cancel();
    _input.dispose();
    super.dispose();
  }

  Future<void> _load() async {
    final child = ref.read(currentChildProvider);
    if (child == null) return;
    try {
      final rows = await ref.read(apiProvider).get('/children/${child.id}/chat') as List<dynamic>;
      if (mounted) setState(() => _messages = rows);
    } catch (e) {
      if (mounted && _messages == null) showError(context, e);
    }
  }

  Future<void> _send() async {
    final child = ref.read(currentChildProvider);
    final text = _input.text.trim();
    if (child == null || text.isEmpty || _sending) return;
    setState(() => _sending = true);
    try {
      await ref.read(apiProvider).post('/children/${child.id}/chat', body: {'body': text});
      _input.clear();
      await _load();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final child = ref.watch(currentChildProvider);
    final rows = _messages;
    return Scaffold(
      appBar: AppBar(title: Text(child == null ? tr('Family Chat') : '${tr('Family Chat')} · ${child.name}'), flexibleSpace: const BarBackground()),
      body: SafeArea(
        child: Column(children: [
          Expanded(
            child: rows == null
                ? const Center(child: CircularProgressIndicator())
                : rows.isEmpty
                    ? Center(child: Text(tr('No messages yet.'), style: TextStyle(color: context.fg.muted)))
                    : ListView(reverse: true, padding: const EdgeInsets.all(16), children: [
                        for (final m in rows.reversed.cast<Map>())
                          Align(
                            alignment: m['fromChild'] == true ? Alignment.centerLeft : Alignment.centerRight,
                            child: Card(
                              child: Padding(
                                padding: const EdgeInsets.all(10),
                                child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                                  Text('${m['name']}', style: TextStyle(fontSize: 12, color: context.fg.muted)),
                                  Text('${m['body']}'),
                                ]),
                              ),
                            ),
                          ),
                      ]),
          ),
          Padding(
            padding: const EdgeInsets.all(8),
            child: Row(children: [
              Expanded(child: TextField(controller: _input, maxLength: 500, minLines: 1, maxLines: 4, decoration: InputDecoration(labelText: tr('Write a message'), counterText: ''))),
              IconButton(onPressed: _sending ? null : _send, icon: const Icon(Icons.send_rounded), tooltip: tr('Send')),
            ]),
          ),
        ]),
      ),
    );
  }
}
