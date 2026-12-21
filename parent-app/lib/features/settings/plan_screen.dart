import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';

/// The family owner picks a plan and pays on Telebirr's own page. The app never sees a PIN or a balance.
class PlanScreen extends ConsumerStatefulWidget {
  const PlanScreen({super.key});
  @override
  ConsumerState<PlanScreen> createState() => _PlanScreenState();
}

class _PlanScreenState extends ConsumerState<PlanScreen> {
  int _months = 1;
  String? _orderId;
  bool _busy = false;

  Future<void> _run(Future<void> Function() action) async {
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _say(String text) {
    if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
  }

  Future<void> _pay(String planCode) => _run(() async {
        final order = await ref.read(apiProvider).post('/billing/orders', body: {'planCode': planCode, 'months': _months}) as Map<String, dynamic>;
        setState(() => _orderId = order['orderId'] as String);
        if (!await launchUrl(Uri.parse(order['url'] as String), mode: LaunchMode.externalApplication)) {
          _say(tr('Could not open Telebirr.'));
        }
      });

  Future<void> _check() => _run(() async {
        final result = await ref.read(apiProvider).post('/billing/orders/$_orderId/check') as Map<String, dynamic>;
        if (result['paid'] == true) {
          setState(() => _orderId = null);
          ref.invalidate(billingProvider);
          _say(tr('Payment received.'));
        } else {
          _say(tr('Not paid yet. Finish in Telebirr, then check again.'));
        }
      });

  @override
  Widget build(BuildContext context) {
    final billing = ref.watch(billingProvider);
    final data = billing.valueOrNull;
    final current = data?['current'] as Map<String, dynamic>?;
    final until = DateTime.tryParse('${current?['until'] ?? ''}')?.toLocal();
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(tr('Plan and payment'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (billing.isLoading && data == null) const Center(child: CircularProgressIndicator()),
        if (billing.hasError) Text(tr('Only the family owner can pay.')),
        if (current != null) ListTile(title: Text('${current['name']}'), subtitle: until == null ? null : Text('${tr('Paid until')} ${until.year}-${until.month}-${until.day}')),
        if (data != null && data['available'] != true) Text(tr('Payment is not available yet.'), style: TextStyle(color: context.fg.muted)),
        if (data != null && data['available'] == true) ...[
          DropdownButtonFormField<int>(
            value: _months,
            decoration: InputDecoration(labelText: tr('Months')),
            items: [for (final m in const [1, 3, 6, 12]) DropdownMenuItem(value: m, child: Text('$m'))],
            onChanged: (v) => setState(() => _months = v ?? 1),
          ),
          const SizedBox(height: 12),
          for (final p in (data['plans'] as List).cast<Map<String, dynamic>>())
            Card(
              child: ListTile(
                title: Text('${p['name']}'),
                subtitle: Text('${((p['priceCents'] as int) * _months / 100).toStringAsFixed(2)} ETB'),
                trailing: FilledButton(onPressed: _busy ? null : () => _pay(p['code'] as String), child: Text(tr('Pay with Telebirr'))),
              ),
            ),
          if (_orderId != null) OutlinedButton(onPressed: _busy ? null : _check, child: Text(tr('I have paid. Check now'))),
        ],
      ]),
    );
  }
}
