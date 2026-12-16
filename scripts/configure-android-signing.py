#!/usr/bin/env python3
"""Idempotent Android Gradle Kotlin DSL (build.gradle.kts) signing & API 36 / 16KB injector.

- Uses pure Kotlin stdlib (`readLines`, `mutableMapOf`) to parse `keystore.properties`
  with ZERO `java.io.*`, `java.util.*`, or `import java.*` references (avoiding
  Gradle Kotlin DSL's `Project.java: JavaPluginExtension` receiver shadowing).
- Guards `keystore.properties` and CI env var fallbacks (names only; never hardcodes secrets)
  so unsigned/debug builds configure cleanly even when no keystore is present.
- Sets API 36 (`compileSdk = 36`, `targetSdk = 36`), `minSdk >= 26`, and 16 KB ELF page
  alignment (`packaging { jniLibs { useLegacyPackaging = false } }`).
"""

from __future__ import annotations

import pathlib
import re
import sys

SIGNING_HEADER = """val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProps = mutableMapOf<String, String>()
if (keystorePropertiesFile.exists()) {
    keystorePropertiesFile.readLines(Charsets.UTF_8).forEach { rawLine ->
        val line = rawLine.trim()
        if (line.isNotEmpty() && !line.startsWith("#") && !line.startsWith("!")) {
            val eq = line.indexOf('=')
            if (eq > 0) {
                val k = line.substring(0, eq).trim()
                val v = line.substring(eq + 1).trim()
                    .replace("\\\\:", ":")
                    .replace("\\\\=", "=")
                    .replace("\\\\\\\\", "\\\\")
                keystoreProps[k] = v
            }
        }
    }
}
val hasReleaseKeystore = keystorePropertiesFile.exists() &&
    !keystoreProps["storeFile"].isNullOrBlank() &&
    !keystoreProps["keyAlias"].isNullOrBlank()
val envKeystorePath = System.getenv("ANDROID_KEYSTORE_PATH")
val envKeyAlias = System.getenv("ANDROID_KEY_ALIAS")
val envStorePassword = System.getenv("ANDROID_KEYSTORE_PASSWORD")
val envKeyPassword = System.getenv("ANDROID_KEY_PASSWORD")
val hasEnvKeystore = !envKeystorePath.isNullOrBlank() && !envKeyAlias.isNullOrBlank()"""

SIGNING_CONFIGS_BLOCK = """    signingConfigs {
        if (hasReleaseKeystore) {
            create("release") {
                keyAlias = keystoreProps["keyAlias"]
                keyPassword = keystoreProps["keyPassword"]
                storeFile = rootProject.file(keystoreProps["storeFile"]!!)
                storePassword = keystoreProps["storePassword"]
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

    # 1. Inject pure-Kotlin optional keystore loader before `android {` (no java.* imports)
    if "val keystorePropertiesFile" not in out:
        out = out.replace("android {", SIGNING_HEADER + "\n\nandroid {", 1)

    # 2. Inject optional signingConfigs inside `android {`
    if "signingConfigs {" not in out:
        out = out.replace("android {\n", "android {\n" + SIGNING_CONFIGS_BLOCK + "\n", 1)

    # 3. Wire safe findByName("release") inside getByName("release") {
    if 'signingConfigs.findByName("release")' not in out:
        out = out.replace(
            'getByName("release") {',
            'getByName("release") {\n            signingConfig = signingConfigs.findByName("release")',
            1,
        )

    # 4. Enforce API 36 (required by androidx.activity 1.13.0 & androidx.core 1.18.0),
    #    minSdk >= 26 (required by tauri-android), and 16 KB ELF alignment
    out = re.sub(r"\bcompileSdk\s*=\s*\d+", "compileSdk = 36", out)
    out = re.sub(r"\btargetSdk\s*=\s*\d+", "targetSdk = 36", out)
    out = re.sub(
        r"\bminSdk\s*=\s*(\d+)",
        lambda m: f"minSdk = {max(26, int(m.group(1)))}",
        out,
    )
    if "useLegacyPackaging = false" not in out:
        out = out.replace("android {\n", "android {\n" + PACKAGING_16KB_BLOCK + "\n", 1)

    return out


def ensure_gradle_properties(gradle_props_path: pathlib.Path) -> None:
    """Suppress AGP compileSdk 36 warning if Tauri's generated AGP is older than 8.9."""
    flag = "android.suppressUnsupportedCompileSdk=36"
    existing = gradle_props_path.read_text(encoding="utf-8") if gradle_props_path.exists() else ""
    if flag not in existing:
        sep = "\n" if existing and not existing.endswith("\n") else ""
        gradle_props_path.write_text(
            existing + sep + "# Allow API 36 for androidx.activity 1.13.0 / androidx.core 1.18.0\n" + flag + "\n",
            encoding="utf-8",
        )


def main() -> int:
    target = pathlib.Path(
        sys.argv[1] if len(sys.argv) > 1 else "src-tauri/gen/android/app/build.gradle.kts"
    )
    if not target.exists():
        print(f"Target not found: {target}", file=sys.stderr)
        return 1
    patched = patch_build_gradle_kts(target.read_text(encoding="utf-8"))
    target.write_text(patched, encoding="utf-8")
    gradle_props = target.parent.parent / "gradle.properties"
    if target.parent.parent.exists():
        ensure_gradle_properties(gradle_props)
    print(f"Configured Android Gradle signing + API36/minSdk26/16KB in {target}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
