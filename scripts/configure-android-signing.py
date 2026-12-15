#!/usr/bin/env python3
"""Idempotent Android Gradle Kotlin DSL (build.gradle.kts) signing & API 35 / 16KB injector.

- Places `import java.io.FileInputStream` and `import java.util.Properties` at the top of the file.
- Guards `keystore.properties` and CI env var fallbacks (names only; never hardcodes secrets)
  so unsigned/debug builds configure cleanly even when no keystore is present.
- Preserves API 35 (`compileSdk = 35`, `targetSdk = 35`) and 16 KB ELF page alignment
  (`packaging { jniLibs { useLegacyPackaging = false } }`).
"""

from __future__ import annotations

import pathlib
import re
import sys

SIGNING_HEADER = """val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProperties = Properties()
if (keystorePropertiesFile.exists()) {
    FileInputStream(keystorePropertiesFile).use { keystoreProperties.load(it) }
}
val hasReleaseKeystore = keystorePropertiesFile.exists() &&
    !keystoreProperties.getProperty("storeFile").isNullOrBlank() &&
    !keystoreProperties.getProperty("keyAlias").isNullOrBlank()
val envKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
val envKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
val envStorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val envKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")
val hasEnvKeystore = !envKeystorePath.isNullOrBlank() && !envKeyAlias.isNullOrBlank()"""

SIGNING_CONFIGS_BLOCK = """    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("keyPassword")
                storeFile = rootProject.file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("storePassword")
            }
        } else if (hasEnvKeystore) {
            create("release") {
                keyAlias = envKeyAlias!!
                keyPassword = envKeyPassword ?: ""
                storeFile = file(envKeystorePath!!)
                storePassword = envStorePassword ?: ""
            }
        }
    }"""

PACKAGING_16KB_BLOCK = """    packaging {
        jniLibs {
            useLegacyPackaging = false
        }
    }"""


def patch_build_gradle_kts(src: str) -> str:
    out = src

    # 1. Ensure imports are at the very top of build.gradle.kts (before plugins {})
    imports_to_add: list[str] = []
    if "import java.io.FileInputStream" not in out:
        imports_to_add.append("import java.io.FileInputStream")
    if "import java.util.Properties" not in out:
        imports_to_add.append("import java.util.Properties")
    if imports_to_add:
        out = "\n".join(imports_to_add) + "\n" + out

    # 2. Inject optional keystore loader before `android {`
    if "val keystorePropertiesFile" not in out:
        out = out.replace("android {", SIGNING_HEADER + "\n\nandroid {", 1)

    # 3. Inject optional signingConfigs inside `android {`
    if "signingConfigs {" not in out:
        out = out.replace("android {\n", "android {\n" + SIGNING_CONFIGS_BLOCK + "\n", 1)

    # 4. Wire safe findByName("release") inside getByName("release") {
    if 'signingConfigs.findByName("release")' not in out:
        out = out.replace(
            'getByName("release") {',
            'getByName("release") {\n            signingConfig = signingConfigs.findByName("release")',
            1,
        )

    # 5. Retain API 35 & 16 KB ELF alignment
    out = re.sub(r"\bcompileSdk\s*=\s*\d+", "compileSdk = 35", out)
    out = re.sub(r"\btargetSdk\s*=\s*\d+", "targetSdk = 35", out)
    if "useLegacyPackaging = false" not in out:
        out = out.replace("android {\n", "android {\n" + PACKAGING_16KB_BLOCK + "\n", 1)

    return out


def main() -> int:
    target = pathlib.Path(
        sys.argv[1] if len(sys.argv) > 1 else "src-tauri/gen/android/app/build.gradle.kts"
    )
    if not target.exists():
        print(f"Target not found: {target}", file=sys.stderr)
        return 1
    patched = patch_build_gradle_kts(target.read_text(encoding="utf-8"))
    target.write_text(patched, encoding="utf-8")
    print(f"Configured Android Gradle signing + API35/16KB in {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
