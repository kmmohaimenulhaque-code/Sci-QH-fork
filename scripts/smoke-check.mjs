import fs from "node:fs";
import path from "node:path";

const root = process.cwd();

function assert(cond, msg) {
  if (!cond) {
    console.error(`SMOKE CHECK FAILED: ${msg}`);
    process.exit(1);
  }
}

// 1. Web dist & 12 neural shards
const distDir = path.join(root, "dist");
assert(fs.existsSync(path.join(distDir, "index.html")), "dist/index.html missing — run npm run build first");

const sciences = [
  "physics", "chemistry", "mathematics", "biology", "neuroscience", "astronomy",
  "geology", "medicine", "psychology", "ecology", "computer-science", "engineering",
];
let totalShardNodes = 0;
for (const sci of sciences) {
  const shardPath = path.join(distDir, "data", `neural-shard-${sci}.json`);
  assert(fs.existsSync(shardPath), `Missing built shard: ${shardPath}`);
  const payload = JSON.parse(fs.readFileSync(shardPath, "utf8"));
  assert(Array.isArray(payload.nodes) && payload.nodes.length > 0, `Empty shard nodes in ${sci}`);
  totalShardNodes += payload.nodes.length;
}

// 2. Tauri Linux DMA-BUF guard & release profile
const mainRs = fs.readFileSync(path.join(root, "src-tauri/src/main.rs"), "utf8");
assert(mainRs.includes("WEBKIT_DISABLE_DMABUF_RENDERER"), "src-tauri/src/main.rs missing WEBKIT_DISABLE_DMABUF_RENDERER guard");

const cargoToml = fs.readFileSync(path.join(root, "src-tauri/Cargo.toml"), "utf8");
assert(cargoToml.includes("[profile.release]") && cargoToml.includes("strip = true"), "src-tauri/Cargo.toml missing stripped [profile.release]");

// 3. Release workflow split-per-abi Android build (no --debug fat APK)
const releaseYml = fs.readFileSync(path.join(root, ".github/workflows/release.yml"), "utf8");
assert(releaseYml.includes("--split-per-abi"), ".github/workflows/release.yml missing --split-per-abi");
assert(!releaseYml.includes("--apk --debug"), ".github/workflows/release.yml must not build --debug fat APKs");


// 4. Vercel fork deployment guard
const vercelPath = path.join(root, "vercel.json");
assert(fs.existsSync(vercelPath), "vercel.json missing");
const vercelJson = JSON.parse(fs.readFileSync(vercelPath, "utf8"));
assert(
  vercelJson.git && vercelJson.git.deploymentEnabled === false,
  "vercel.json must set git.deploymentEnabled === false to prevent accidental auto-deploys from the fork",
);
assert(
  !fs.existsSync(path.join(root, ".vercel", "project.json")),
  ".vercel/project.json must NOT exist in the repo",
);
const gitignore = fs.readFileSync(path.join(root, ".gitignore"), "utf8");
assert(gitignore.includes(".vercel/"), ".gitignore must contain .vercel/");
const applyReadmePath = path.join(root, "APPLY-README.md");
if (fs.existsSync(applyReadmePath)) {
  const applyReadme = fs.readFileSync(applyReadmePath, "utf8");
  assert(
    !applyReadme.includes("Vercel redeploys on push") && !applyReadme.includes("git push origin main"),
    "APPLY-README.md still contains inherited original-repo push/redeploy instructions",
  );
}

console.log(`SMOKE CHECK PASSED: dist/index.html, 12 shards (${totalShardNodes} nodes), Tauri Linux guard, stripped Cargo release profile, split-per-abi Android config, Vercel guard.`);
