import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function readJson(rel) {
  return JSON.parse(readFileSync(path.join(root, rel), "utf8"));
}

function writeJson(rel, value) {
  writeFileSync(path.join(root, rel), `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

function parseSemver(version, label) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) {
    throw new Error(`${label} 版本格式无效: ${version}`);
  }
  const [, major, minor, patch] = match;
  return Number(major) * 100 + Number(minor) * 10 + Number(patch);
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function matchOne(text, regex, label) {
  const match = regex.exec(text);
  if (!match) {
    throw new Error(`未找到 ${label}`);
  }
  return match[1];
}

function checkVersions() {
  const pkg = readJson("package.json");
  const lock = readJson("package-lock.json");
  const tauriConf = readJson("src-tauri/tauri.conf.json");
  const mobileVersion = readJson("mobile/version.json");

  const cargoToml = readFileSync(path.join(root, "src-tauri/Cargo.toml"), "utf8");
  const cargoLock = readFileSync(path.join(root, "src-tauri/Cargo.lock"), "utf8");
  const readme = readFileSync(path.join(root, "README.md"), "utf8");

  const cargoTomlVersion = matchOne(
    cargoToml,
    /\[package\][\s\S]*?\nversion\s*=\s*"([^"]+)"/,
    "src-tauri/Cargo.toml [package].version",
  );
  const cargoLockVersion = matchOne(
    cargoLock,
    /\[\[package\]\]\s*\r?\nname\s*=\s*"floral-notepaper"\s*\r?\nversion\s*=\s*"([^"]+)"/,
    "src-tauri/Cargo.lock floral-notepaper version",
  );
  const readmeWindows = matchOne(
    readme,
    /\|\s*Windows\s*\|\s*(\d+\.\d+\.\d+)/,
    "README.md Windows 版本",
  );
  const readmeAndroid = matchOne(
    readme,
    /\|\s*Android\s*\|\s*(\d+\.\d+\.\d+)/,
    "README.md Android 版本",
  );
  const readmeAndroidZip = matchOne(
    readme,
    /floral-android-(\d+\.\d+\.\d+)\.zip/,
    "README.md Android 下载链接",
  );

  const desktopTarget = pkg.version;
  parseSemver(desktopTarget, "package.json");
  const desktopChecks = [
    ["package.json", pkg.version],
    ["package-lock.json version", lock.version],
    ['package-lock.json packages[""].version', lock.packages?.[""]?.version],
    ["src-tauri/Cargo.toml", cargoTomlVersion],
    ["src-tauri/Cargo.lock", cargoLockVersion],
    ["src-tauri/tauri.conf.json", tauriConf.version],
    ["README.md Windows", readmeWindows],
  ];

  const androidTarget = mobileVersion.versionName;
  const expectedCode = parseSemver(androidTarget, "mobile/version.json");
  const androidChecks = [
    ["mobile/version.json versionName", mobileVersion.versionName],
    ["README.md Android", readmeAndroid],
    ["README.md Android 下载链接", readmeAndroidZip],
  ];

  const mismatches = [];
  for (const [label, value] of desktopChecks) {
    if (value !== desktopTarget) {
      mismatches.push(`桌面端 ${label}: 期望 ${desktopTarget}，实际 ${value}`);
    }
  }
  for (const [label, value] of androidChecks) {
    if (value !== androidTarget) {
      mismatches.push(`Android ${label}: 期望 ${androidTarget}，实际 ${value}`);
    }
  }
  if (mobileVersion.versionCode !== expectedCode) {
    mismatches.push(
      `mobile/version.json versionCode: 期望 ${expectedCode}，实际 ${mobileVersion.versionCode}`,
    );
  }

  if (mismatches.length > 0) {
    console.error("版本校验失败:");
    for (const line of mismatches) {
      console.error(`  - ${line}`);
    }
    process.exit(1);
  }
  console.log(`版本校验通过: Windows ${desktopTarget} / Android ${androidTarget} (${expectedCode})`);
}

function setVersions(desktop, android) {
  parseSemver(desktop, "--desktop");
  const androidCode = parseSemver(android, "--android");

  const pkg = readJson("package.json");
  pkg.version = desktop;
  writeJson("package.json", pkg);

  const lock = readJson("package-lock.json");
  lock.version = desktop;
  if (lock.packages?.[""]) {
    lock.packages[""].version = desktop;
  }
  writeJson("package-lock.json", lock);

  const tauriConf = readJson("src-tauri/tauri.conf.json");
  tauriConf.version = desktop;
  writeJson("src-tauri/tauri.conf.json", tauriConf);

  const mobileVersion = readJson("mobile/version.json");
  mobileVersion.versionName = android;
  mobileVersion.versionCode = androidCode;
  writeFileSync(
    path.join(root, "mobile/version.json"),
    `${JSON.stringify(mobileVersion)}\n`,
    "utf8",
  );

  const cargoTomlPath = path.join(root, "src-tauri/Cargo.toml");
  const cargoToml = readFileSync(cargoTomlPath, "utf8").replace(
    /(\[package\][\s\S]*?\nversion\s*=\s*")[^"]+(")/,
    `$1${desktop}$2`,
  );
  writeFileSync(cargoTomlPath, cargoToml, "utf8");

  const cargoLockPath = path.join(root, "src-tauri/Cargo.lock");
  const cargoLock = readFileSync(cargoLockPath, "utf8").replace(
    /(\[\[package\]\]\s*\r?\nname\s*=\s*"floral-notepaper"\s*\r?\nversion\s*=\s*")[^"]+(")/,
    `$1${desktop}$2`,
  );
  writeFileSync(cargoLockPath, cargoLock, "utf8");

  const readmePath = path.join(root, "README.md");
  let readme = readFileSync(readmePath, "utf8");
  readme = readme
    .replace(/(\|\s*Windows\s*\|\s*)\d+\.\d+\.\d+/, `$1${desktop}`)
    .replace(/(\|\s*Android\s*\|\s*)\d+\.\d+\.\d+/, `$1${android}`)
    .replace(
      new RegExp(escapeRegExp("floral-android-") + "\\d+\\.\\d+\\.\\d+" + escapeRegExp(".zip"), "g"),
      `floral-android-${android}.zip`,
    );
  writeFileSync(readmePath, readme, "utf8");

  console.log(`已更新版本: Windows ${desktop} / Android ${android} (${androidCode})`);
}

const args = process.argv.slice(2);
const command = args[0];

if (command === "check") {
  checkVersions();
} else if (command === "set") {
  let desktop = "";
  let android = "";
  for (let i = 1; i < args.length; i += 2) {
    if (args[i] === "--desktop") desktop = args[i + 1] ?? "";
    else if (args[i] === "--android") android = args[i + 1] ?? "";
  }
  if (!desktop || !android) {
    console.error("用法: node scripts/version.mjs set --desktop X.Y.Z --android X.Y.Z");
    process.exit(1);
  }
  setVersions(desktop, android);
} else {
  console.error("用法: node scripts/version.mjs <check|set>");
  process.exit(1);
}
