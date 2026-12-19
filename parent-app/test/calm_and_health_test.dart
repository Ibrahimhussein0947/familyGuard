import 'package:familyguard_parent/features/home/protection_health.dart';
import 'package:familyguard_parent/features/schedules/starter_profiles.dart';
import 'package:familyguard_parent/state/models.dart';
import 'package:flutter_test/flutter_test.dart';

DeviceInfo dev({String id = 'd1', String name = "Sam's phone", String tier = 'STRONG', String removal = 'LOCKED', DateTime? seen, int? battery, bool? charging, String status = 'ACTIVE'}) =>
    DeviceInfo(id: id, name: name, status: status, tier: tier, lastSeenAt: seen, removalProtection: removal, batteryPercent: battery, batteryCharging: charging);

Child child(List<DeviceInfo> d) => Child(id: 'c1', name: 'Sam', birthYear: 2015, devices: d);

final now = DateTime(2026, 3, 5, 12);
final okPolicy = {'limits': [{'scope': 'DEVICE'}], 'schedules': []};

void main() {
  group('protection health', () {
    test('a connected, locked, strong phone with limits has nothing to review', () {
      final issues = protectionIssues(child([dev(seen: now.subtract(const Duration(minutes: 10)))]), okPolicy, now: now);
      expect(issues, isEmpty);
    });

    test('no paired phone returns nothing (the pair card covers it)', () {
      expect(protectionIssues(child([]), okPolicy, now: now), isEmpty);
      expect(protectionIssues(child([dev(status: 'REVOKED')]), okPolicy, now: now), isEmpty);
    });

    test('a phone silent for a day is serious and points to Find phone; a few hours is a warning', () {
      final day = protectionIssues(child([dev(seen: now.subtract(const Duration(hours: 30)))]), okPolicy, now: now).single;
      expect(day.level, HealthLevel.serious);
      expect(day.text, contains('30 hours'));
      expect(day.route, '/find/d1');
      final few = protectionIssues(child([dev(seen: now.subtract(const Duration(hours: 3)))]), okPolicy, now: now).single;
      expect(few.level, HealthLevel.warn);
    });

    test('a phone that has never connected, a removable app and a low battery each say so', () {
      final i = protectionIssues(child([dev(seen: null, removal: 'NONE', battery: 9, charging: false)]), okPolicy, now: now);
      expect(i.map((x) => x.text).join('|'), allOf(contains('has not connected yet'), contains('uninstall'), contains('battery is at 9%')));
      expect(protectionIssues(child([dev(seen: now, battery: 9, charging: true)]), okPolicy, now: now), isEmpty); // charging
      expect(protectionIssues(child([dev(seen: now)]), okPolicy, now: now), isEmpty); // battery unknown is not a problem
    });

    test('Basic enforcement is only a tip, so it never makes the card look broken', () {
      final i = protectionIssues(child([dev(tier: 'BASIC', seen: now)]), okPolicy, now: now);
      expect(i.single.level, HealthLevel.tip);
    });

    test('no limit and no bedtime is flagged only once the policy has loaded', () {
      final c = child([dev(seen: now)]);
      expect(protectionIssues(c, null, now: now), isEmpty);
      final i = protectionIssues(c, {'limits': [], 'schedules': []}, now: now).single;
      expect(i.route, '/schedules');
      expect(protectionIssues(c, {'limits': [], 'schedules': [{'type': 'BEDTIME'}]}, now: now), isEmpty);
    });

    test('serious items come before warnings and tips', () {
      final i = protectionIssues(child([dev(tier: 'BASIC', seen: now.subtract(const Duration(hours: 40)), removal: 'NONE')]), {'limits': [], 'schedules': []}, now: now);
      expect(i.first.level, HealthLevel.serious);
      expect(i.last.level, HealthLevel.tip);
    });
  });

  group('starter profiles', () {
    final at = DateTime(2026, 6, 1);
    test('pick a band by age and say nothing for an unknown age', () {
      expect(starterProfileFor(2019, now: at)!.label, 'Ages up to 8'); // 7
      expect(starterProfileFor(2016, now: at)!.label, 'Ages 9 to 12'); // 10
      expect(starterProfileFor(2012, now: at)!.label, 'Ages 13 to 15'); // 14
      expect(starterProfileFor(2009, now: at)!.label, 'Ages 16 and over'); // 17
      expect(starterProfileFor(0, now: at), isNull);
      expect(starterProfileFor(2030, now: at), isNull);
    });

    test('every value fits the sliders: multiples of 15, within the limits screen ranges, and a bedtime that ends later than it starts the next morning', () {
      for (final year in [2019, 2016, 2012, 2009]) {
        final p = starterProfileFor(year, now: at)!;
        for (final v in [p.weekday, p.weekend, p.social, p.games]) {
          expect(v % 15, 0);
        }
        expect(p.weekday, lessThanOrEqualTo(480));
        expect(p.weekend, lessThanOrEqualTo(480));
        expect(p.social, lessThanOrEqualTo(240));
        expect(p.games, lessThanOrEqualTo(240));
        expect(p.weekend, greaterThanOrEqualTo(p.weekday));
        expect(p.bedStart, greaterThan(p.bedEnd)); // runs overnight
      }
    });

    test('the youngest band has no social media time, and the summary says so', () {
      final p = starterProfileFor(2019, now: at)!;
      expect(p.social, 0);
      expect(p.summary.join('\n'), contains('Social media: no separate limit'));
      expect(p.summary.last, 'Bedtime: 7:30 PM to 7:00 AM');
    });
  });
}
