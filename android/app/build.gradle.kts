import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// The Harbor server files live in the repository root. Copy them into the APK as
// assets/harbor/ at build time, so there is only one copy of the server code.
val harborRepo = rootProject.projectDir.parentFile
val syncHarborAssets = tasks.register<Sync>("syncHarborAssets") {
    from(harborRepo) {
        include("*.mjs", "package.json")
        exclude("*.test.mjs")
    }
    from(File(harborRepo, "collectors")) {
        into("collectors")
    }
    from(File(harborRepo, "public")) {
        into("public")
    }
    into(layout.buildDirectory.dir("generated/harborAssets/harbor"))
}

android {
    namespace = "com.harbor.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.harbor.app"
        minSdk = 24
        targetSdk = 34
        versionCode = 1
        versionName = "1.0.0"
        ndk {
            abiFilters += "arm64-v8a"
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            // Signed with the debug key so GitHub Actions produces an installable APK
            // without extra secrets. Replace this with your own key before publishing.
            signingConfig = signingConfigs.getByName("debug")
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }

    sourceSets["main"].assets.srcDir(layout.buildDirectory.dir("generated/harborAssets"))
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

tasks.named("preBuild") {
    dependsOn(syncHarborAssets)
}

dependencies {
    implementation("io.github.fellow99:node-bridge:0.2.0")
    runtimeOnly("io.github.fellow99:node-runtime:26.13.0")
}
