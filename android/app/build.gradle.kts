plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Versiya CI'dan (GitHub Actions run raqami) — har yig'ishda oshib boradi, avto-yangilanish shunga qaraydi
val buildNo = (System.getenv("ARES_BUILD") ?: "1").toInt()

android {
    namespace = "uz.ares.phone"
    compileSdk = 34

    defaultConfig {
        applicationId = "uz.ares.phone"
        minSdk = 26
        targetSdk = 34
        versionCode = buildNo
        versionName = "1.0.$buildNo"
        // Telefonlar ARM; x86_64 — faqat emulyatorda sinash uchun (CI)
        ndk { abiFilters += if (System.getenv("ARES_EMULATOR") == "1") listOf("x86_64") else listOf("arm64-v8a", "armeabi-v7a") }
    }

    // Imzo kaliti faqat CI secret'laridan (repoda saqlanmaydi). Bir xil kalit — telefon yangilanishni qabul qiladi.
    val ks = System.getenv("ARES_KEYSTORE_FILE")
    signingConfigs {
        if (ks != null) {
            create("release") {
                storeFile = file(ks)
                storePassword = System.getenv("ARES_KEYSTORE_PASS")
                keyAlias = System.getenv("ARES_KEY_ALIAS") ?: "ares"
                keyPassword = System.getenv("ARES_KEY_PASS") ?: System.getenv("ARES_KEYSTORE_PASS")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (ks != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    packaging { resources.excludes += "/META-INF/{AL2.0,LGPL2.1}" }
}

dependencies {
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    // TDLib'ning Java qismi (rasmiy manbadan CI'da yig'iladi: android/tdlib.sh)
    implementation("androidx.annotation:annotation:1.8.2")
    // Internetsiz nutqni tanish (Vosk, o'zbekcha)
    implementation("com.alphacephei:vosk-android:0.3.47")
    // «Salom Ares» va ovoz egasi: telefon ichida (ONNX)
    implementation("com.microsoft.onnxruntime:onnxruntime-android:1.20.0")
}
