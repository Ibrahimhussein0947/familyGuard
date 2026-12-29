import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:share_plus/share_plus.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../core/theme.dart';
import '../../l10n/l10n.dart';
import '../../state/providers.dart';
import '../../widgets/common.dart';
import 'manual_payment.dart';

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
  final _code = TextEditingController();

  @override
  void dispose() {
    _code.dispose();
    super.dispose();
  }

  Future<void> _useCode() => _run(() async {
        await ref.read(apiProvider).post('/billing/learn/invite', body: {'code': _code.text.trim()});
        ref.invalidate(learnBillingProvider);
        _say(tr('Invite code added.'));
      });

  Future<void> _decide(String id, bool approve) => _run(() async {
        await ref.read(apiProvider).post('/billing/learn/requests/$id', body: {'approve': approve});
        ref.invalidate(learnBillingProvider);
        _say(approve ? tr('Approved.') : tr('Declined.'));
      });

  String _birr(Object? cents) => (((cents as int?) ?? 0) / 100).toStringAsFixed(2);

  /// Learn membership: what it costs, paying, and inviting other parents. Hidden until staff set a price.
  List<Widget> _learn(Map<String, dynamic>? learn, bool canPay) {
    if (learn == null || learn['required'] != true) return const [];
    final until = DateTime.tryParse('${learn['until'] ?? ''}')?.toLocal();
    return [
      const SizedBox(height: 24),
      Text(tr('Learn membership'), style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18)),
      Text(tr('Lessons, practice and exams for every child in your family.')),
      for (final r in ((learn['requests'] as List?) ?? const []).cast<Map<String, dynamic>>())
        Card(
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(r['kind'] == 'INVITE'
                  ? tr('{child} is asking you to invite another family.', {'child': r['childName']})
                  : tr('{child} is asking to join Learn.', {'child': r['childName']})),
              Text(r['kind'] == 'INVITE' ? tr('If you approve, share your invite code yourself.') : tr('If you approve, pay below. Nothing is charged by approving.'),
                  style: TextStyle(fontSize: 12, color: context.fg.muted)),
              Row(mainAxisAlignment: MainAxisAlignment.end, children: [
                TextButton(onPressed: _busy ? null : () => _decide(r['id'] as String, false), child: Text(tr('Decline'))),
                TextButton(onPressed: _busy ? null : () => _decide(r['id'] as String, true), child: Text(tr('Approve'))),
              ]),
            ]),
          ),
        ),
      ListTile(
        contentPadding: EdgeInsets.zero,
        title: Text(until == null ? tr('Not active') : '${tr('Paid until')} ${until.year}-${until.month}-${until.day}'),
        subtitle: Text(tr('{price} ETB a month', {'price': ((learn['priceCents'] as int) / 100).toStringAsFixed(2)})),
      ),
      if (canPay) FilledButton(onPressed: _busy ? null : () => _pay('LEARN'), child: Text(tr('Pay with Telebirr'))),
      const SizedBox(height: 16),
      Card(
        child: ListTile(
          title: Text('${tr('Your invite code')}: ${learn['inviteCode']}'),
          subtitle: Text((learn['rewardCents'] ?? 0) > 0
              ? tr('When a parent you invite makes a first payment, you earn {amount} ETB. Earned {count} of {max}.',
                  {'amount': _birr(learn['rewardCents']), 'count': learn['rewards'], 'max': learn['maxRewards']})
              : tr('When a parent you invite makes a first payment, you get {days} free days. Earned {count} of {max}.',
                  {'days': learn['rewardDays'], 'count': learn['rewards'], 'max': learn['maxRewards']})),
          trailing: IconButton(
            icon: const Icon(Icons.copy_rounded),
            tooltip: tr('Copy code'),
            onPressed: () => Clipboard.setData(ClipboardData(text: '${learn['inviteCode']}')),
          ),
        ),
      ),
      if (learn['inviteMessage'] != null)
        OutlinedButton.icon(
          onPressed: () => SharePlus.instance.share(ShareParams(text: '${learn['inviteMessage']}')),
          icon: const Icon(Icons.share_rounded),
          label: Text(tr('Send invitation')),
        ),
      if ((learn['rewardCents'] ?? 0) > 0 || (learn['owedCents'] ?? 0) > 0 || (learn['paidCents'] ?? 0) > 0)
        _Payout(learn: learn, money: tr('Waiting to be paid to you: {owed} ETB. Already paid: {paid} ETB.', {'owed': _birr(learn['owedCents']), 'paid': _birr(learn['paidCents'])})),
      if (learn['canEnterCode'] == true) ...[
        TextField(controller: _code, maxLength: 12, textCapitalization: TextCapitalization.characters, decoration: InputDecoration(labelText: tr('Code from the parent who invited you'))),
        OutlinedButton(onPressed: _busy ? null : _useCode, child: Text(tr('Add invite code'))),
      ],
    ];
  }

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
          ref.invalidate(learnBillingProvider);
          _say(tr('Payment received.'));
        } else {
          _say(tr('Not paid yet. Finish in Telebirr, then check again.'));
        }
      });

  @override
  Widget build(BuildContext context) {
    final billing = ref.watch(billingProvider);
    final data = billing.valueOrNull;
    final learn = ref.watch(learnBillingProvider).valueOrNull;
    final current = data?['current'] as Map<String, dynamic>?;
    final until = DateTime.tryParse('${current?['until'] ?? ''}')?.toLocal();
    return Scaffold(
      appBar: AppBar(flexibleSpace: const BarBackground(), title: Text(tr('Plan and payment'))),
      body: ListView(padding: const EdgeInsets.all(16), children: [
        if (billing.isLoading && data == null) const Center(child: CircularProgressIndicator()),
        if (billing.hasError) Text(tr('Only the family owner can pay.')),
        if (current != null) ListTile(title: Text('${current['name']}'), subtitle: until == null ? null : Text('${tr('Paid until')} ${until.year}-${until.month}-${until.day}')),
        if (data != null && data['available'] != true && ((ref.watch(manualBillingProvider).valueOrNull?['methods'] as List?)?.isEmpty ?? true))
          Text(tr('Payment is not available yet.'), style: TextStyle(color: context.fg.muted)),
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
        ],
        ..._learn(learn, data?['available'] == true),
        const ManualPayment(),
        if (_orderId != null) OutlinedButton(onPressed: _busy ? null : _check, child: Text(tr('I have paid. Check now'))),
      ]),
    );
  }
}

