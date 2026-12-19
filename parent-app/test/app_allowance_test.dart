import 'package:flutter_test/flutter_test.dart';
import 'package:familyguard_parent/features/apps/apps_screen.dart';

void main() {
  final device = {'scope': 'DEVICE', 'weekdayMinutes': 120, 'weekendMinutes': 180, 'enabled': true};
  final social = {'scope': 'CATEGORY', 'categoryKey': 'social', 'weekdayMinutes': 60, 'weekendMinutes': 60};

  test('reads the allowance of one app and ignores disabled or other apps', () {
    final limits = [
      device,
      {'scope': 'APP', 'packageName': 'com.yt', 'weekdayMinutes': 60, 'weekendMinutes': 60, 'enabled': true},
      {'scope': 'APP', 'packageName': 'com.off', 'weekdayMinutes': 30, 'weekendMinutes': 30, 'enabled': false},
    ];
    expect(appAllowanceMinutes(limits, 'com.yt'), 60);
    expect(appAllowanceMinutes(limits, 'com.off'), isNull);
    expect(appAllowanceMinutes(limits, 'com.other'), isNull);
  });

  test('adding an allowance keeps every other rule exactly as it was', () {
    final out = limitsWithAppAllowance([device, social], 'com.yt', 60);
    expect(out.length, 3);
    expect(out[0], {'scope': 'DEVICE', 'weekdayMinutes': 120, 'weekendMinutes': 180, 'enabled': true});
    expect(out[1]['categoryKey'], 'social');
    expect(out[2], {'scope': 'APP', 'packageName': 'com.yt', 'weekdayMinutes': 60, 'weekendMinutes': 60, 'enabled': true});
  });

  test('changing an allowance replaces the old one instead of adding a second', () {
    final before = [device, {'scope': 'APP', 'packageName': 'com.yt', 'weekdayMinutes': 60, 'weekendMinutes': 60, 'enabled': true}];
    final out = limitsWithAppAllowance(before, 'com.yt', 90);
    expect(out.where((l) => l['scope'] == 'APP').length, 1);
    expect(out.last['weekdayMinutes'], 90);
    expect(out.last['weekendMinutes'], 90);
  });

  test('removing an allowance drops only that app', () {
    final before = [
      device,
      {'scope': 'APP', 'packageName': 'com.yt', 'weekdayMinutes': 60, 'weekendMinutes': 60, 'enabled': true},
      {'scope': 'APP', 'packageName': 'com.game', 'weekdayMinutes': 30, 'weekendMinutes': 30, 'enabled': true},
    ];
    final out = limitsWithAppAllowance(before, 'com.yt', null);
    expect(out.map((l) => l['packageName']), [null, 'com.game']);
  });
}
