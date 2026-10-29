plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "dev.hashcodcodespace.twindesk"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.hashcodcodespace.twindesk"
        minSdk = 29   // Android 10+, matching TwinDesk's own baseline and this project's scope
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0-skeleton"
    }

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    // Community-maintained libwebrtc Android build (Google stopped publishing official builds to
    // Maven). Confirmed to exist on Maven Central as of this build (maven-metadata.xml checked
    // directly); re-check for a newer release before relying on this version long-term.
    implementation("io.github.webrtc-sdk:android:150.7871.04")
}