/// Where staff send invite money. Staff pay by hand; the app never moves money.
class _Payout extends ConsumerStatefulWidget {
  const _Payout({required this.learn, required this.money});
  final Map<String, dynamic> learn;
  final String money;
  @override
  ConsumerState<_Payout> createState() => _PayoutState();
}

class _PayoutState extends ConsumerState<_Payout> {
  late final Map<String, dynamic>? _saved = widget.learn['payout'] as Map<String, dynamic>?;
  late String _kind = (_saved?['kind'] as String?) ?? 'TELEBIRR';
  late final _name = TextEditingController(text: _saved?['name'] as String?);
  late final _account = TextEditingController(text: _saved?['account'] as String?);
  bool _busy = false;

  @override
  void dispose() {
    _name.dispose();
    _account.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    setState(() => _busy = true);
    try {
      await ref.read(apiProvider).put('/billing/learn/payout', body: {'kind': _kind, 'name': _name.text.trim(), 'account': _account.text.trim()});
      ref.invalidate(learnBillingProvider);
      if (mounted) showInfo(context, tr('Payout details saved.'));
    } catch (e) {
      if (mounted) showError(context, e);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(padding: const EdgeInsets.symmetric(vertical: 8), child: Text(widget.money)),
        DropdownButtonFormField<String>(
          value: _kind,
          decoration: InputDecoration(labelText: tr('Send my money by')),
          items: [for (final k in const ['TELEBIRR', 'CBE', 'BANK', 'OTHER']) DropdownMenuItem(value: k, child: Text(k))],
          onChanged: (v) => setState(() => _kind = v ?? _kind),
        ),
        const SizedBox(height: 8),
        TextField(controller: _name, maxLength: 80, decoration: InputDecoration(labelText: tr('Name on the account'))),
        TextField(controller: _account, maxLength: 40, keyboardType: TextInputType.phone, decoration: InputDecoration(labelText: tr('Account or phone number'))),
        OutlinedButton(onPressed: _busy ? null : _save, child: Text(tr('Save payout details'))),
        const SizedBox(height: 12),
      ]);
}
