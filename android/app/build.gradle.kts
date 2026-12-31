plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.plugin.compose")
    id("org.jetbrains.kotlin.plugin.serialization")
}

// The release signing key comes from the environment (CI secrets). It must never change: Android only
// installs an update signed with the same key, and the app's fixed device id is tied to that key too.
val keystore = System.getenv("ANDROID_KEYSTORE_PATH")
val testApp = findProperty("testApp") == "true"

android {
    namespace = "io.github.engineerdilnawaz.landrop"
    compileSdk { version = release(37) { minorApiLevel = 2 } }

    defaultConfig {
        applicationId = "io.github.engineerdilnawaz.landrop"
        // -PtestApp=true: "AirVite Test", a separate app beside the installed AirVite (whose data it never touches),
        // for trying a branch on a phone that can't be cabled to this computer, and the beta's app (.github/workflows/beta.yml).
        // Its launcher icons carry a TEST badge (src/testApp/res) and it only updates to beta pre-releases (Updates.kt).
        if (testApp) applicationIdSuffix = ".test"
        manifestPlaceholders["appLabel"] = if (testApp) "AirVite Test" else "AirVite"
        buildConfigField("boolean", "TEST_APP", testApp.toString())
        minSdk = 29
        targetSdk = 36
        versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
        versionName = (findProperty("versionName") as String?) ?: "0.0.0"
    }

    signingConfigs {
        if (keystore != null) {
            create("release") {
                storeFile = file(keystore)
                storePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("ANDROID_KEY_ALIAS")
                keyPassword = System.getenv("ANDROID_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            // R8 drops the parts of Compose, Ktor, CameraX and the rest the app never calls: ~43 MB down to a fraction.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            signingConfig = signingConfigs.findByName("release") ?: signingConfigs.getByName("debug")
            // Phones only: WebRTC's native code for emulators' x86 would add megabytes nobody runs. Debug keeps all.
            ndk { abiFilters += listOf("arm64-v8a", "armeabi-v7a") }
        }
    }

    // AirVite Test's resources replace the app's own of the same name (build types outrank main).
    if (testApp) {
        sourceSets.getByName("debug").res.srcDir("src/testApp/res")
        sourceSets.getByName("release").res.srcDir("src/testApp/res")
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    packaging {
        resources.excludes += "/META-INF/{AL2.0,LGPL2.1,INDEX.LIST,io.netty.versions.properties}"
    }
}

dependencies {
    implementation(platform("androidx.compose:compose-bom:2026.12.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.ui:ui-tooling-preview")
    debugImplementation("androidx.compose.ui:ui-tooling")
    implementation("androidx.activity:activity-compose:1.13.0")
    implementation("androidx.core:core-splashscreen:1.2.0")
    // Links open in a browser tab inside LANDrop (Custom Tabs), not by leaving for the browser app.
    implementation("androidx.browser:browser:1.8.0")
    implementation("androidx.lifecycle:lifecycle-viewmodel-compose:2.11.1")
    implementation("androidx.lifecycle:lifecycle-runtime-compose:2.11.1")
    implementation("androidx.navigation:navigation-compose:2.10.2")
    // A chat's messages read a page at a time as they're scrolled to, kept while its info is open.
    implementation("androidx.paging:paging-runtime:3.5.3")
    implementation("androidx.paging:paging-compose:3.5.3")
    // Developer mode's monitor card: each frame's time and whether it was janky (DevMetrics).
    implementation("androidx.metrics:metrics-performance:1.0.0")
    // Pictures: read, scaled, cached in memory and shared between tiles; GIFs and stickers play.
    implementation("io.coil-kt.coil3:coil-compose:3.7.0")
    implementation("io.coil-kt.coil3:coil-gif:3.7.0")
    implementation("io.coil-kt.coil3:coil-network-okhttp:3.7.0")
    implementation("io.coil-kt.coil3:coil-svg:3.7.0")
    implementation("org.jetbrains.kotlinx:kotlinx-serialization-json:1.13.0")
    // The small server other LANDrops talk to, and the client this one talks to them with: OkHttp, whose sockets can
    // be put on the Wi-Fi when the phone's way out is mobile data (see LocalRoute).
    implementation("io.ktor:ktor-server-cio:3.6.2")
    implementation("io.ktor:ktor-server-websockets:3.6.2")
    implementation("io.ktor:ktor-client-okhttp:3.6.2")
    // Draws this phone's QR code on the Devices tab.
    implementation("com.google.zxing:core:3.5.3")
    // The camera for scanning another device's QR code.
    implementation("androidx.camera:camera-camera2:1.6.1")
    implementation("androidx.camera:camera-lifecycle:1.6.1")
    implementation("androidx.camera:camera-view:1.6.1")
    // The in-app camera's videos.
    implementation("androidx.camera:camera-video:1.6.1")
    // Plays videos, streamed ones too, starting as soon as a moment of them is in.
    implementation("androidx.media3:media3-exoplayer:1.11.1")
    // Streams read over OkHttp, which can be told never to follow a device's redirect (Media3's own HTTP reader can't).
    implementation("androidx.media3:media3-datasource-okhttp:1.11.1")
    // Shrinks a screen recording small enough to send with a Developer mode issue.
    implementation("androidx.media3:media3-transformer:1.11.1")
    implementation("androidx.media3:media3-effect:1.11.1")
    // Looks for a newer LANDrop every few hours, even with the app closed (UpdateCheck).
    implementation("androidx.work:work-runtime-ktx:2.11.2")

    // Voice calls between paired phones: WebRTC carries the sound (WebRtcMedia), and Android's call system (Jetpack
    // Telecom) knows a call is on, so the earpiece, Bluetooth, a headset's button and a phone call coming in all behave.
    implementation("io.getstream:stream-webrtc-android:1.3.10")
    implementation("androidx.core:core-telecom:1.1.0")

    testImplementation("junit:junit:4.13.2")
}
