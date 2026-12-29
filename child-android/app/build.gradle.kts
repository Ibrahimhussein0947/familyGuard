import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Release signing: read from child-android/key.properties (git-ignored; see key.properties.example).
// Without that file the release build is still produced, but unsigned, so it cannot be installed.
val keyProps = Properties().apply {
    val f = rootProject.file("key.properties")
    if (f.exists()) f.inputStream().use { load(it) }
}

// Push is optional: the Firebase plugin only runs when the project's google-services.json is present.
// Without it the app builds and works by polling (see documentation/deployment/PUSH-SETUP.md).
if (file("google-services.json").exists()) apply(plugin = "com.google.gms.google-services")

// -PplayStore builds the version for Google Play: without the permissions Play does not grant a parental-control app.
val playStore = hasProperty("playStore")

android {
    namespace = "com.familyguard.child"
    compileSdk = 36
    defaultConfig {
        applicationId = "com.familyguard.child"
        minSdk = 26
        targetSdk = if (playStore) 36 else 35 // Play requires 36 for new apps
        versionCode = 1
        versionName = "0.1.0"
        // Debug builds talk to the host machine from the emulator over plain http (see src/debug manifest).
        // Release builds MUST pass -PapiBase=https://... ; the default below is deliberately unusable.
        buildConfigField("String", "API_BASE", "\"" + (findProperty("apiBase") ?: "https://api.invalid/v1") + "\"")
        buildConfigField("boolean", "PLAY_STORE", playStore.toString())
    }
    if (playStore) sourceSets.getByName("release").manifest.srcFile("src/play/AndroidManifest.xml")
    signingConfigs {
        if (keyProps.containsKey("storeFile")) {
            create("release") {
                storeFile = rootProject.file(keyProps.getProperty("storeFile"))
                storePassword = keyProps.getProperty("storePassword")
                keyAlias = keyProps.getProperty("keyAlias")
                keyPassword = keyProps.getProperty("keyPassword")
            }
        }
    }
    buildTypes {
        release {
            signingConfigs.findByName("release")?.let { signingConfig = it }
        }
        debug {
            buildConfigField("String", "API_BASE", "\"" + (findProperty("apiBase") ?: "http://10.0.2.2:3000/v1") + "\"")
        }
    }
    buildFeatures { buildConfig = true }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
}

dependencies {
    implementation("androidx.work:work-runtime-ktx:2.9.1")
    implementation(platform("com.google.firebase:firebase-bom:33.7.0"))
    implementation("com.google.firebase:firebase-messaging")
    // Ed25519 verification of server-signed commands (java.security Ed25519 only exists on API 33+, minSdk is 26).
    implementation("org.bouncycastle:bcprov-jdk18on:1.78.1")
    // Google's code scanner for pairing by QR. It runs in Google Play services and needs no camera permission in this app.
    implementation("com.google.android.gms:play-services-code-scanner:16.1.0")
    // draws the QR code that invites a friend to a game
    implementation("com.google.zxing:core:3.5.3")

    // Remote camera: one photo or short video, taken on screen at a parent's request (CaptureActivity).
    val cameraX = "1.4.1"
    implementation("androidx.camera:camera-core:$cameraX")
    implementation("androidx.camera:camera-camera2:$cameraX")
    implementation("androidx.camera:camera-lifecycle:$cameraX")
    implementation("androidx.camera:camera-video:$cameraX")
    implementation("androidx.camera:camera-view:$cameraX")
    implementation("androidx.activity:activity:1.9.3")

    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20240303") // android.jar's org.json is a stub on the JVM
}
