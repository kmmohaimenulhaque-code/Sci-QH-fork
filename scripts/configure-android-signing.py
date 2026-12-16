#!/usr/bin/env python3
"""Idempotent Android Gradle Kotlin DSL (build.gradle.kts) signing & API 36 / 16KB injector.

- Strips ALL `import java.*` lines and replaces Tauri template `Properties().apply { ... }`
  plus any pre-existing `keystorePropertiesFile` / `signingConfigs` blocks with a single
  pure-Kotlin `.properties` parser (`readLines`, `mutableMapOf`).
- Zero `java.io.*`, `java.util.*`, or `import java.*` references in the output file.
- Guards `keystore.properties` and CI env var fallbacks (names only; never hardcodes secrets)
  so unsigned/debug builds configure cleanly even when no keystore is present.
- Sets API 36 (`compileSdk = 36`, `targetSdk = 36`), `minSdk >= 26`, and 16 KB ELF page
  alignment (`packaging { jniLibs { useLegacyPackaging = false } }`).
"""

from __future__ import annotations

import pathlib
import re
import sys

PURE_KOTLIN_PROPS_HELPER = """fun loadSimpleProps(path: String, useRoot: Boolean = false): MutableMap<String, String> {
    val props = mutableMapOf<String, String>()
    val propFile = if (useRoot) rootProject.file(path) else file(path)
    if (propFile.exists()) {
        propFile.readLines(Charsets.UTF_8).forEach { rawLine ->
            val line = rawLine.trim()
            if (line.isNotEmpty() && !line.startsWith("#") && !line.startsWith("!")) {
                val eq = line.indexOf('=')
                if (eq > 0) {
                    val k = line.substring(0, eq).trim()
                    val v = line.substring(eq + 1).trim()
                        .replace("\\\\:", ":")
                        .replace("\\\\=", "=")
                        .replace("\\\\\\\\", "\\\\")
                    props[k] = v
                }
            }
        }
    }
    return props
}"""

