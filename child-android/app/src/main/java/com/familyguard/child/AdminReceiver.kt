package com.familyguard.child

import android.app.admin.DeviceAdminReceiver

/** Device Owner component (Tier B). Provisioned with: adb shell dpm set-device-owner com.familyguard.child/.AdminReceiver */
class AdminReceiver : DeviceAdminReceiver()
