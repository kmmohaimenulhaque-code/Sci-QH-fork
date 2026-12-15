# Sci-QH v0.8.0 Release, Android Play Store & Updater Configuration

## 1. Android Dual-Flavor Build (`play` AAB vs `github` APK)
- **Target / Compile SDK:** `API 35+` (Android 15) with Kotlin `WindowInsetsCompat` edge-to-edge padding mapped to CSS `env(safe-area-inset-*)`.
- **16 KB Page Size Alignment:** All Rust/NDK `.so` libraries (`arm64-v8a`, `armeabi-v7a`) built with NDK r27+ (`-Wl,-z,max-page-size=16384`) and verified in CI via `llvm-objdump -p` / `zipalign -c -P 16 4`.
- **`play` Flavor (Google Play `.aab`):** Compiled with `VITE_ANDROID_FLAVOR=play`; physically excludes `REQUEST_INSTALL_PACKAGES` and any external `.apk` download/updater code paths. Uses Google Play In-App Updates / Store link only.
- **`github` Flavor (Sideload `.apk`):** Compiled with `VITE_ANDROID_FLAVOR=github`; manual-tap Update Checker queries signed `latest.json` on GitHub Releases.

## 2. Desktop Updater (Linux / Windows / macOS)
- Uses Tauri v2 `tauri-plugin-updater` with signed `latest.json` verified against embedded Ed25519 public key.
- Manual check only by default (`autoCheckOptIn: false` in `sciqh_persisted_state_v2`).

## 3. Play Store Data Safety Summary
- **Data Collected:** None (`No data collected`).
- **Data Shared:** None (`No data shared`).
- **On-Device Storage:** Case Boards, Study Spaces, images, PDFs, and offline Hadith packs stay locally on device. Network requests occur only on explicit user action (Quran Foundation runtime ayah fetch, `Opens online` links, or manual Update Check).

## 4. CI Signing Secrets (Names Only — Never Committed)
- Android: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`, `PLAY_SERVICE_ACCOUNT_JSON`
- Tauri Updater: `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
- Apple/macOS: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_ID`, `APPLE_PASSWORD`, `APPLE_TEAM_ID`
- Windows: `WINDOWS_CERTIFICATE`, `WINDOWS_CERTIFICATE_PASSWORD`