SIGNING_HEADER = """val keystorePropertiesFile = rootProject.file("keystore.properties")
val keystoreProps = loadSimpleProps("keystore.properties", useRoot = true)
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


def _strip_brace_block(src: str, start_pattern: str) -> str:
    """Remove all occurrences of a balanced `{ ... }` block matching `start_pattern`."""
    out = src
    while True:
        m = re.search(start_pattern, out)
        if not m:
            break
        brace_open = out.find("{", m.start())
        if brace_open == -1:
            break
        depth = 0
        end = brace_open
        while end < len(out):
            ch = out[end]
            if ch == "{":
                depth += 1
            elif ch == "}":
                depth -= 1
                if depth == 0:
                    end += 1
                    break
            end += 1
        # Consume trailing newline(s) cleanly
        while end < len(out) and out[end] in " \t":
            end += 1
        if end < len(out) and out[end] == "\n":
            end += 1
        out = out[: m.start()] + out[end:]
    return out


def patch_build_gradle_kts(src: str) -> str:
    out = src

    # 1. Strip any `import java.*` lines (including `import java.util.Properties`)
    out = re.sub(r"^[ \t]*import\s+java\.[^\n]*\n?", "", out, flags=re.MULTILINE)

    # 2. Strip any pre-existing `loadSimpleProps`, `tauriProperties = Properties()...`,
    #    `keystorePropertiesFile` / `keystoreProps` / `hasReleaseKeystore` / `hasEnvKeystore`
    #    and `signingConfigs { ... }` blocks so repeated runs or pre-populated templates
    #    never leave java.* loaders or duplicate blocks behind.
    had_tauri_props = "tauriProperties" in out
    out = _strip_brace_block(out, r"(?m)^[ \t]*fun\s+loadSimpleProps\s*\([^)]*\)[^{]*\{")
    out = _strip_brace_block(out, r"(?m)^[ \t]*val\s+tauriProperties\s*=\s*(?:java\.util\.)?Properties\(\)\.apply\s*\{")
    out = re.sub(r"(?m)^[ \t]*val\s+tauriProperties\s*=\s*loadSimpleProps\([^\n]*\)\s*\n?", "", out)

    # Remove legacy/template keystore loader lines & blocks
    out = _strip_brace_block(out, r"(?m)^[ \t]*if\s*\(keystorePropertiesFile\.exists\(\)\)\s*\{")
    out = _strip_brace_block(out, r"(?m)^[ \t]*val\s+keystoreProperties\s*=\s*(?:java\.util\.)?Properties\(\)\.apply\s*\{")
    out = re.sub(
        r"(?m)^[ \t]*val\s+(?:keystorePropertiesFile|keystoreProps|hasReleaseKeystore|envKeystorePath|envKeyAlias|envStorePassword|envKeyPassword|hasEnvKeystore)\b[^\n]*(?:\n[ \t]+[^\n]*)*\n?",
        "",
        out,
    )
    # Remove any `signingConfigs { ... }` block
    out = _strip_brace_block(out, r"(?m)^[ \t]*signingConfigs\s*\{")
    # Remove any `signingConfig = signingConfigs...` line so we re-wire once cleanly
    out = re.sub(r"(?m)^[ \t]*signingConfig\s*=\s*signingConfigs\.[^\n]*\n?", "", out)

    # Replace `tauriProperties.getProperty("k", "default")` with `(tauriProperties["k"] ?: "default")`
    out = re.sub(
        r'tauriProperties\.getProperty\(\s*"([^"]+)"\s*,\s*"([^"]*)"\s*\)',
        r'(tauriProperties["\1"] ?: "\2")',
        out,
    )
    out = re.sub(
        r'tauriProperties\.getProperty\(\s*"([^"]+)"\s*\)',
        r'tauriProperties["\1"]',
        out,
    )

    # 3. Inject single pure-Kotlin helper (+ tauriProperties if present) + signing header before `android {`
    header_parts = [PURE_KOTLIN_PROPS_HELPER]
    if had_tauri_props:
        header_parts.append('val tauriProperties = loadSimpleProps("tauri.properties", useRoot = false)')
    header_parts.append(SIGNING_HEADER)
    combined_header = "\n\n".join(header_parts)

    out = re.sub(r"\n{3,}", "\n\n", out).lstrip("\n")
    if "android {" in out:
        out = out.replace("android {", combined_header + "\n\nandroid {", 1)
    else:
        out = combined_header + "\n\n" + out

    # 4. Inject signingConfigs inside `android {`
    if "android {\n" in out:
        out = out.replace("android {\n", "android {\n" + SIGNING_CONFIGS_BLOCK + "\n", 1)

    # 5. Wire safe findByName("release") inside getByName("release") {
    if 'signingConfigs.findByName("release")' not in out:
        out = out.replace(
            'getByName("release") {',
            'getByName("release") {\n            signingConfig = signingConfigs.findByName("release")',
            1,
        )

    # 6. Enforce API 36 (required by androidx.activity 1.13.0 & androidx.core 1.18.0),
    #    minSdk >= 26 (required by tauri-android), and 16 KB ELF alignment
    out = re.sub(r"\bcompileSdk\s*=\s*\d+", "compileSdk = 36", out)
    out = re.sub(r"\btargetSdk\s*=\s*\d+", "targetSdk = 36", out)
    out = re.sub(
        r"\bminSdk\s*=\s*(\d+)",
        lambda m: f"minSdk = {max(26, int(m.group(1)))}",
        out,
    )
    # Ensure packaging block is in a deterministic position (below signingConfigs)
    out = _strip_brace_block(out, r"(?m)^[ \t]*packaging\s*\{\s*\n\s*jniLibs\s*\{\s*\n\s*useLegacyPackaging\s*=\s*false")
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
