import 'package:familyguard_parent/core/format.dart';
import 'package:familyguard_parent/core/theme.dart';
import 'package:familyguard_parent/state/models.dart';
import 'package:familyguard_parent/widgets/common.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

CommandView cmd(String status, {String type = 'BLOCK_APPLICATION', String? tier, String? failure}) => CommandView(
    id: 'c', deviceId: 'd', type: type, status: status, createdAt: DateTime(2026), targetPackage: 'com.x.y', tier: tier, failureCode: failure);

String chipText(WidgetTester t, StatusChip c) => (t.widget<Text>(find.descendant(of: find.byWidget(c), matching: find.byType(Text)))).data!;

void main() {
  Future<String> render(WidgetTester t, StatusChip chip) async {
    await t.pumpWidget(MaterialApp(theme: buildTheme(Brightness.light), home: Scaffold(body: chip)));
    return chipText(t, chip);
  }

  testWidgets('a block that is only queued, sent or received is never shown as enforced', (t) async {
    for (final s in ['PENDING', 'SENT', 'RECEIVED']) {
      final text = await render(t, commandChip(cmd(s), desiredBlocked: true));
      expect(text.toLowerCase(), isNot(contains('enforced')), reason: s);
      expect(text.toLowerCase(), isNot(contains('blocked')), reason: s);
    }
    expect(await render(t, commandChip(cmd('PENDING'), desiredBlocked: true)), 'Queued');
    expect(await render(t, commandChip(cmd('SENT'), desiredBlocked: true)), 'Sent');
    expect(await render(t, commandChip(cmd('RECEIVED'), desiredBlocked: true)), 'Received');
  });

  testWidgets('enforced shows the tier honestly', (t) async {
    expect(await render(t, commandChip(cmd('EXECUTED', tier: 'STRONG'), desiredBlocked: true)), 'Enforced · Strong');
    expect(await render(t, commandChip(cmd('EXECUTED', tier: 'BASIC'), desiredBlocked: true)), 'Enforced · Basic');
  });

  testWidgets('failed shows the reason, expired says not confirmed, no command says waiting', (t) async {
    expect(await render(t, commandChip(cmd('FAILED', failure: 'NOT_DEVICE_OWNER'), desiredBlocked: true)), 'Failed: NOT_DEVICE_OWNER');
    expect(await render(t, commandChip(cmd('EXPIRED', failure: 'NOT_CONFIRMED_IN_TIME'), desiredBlocked: true)), 'Not confirmed in time');
    expect(await render(t, commandChip(null, desiredBlocked: true)), 'Waiting for a device');
    expect(await render(t, commandChip(null, desiredBlocked: false)), 'Allowed');
    expect(await render(t, commandChip(cmd('EXECUTED', type: 'UNBLOCK_APPLICATION'), desiredBlocked: false)), 'Allowed (confirmed)');
  });

  testWidgets('chips carry a text label and an icon, not colour alone, and a semantics label', (t) async {
    final handle = t.ensureSemantics();
    await t.pumpWidget(MaterialApp(theme: buildTheme(Brightness.dark), home: const Scaffold(body: StatusChip('Failed: X', ChipKind.bad, icon: Icons.error_outline))));
    expect(find.byIcon(Icons.error_outline), findsOneWidget);
    expect(find.bySemanticsLabel('Status: Failed: X'), findsOneWidget);
    handle.dispose();
  });

  test('duration and clock formatting', () {
    expect(fmtMs(0), '0m');
    expect(fmtMs(30000), '<1m');
    expect(fmtMs(48 * 60000), '48m');
    expect(fmtMs((2 * 60 + 5) * 60000), '2h 05m');
    expect(fmtClock(21 * 60 + 30), '9:30 PM');
    expect(fmtClock(0), '12:00 AM');
    expect(fmtClock(12 * 60), '12:00 PM');
    expect(isoDay(DateTime(2026, 3, 7)), '2026-03-07');
    expect(ago(null), 'never');
    expect(ago(DateTime(2026, 1, 1, 12, 0), now: DateTime(2026, 1, 1, 12, 5)), '5 min ago');
  });
}
