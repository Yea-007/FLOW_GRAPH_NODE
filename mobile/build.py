"""Build the offline Android APK and the portable Windows LAN distributor."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import tempfile
import zipfile

ROOT = Path(__file__).resolve().parents[1]
MOBILE = ROOT / "mobile"
OUT = MOBILE / "out"
SIGNING = MOBILE / ".signing"
ENV = os.environ.copy()


def run(*args):
    subprocess.run([str(a) for a in args], cwd=ROOT, env=ENV, check=True)


def build():
    run(shutil.which("python") or "python", "-X", "utf8", MOBILE / "test_java.py")
    parser = argparse.ArgumentParser()
    parser.add_argument("--sdk", type=Path)
    parser.add_argument("--version-file", type=Path, default=MOBILE / "version.json")
    args = parser.parse_args()
    sdk = args.sdk or Path(os.environ.get("ANDROID_HOME") or Path.home() / "AppData/Local/Android/Sdk")
    platforms = sorted((p for p in (sdk / "platforms").glob("android-*") if p.name[8:].isdigit()), key=lambda p: int(p.name[8:]))
    if not platforms or int(platforms[-1].name[8:]) < 35:
        raise SystemExit("需要 Android SDK Platform 35 或更高。")
    build_tools = max((p for p in (sdk / "build-tools").iterdir() if (p / "aapt2.exe").exists()), key=lambda p: tuple(map(int,p.name.split("."))))
    android = platforms[-1] / "android.jar"
    java_home = Path(os.environ.get("JAVA_HOME", ""))
    def jdk(exe):
        path = java_home / "bin" / (exe + ".exe")
        return path if path.exists() else shutil.which(exe) or exe
    version = json.loads(args.version_file.read_text(encoding="utf8"))
    if not (version["applicationId"] == "com.floralnotepaper.mobile" and version["versionCode"] > 0):
        raise SystemExit("手机版本清单无效。")
    run(ROOT / "node_modules/.bin/tsc.cmd", "-p", MOBILE / "tsconfig.json")
    run(ROOT / "node_modules/.bin/vite.cmd", "build", "--config", "mobile/vite.config.ts")
    OUT.mkdir(parents=True, exist_ok=True)
    SIGNING.mkdir(exist_ok=True)
    store = SIGNING / "floral-release.p12"
    password_file = SIGNING / "password.txt"
    fingerprint = MOBILE / "signing-certificate.sha256"
    if not store.exists():
        if fingerprint.exists() or password_file.exists():
            raise SystemExit("请先还原同一份发布签名和密码，再构建更新。")
        ENV["FLORAL_STORE_PASS"] = secrets.token_urlsafe(32)
        run(jdk("keytool"), "-genkeypair", "-storetype", "PKCS12", "-keystore", store, "-storepass:env", "FLORAL_STORE_PASS",
            "-alias", "floral", "-keyalg", "RSA", "-keysize", "3072", "-validity", "10000", "-dname", "CN=Floral Notepaper Android")
        password_file.write_text(ENV["FLORAL_STORE_PASS"], encoding="ascii")
    ENV["FLORAL_STORE_PASS"] = password_file.read_text(encoding="ascii").strip()
    with tempfile.TemporaryDirectory(dir=OUT) as temp:
        tmp = Path(temp)
        cert = tmp / "cert.der"
        run(jdk("keytool"), "-exportcert", "-keystore", store, "-alias", "floral", "-storepass:env", "FLORAL_STORE_PASS", "-file", cert)
        digest = hashlib.sha256(cert.read_bytes()).hexdigest()
        if fingerprint.exists() and fingerprint.read_text().strip() != digest:
            raise SystemExit("签名身份与先前发布的版本不符。")
        icon_dir = tmp / "res/mipmap-xhdpi"
        icon_dir.mkdir(parents=True)
        shutil.copy(ROOT / "src-tauri/icons/128x128.png", icon_dir / "launcher.png")
        run(build_tools / "aapt2.exe", "compile", "--dir", tmp / "res", "-o", tmp / "resources.zip")
        raw = tmp / "base.apk"
        run(build_tools / "aapt2.exe", "link", "-I", android, "--manifest", MOBILE / "android/AndroidManifest.xml",
            "--min-sdk-version", version["minSdk"], "--target-sdk-version", 35, "--version-code", version["versionCode"],
            "--version-name", version["versionName"], "-A", MOBILE / ".build/web", "-o", raw, tmp / "resources.zip")
        classes = tmp / "classes"
        classes.mkdir()
        run(jdk("javac"), "-encoding", "UTF-8", "-source", "8", "-target", "8", "-bootclasspath", str(android)+os.pathsep+str(build_tools/"core-lambda-stubs.jar"),
            "-d", classes, *sorted((MOBILE / "android").glob("*.java")))
        run(jdk("jar"), "cf", tmp / "classes.jar", "-C", classes, ".")
        run(jdk("java"), "-cp", build_tools / "lib/d8.jar", "com.android.tools.r8.D8", "--min-api", version["minSdk"],
            "--lib", android, "--output", tmp, tmp / "classes.jar")
        with zipfile.ZipFile(raw, "a") as apk:
            apk.write(tmp / "classes.dex", "classes.dex", compress_type=zipfile.ZIP_DEFLATED)
        aligned = tmp / "aligned.apk"
        run(build_tools / "zipalign.exe", "-f", "4", raw, aligned)
        release = tmp / "release"
        release.mkdir()
        apk = release / "floral.apk"
        signer = build_tools / "lib/apksigner.jar"
        run(jdk("java"), "-jar", signer, "sign", "--ks", store, "--ks-key-alias", "floral", "--ks-pass", "env:FLORAL_STORE_PASS",
            "--v4-signing-enabled", "false", "--out", apk, aligned)
        run(jdk("java"), "-jar", signer, "verify", "--verbose", apk)
        manifest = dict(version, size=apk.stat().st_size, sha256=hashlib.sha256(apk.read_bytes()).hexdigest())
        (release / "version.json").write_text(json.dumps(manifest, indent=2),encoding="utf8")
        csc = Path(os.environ["WINDIR"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
        run(csc, "/nologo", "/optimize+", "/codepage:65001", "/r:System.Web.Extensions.dll", "/out:"+str(release / "扫码安装花笺.exe"), MOBILE / "share/Share.cs")
        shutil.copy(MOBILE / "share/install.html", release)
        shutil.copy(ROOT / "node_modules/qrcode-generator/qrcode.js", release / "qr.js")
        shutil.copy(MOBILE / "使用说明.txt",release)
        destination = OUT / ("花笺-Android-" + version["versionName"])
        destination.mkdir(exist_ok=True)
        for f in release.iterdir():
            shutil.copy(f, destination / f.name)
        shutil.make_archive(str(destination), "zip", release)
        fingerprint.write_text(digest+"\n",encoding="ascii")
        print("Output:", destination)


if __name__ == "__main__":
    build()

