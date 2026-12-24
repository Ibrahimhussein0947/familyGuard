import 'package:flutter/services.dart';

Future<String?> readDeviceZone() async {
  try {
    return await const MethodChannel('familyguard/device').invokeMethod<String>('timeZone');
  } on PlatformException {
    return null;
  } on MissingPluginException {
    return null; // tests, and platforms without the handler
  }
}
