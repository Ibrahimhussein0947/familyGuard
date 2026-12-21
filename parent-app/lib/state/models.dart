DateTime? _dt(dynamic v) => v == null ? null : DateTime.tryParse(v as String);

class DeviceInfo {
  DeviceInfo({required this.id, required this.name, required this.status, required this.tier, this.lastSeenAt, this.lastSyncAt, this.removalProtection = 'NONE', this.batteryPercent, this.batteryCharging, this.controlsAllowed = true, this.uninstallGuard = false});
  /// The child switched the uninstall guard on: the phone closes the screens where the app could be removed.
  final bool uninstallGuard;
  final String id, name, status, tier;
  /// False until the child taps Allow on their own phone. Rules can be set meanwhile, but the phone does not follow them yet.
  final bool controlsAllowed;
  /// NONE = can be uninstalled freely, ADMIN = child must switch off device admin first, LOCKED = blocked by the system (managed phone).
  final String removalProtection;
  final DateTime? lastSeenAt, lastSyncAt;
  /// Last value the phone reported on a heartbeat; null until it has reported one (older child apps never do).
  final int? batteryPercent;
  final bool? batteryCharging;
  bool get isStrong => tier == 'STRONG';
  bool get isActive => status == 'ACTIVE';

  factory DeviceInfo.fromJson(Map<String, dynamic> j) => DeviceInfo(
        id: j['id'] as String, name: j['name'] as String, status: (j['status'] ?? 'ACTIVE') as String,
        tier: (j['enforcementTier'] ?? 'BASIC') as String, lastSeenAt: _dt(j['lastSeenAt']), lastSyncAt: _dt(j['lastSyncAt']),
        removalProtection: (j['removalProtection'] ?? 'NONE') as String,
        // an older server sends no such field: treat the phone as allowed
        controlsAllowed: !j.containsKey('controlsAllowedAt') || j['controlsAllowedAt'] != null,
        uninstallGuard: j['uninstallGuard'] == true,
        batteryPercent: (j['batteryPercent'] as num?)?.toInt(), batteryCharging: j['batteryCharging'] as bool?,
      );
}

class Child {
  Child({required this.id, required this.name, required this.birthYear, required this.devices});
  final String id, name;
  final int birthYear;
  final List<DeviceInfo> devices;
  List<DeviceInfo> get activeDevices => devices.where((d) => d.isActive).toList();

  factory Child.fromJson(Map<String, dynamic> j) => Child(
        id: j['id'] as String, name: j['displayName'] as String, birthYear: (j['birthYear'] ?? 0) as int,
        devices: ((j['devices'] ?? []) as List).map((d) => DeviceInfo.fromJson(d as Map<String, dynamic>)).toList(),
      );
}

class FamilyAccount {
  FamilyAccount({required this.id, required this.name, required this.role, required this.children});
  final String id, name, role;
  final List<Child> children;

  factory FamilyAccount.fromJson(Map<String, dynamic> j) => FamilyAccount(
        id: j['id'] as String, name: j['name'] as String, role: j['role'] as String,
        children: ((j['children'] ?? []) as List).map((c) => Child.fromJson(c as Map<String, dynamic>)).toList(),
      );
}

/// A remote command as the parent sees it. `status` is the server's honest state.
class CommandView {
  CommandView({required this.id, required this.deviceId, required this.type, required this.status, required this.createdAt,
      this.targetPackage, this.tier, this.failureCode});
  final String id, deviceId, type, status;
  final String? targetPackage, tier, failureCode;
  final DateTime createdAt;

  bool get isOpen => status == 'PENDING' || status == 'SENT' || status == 'RECEIVED';
  bool get isBlockKind => type == 'BLOCK_APPLICATION' || type == 'UNBLOCK_APPLICATION';

  factory CommandView.fromJson(Map<String, dynamic> j) => CommandView(
        id: j['id'] as String, deviceId: j['deviceId'] as String, type: j['type'] as String, status: j['status'] as String,
        targetPackage: j['targetPackage'] as String?, tier: j['enforcementTier'] as String?,
        failureCode: j['failureCode'] as String?, createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

class AppNotification {
  AppNotification({required this.id, required this.type, required this.title, required this.body, required this.createdAt, required this.read, this.childId, this.kind, this.deviceId});
  final String id, type, title, body;
  final DateTime createdAt;
  final bool read;
  final String? childId; // set on notifications about one child (e.g. the weekly summary)
  final String? deviceId; // set when the notification is about one phone (offline, battery, lost mode...)
  final String? kind; // finer type inside the notification data, e.g. REMOVAL_REQUEST or PROTECTION_LOST

  factory AppNotification.fromJson(Map<String, dynamic> j) => AppNotification(
        id: j['id'] as String, type: j['type'] as String, title: j['title'] as String, body: j['body'] as String,
        createdAt: DateTime.parse(j['createdAt'] as String), read: j['readAt'] != null,
        childId: (j['data'] as Map?)?['childId'] as String?, kind: (j['data'] as Map?)?['kind'] as String?, deviceId: (j['data'] as Map?)?['deviceId'] as String?,
      );
}

class TimeRequest {
  TimeRequest({required this.id, required this.minutes, required this.status, required this.createdAt, this.reason, this.granted});
  final String id, status;
  final int minutes;
  final int? granted;
  final String? reason;
  final DateTime createdAt;
  bool get pending => status == 'PENDING';

  factory TimeRequest.fromJson(Map<String, dynamic> j) => TimeRequest(
        id: j['id'] as String, minutes: j['requestedMinutes'] as int, status: j['status'] as String, reason: j['reason'] as String?,
        granted: j['grantedMinutes'] as int?, createdAt: DateTime.parse(j['createdAt'] as String),
      );
}

class AppEntry {
  AppEntry({required this.packageName, required this.label, this.category});
  final String packageName, label;
  final String? category;
}
