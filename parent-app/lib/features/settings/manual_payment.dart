import 'package:file_picker/file_picker.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:image_picker/image_picker.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// The accounts staff ask parents to pay into, the priced plans, and this family's receipts.
final manualBillingProvider = FutureProvider.autoDispose<Map<String, dynamic>>(
    (ref) async => (await ref.watch(apiProvider).get('/billing/manual')) as Map<String, dynamic>);

typedef Receipt = ({Uint8List bytes, String name});

/// Picking a file is the phone's job, so tests can stand in for it.
class ReceiptPicker {
  const ReceiptPicker();

  Future<Receipt?> photo() async {
    // shrunk so that it uploads on a slow connection and stays readable
    final file = await ImagePicker().pickImage(source: ImageSource.gallery, maxWidth: 1600, maxHeight: 2400, imageQuality: 80);
    return file == null ? null : (bytes: await file.readAsBytes(), name: file.name);
  }

  Future<Receipt?> pdf() async {
    final picked = await FilePicker.pickFiles(type: FileType.custom, allowedExtensions: const ['pdf'], withData: true);
    final file = picked?.files.single;
    return file?.bytes == null ? null : (bytes: file!.bytes!, name: file.name);
  }
}

final receiptPickerProvider = Provider((ref) => const ReceiptPicker());

/// The server takes receipts up to this size.
const _maxBytes = 5000000;

/// Pay with any bank or Telebirr app, then send the receipt. Staff check that the money arrived before the plan turns on.
class ManualPayment extends ConsumerStatefulWidget {
  const ManualPayment({super.key});
  @override
  ConsumerState<ManualPayment> createState() => _ManualPaymentState();
}

class _ManualPaymentState extends ConsumerState<ManualPayment> {
  final _number = TextEditingController();
  String? _plan;
  String? _method;
  int _months = 1;
  Receipt? _receipt;
  bool _busy = false;

  @override
  void dispose() {
    _number.dispose();
    super.dispose();
  }

  void _say(String text) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _attach(Future<Receipt?> Function() pick) async {
    try {
      final file = await pick();
      if (file == null || !mounted) return;
      if (file.bytes.length > _maxBytes) return _say(tr('That file is too large. Send a screenshot of it instead.'));
      setState(() => _receipt = file);
    } catch (e) {
      if (mounted) showError(context, e);
    }
  }

  Future<void> _send(String plan, String method) async {
    if (_number.text.trim().length < 6) return _say(tr('Enter the transaction number from your receipt.'));
    if (_receipt == null) return _say(tr('Attach your receipt first.'));
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).upload('/billing/claims',
          fields: {'planCode': plan, 'methodId': method, 'months': '$_months', 'transactionNo': _number.text.trim()},
          fileField: 'receipt', bytes: _receipt!.bytes, fileName: _receipt!.name);
      _number.clear();
      setState(() => _receipt = null);
      ref.invalidate(manualBillingProvider);
      _say(tr('Receipt sent. Your plan turns on when we confirm the payment.'));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _state(Map<String, dynamic> claim) => switch (claim['status']) {
        'APPROVED' => tr('Confirmed'),
        'REJECTED' => '${tr('Not confirmed')}: ${claim['reason']}',
        _ => tr('Being checked'),
      };

  @override
  Widget build(BuildContext context) {
    final data = ref.watch(manualBillingProvider).valueOrNull;
    if (data == null) return const SizedBox.shrink();
    final methods = (data['methods'] as List).cast<Map<String, dynamic>>();
    final plans = (data['plans'] as List).cast<Map<String, dynamic>>();
    final claims = (data['claims'] as List).cast<Map<String, dynamic>>();
    final ready = methods.isNotEmpty && plans.isNotEmpty;
    if (!ready && claims.isEmpty) return const SizedBox.shrink();
    final plan = plans.where((p) => p['code'] == _plan).firstOrNull ?? plans.firstOrNull;
    final method = methods.where((m) => m['id'] == _method).firstOrNull ?? methods.firstOrNull;
    const gap = SizedBox(height: 12);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 24),
      if (ready) ...[
        Text(tr('Pay by bank or Telebirr'), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
        Text(tr('1. Send the money to one of these accounts. 2. Send us the receipt below.')),
        for (final m in methods)
          Card(
            child: ListTile(
              title: Text('${m['name']}: ${m['accountNumber']}'),
              subtitle: Text([m['accountName'], m['instructions']].whereType<String>().join('\n')),
              trailing: IconButton(
                icon: const Icon(Icons.copy_rounded),
                tooltip: tr('Copy number'),
                onPressed: () {
                  Clipboard.setData(ClipboardData(text: '${m['accountNumber']}'));
                  _say(tr('Number copied.'));
                },
              ),
            ),
          ),
        gap,
        DropdownButtonFormField<String>(
          value: plan!['code'] as String,
          isExpanded: true,
          decoration: InputDecoration(labelText: tr('What you are paying for')),
          items: [for (final p in plans) DropdownMenuItem(value: p['code'] as String, child: Text('${p['name']}'))],
          onChanged: (v) => setState(() => _plan = v),
        ),
        gap,
        DropdownButtonFormField<int>(
          value: _months,
          decoration: InputDecoration(labelText: tr('Months')),
          items: [for (final m in const [1, 3, 6, 12]) DropdownMenuItem(value: m, child: Text('$m'))],
          onChanged: (v) => setState(() => _months = v ?? 1),
        ),
        gap,
        Text('${tr('Amount to send')}: ${((plan['priceCents'] as int) * _months / 100).toStringAsFixed(2)} ETB',
            style: const TextStyle(fontWeight: FontWeight.w700)),
        gap,
        DropdownButtonFormField<String>(
          value: method!['id'] as String,
          isExpanded: true,
          decoration: InputDecoration(labelText: tr('Account you paid into')),
          items: [for (final m in methods) DropdownMenuItem(value: m['id'] as String, child: Text('${m['name']}'))],
          onChanged: (v) => setState(() => _method = v),
        ),
        gap,
        TextField(controller: _number, maxLength: 40, decoration: InputDecoration(labelText: tr('Transaction number'))),
        Wrap(spacing: 8, runSpacing: 8, children: [
          OutlinedButton.icon(onPressed: _busy ? null : () => _attach(ref.read(receiptPickerProvider).photo), icon: const Icon(Icons.image_rounded), label: Text(tr('Receipt photo'))),
          OutlinedButton.icon(onPressed: _busy ? null : () => _attach(ref.read(receiptPickerProvider).pdf), icon: const Icon(Icons.picture_as_pdf_rounded), label: Text(tr('Receipt PDF'))),
        ]),
        if (_receipt != null) Text('${tr('Attached')}: ${_receipt!.name}', style: TextStyle(color: context.fg.muted)),
        gap,
        FilledButton(onPressed: _busy ? null : () => _send(plan['code'] as String, method['id'] as String), child: Text(_busy ? tr('Sending...') : tr('Send receipt'))),
      ],
      if (claims.isNotEmpty) ...[
        const SizedBox(height: 20),
        Text(tr('My receipts'), style: const TextStyle(fontWeight: FontWeight.w700)),
        for (final c in claims)
          ListTile(
            contentPadding: EdgeInsets.zero,
            title: Text('${((c['amountCents'] as int) / 100).toStringAsFixed(2)} ETB · ${c['transactionNo']}'),
            subtitle: Text(_state(c)),
          ),
      ],
    ]);
  }
}
