import 'dart:typed_data';

import 'package:familyguard_parent/features/settings/manual_payment.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;

import 'apps_flow_test.dart' show FakeBackend, boot, pumpUntil;

class _Pay extends FakeBackend {
  String? sent;
  @override
  Future<http.Response> handle(http.Request r) async {
    if (r.url.path.endsWith('/billing/manual')) {
      return j({
        'methods': [{'id': 'm1', 'kind': 'CBE', 'name': 'CBE', 'accountName': 'Test Holder', 'accountNumber': '1000000000000', 'instructions': null}],
        'plans': [{'code': 'LEARN', 'name': 'Learn', 'priceCents': 10000}],
        'claims': [],
      });
    }
    if (r.url.path.endsWith('/billing/claims')) {
      sent = '${r.headers['content-type']}\n${String.fromCharCodes(r.bodyBytes)}';
      return j({}, 201);
    }
    return super.handle(r);
  }
}

class _Picker extends ReceiptPicker {
  @override
  Future<Receipt?> photo() async => (bytes: Uint8List.fromList([1, 2, 3]), name: 'receipt.jpg');
}

void main() {
  testWidgets('a parent sends the transaction number and the receipt', (t) async {
    t.view.physicalSize = const Size(1200, 3000);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final fb = _Pay();
    await boot(t, fb, ProviderScope(overrides: [receiptPickerProvider.overrideWithValue(_Picker())], child: const Scaffold(body: SingleChildScrollView(child: ManualPayment()))),
        waitFor: find.text('CBE: 1000000000000'));
    await t.enterText(find.byType(TextField), 'FT123456');
    await t.tap(find.text('Receipt photo'));
    await t.pumpAndSettle();
    await t.tap(find.text('Send receipt'));
    await pumpUntil(t, find.text('Receipt sent. Your plan turns on when we confirm the payment.'));
    expect(fb.sent, allOf(startsWith('multipart/form-data'), contains('FT123456'), contains('receipt.jpg'), contains('LEARN')));
  });
}
