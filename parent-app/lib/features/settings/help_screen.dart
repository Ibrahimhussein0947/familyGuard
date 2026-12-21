import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// Send a complaint to FamilyGuard staff and read their answers. Children's own messages are never listed here.
class HelpScreen extends ConsumerStatefulWidget {
  const HelpScreen({super.key});
  @override
  ConsumerState<HelpScreen> createState() => _HelpScreenState();
}

class _HelpScreenState extends ConsumerState<HelpScreen> {
  final _text = TextEditingController();
  String _category = 'APP_PROBLEM';
  bool _sending = false;

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  Map<String, String> get _categories => {
        'APP_PROBLEM': tr('A problem with the app'),
        'ACCOUNT': tr('My account or plan'),
        'SAFETY': tr('A safety concern'),
        'OTHER': tr('Something else'),
      };

  Future<void> _send() async {
    final message = _text.text.trim();
    if (message.length < 3) return;
    setState(() => _sending = true);
    try {
      await ref.read(apiProvider).post('/complaints', body: {'category': _category, 'message': message});
      _text.clear();
      ref.invalidate(complaintsProvider);
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(tr('Sent to support.'))));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(tr('Help and complaints'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        DropdownButtonFormField<String>(
          value: _category,
          decoration: InputDecoration(labelText: tr('About')),
          items: [for (final c in _categories.entries) DropdownMenuItem(value: c.key, child: Text(c.value))],
          onChanged: (v) => _category = v ?? _category,
        ),
        const SizedBox(height: 12),
        TextField(controller: _text, minLines: 3, maxLines: 6, maxLength: 1000, decoration: InputDecoration(labelText: tr('What happened?'))),
        FilledButton(onPressed: _sending ? null : _send, child: Text(tr('Send'))),
        const SizedBox(height: 8),
        Text(tr('This is not an emergency service. If someone is in danger, call the police.'), style: TextStyle(color: context.fg.muted)),
        const SizedBox(height: 16),
        for (final c in ref.watch(complaintsProvider).valueOrNull ?? const <Map<String, dynamic>>[])
          Card(
            child: ListTile(
              title: Text('${c['message']}'),
              subtitle: Text(c['reply'] == null ? tr('Waiting for an answer') : '${tr('Support:')} ${c['reply']}'),
              trailing: c['status'] == 'RESOLVED' ? const Icon(Icons.check_circle_rounded) : null,
            ),
          ),
      ]),
    );
  }
}
