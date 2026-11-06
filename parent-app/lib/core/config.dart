import 'package:flutter/foundation.dart';

/// API base URL. Override at build/run time: --dart-define=API_BASE=https://api.example.com/v1
/// Defaults: Android emulator reaches the host machine at 10.0.2.2, everything else uses localhost.
String get apiBase {
  const fromEnv = String.fromEnvironment('API_BASE');
  if (fromEnv.isNotEmpty) return fromEnv;
  if (!kIsWeb && defaultTargetPlatform == TargetPlatform.android) return 'http://10.0.2.2:3000/v1';
  return 'http://localhost:3000/v1';
}

/// Version of the notice shown to guardians when they create a pairing code.
const policyVersion = '2026-01';
