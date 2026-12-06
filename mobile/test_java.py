"""Compile and run pure-Java unit tests for the Android LAN protocol."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
MOBILE = ROOT / "mobile"


def jdk(exe: str) -> str:
    java_home = Path(os.environ.get("JAVA_HOME", ""))
    for suffix in (".exe", ""):
        candidate = java_home / "bin" / (exe + suffix)
        if java_home and candidate.exists():
            return str(candidate)
    return shutil.which(exe) or exe


def main() -> None:
    sources = [
        str(MOBILE / "android" / "LanProtocol.java"),
        str(MOBILE / "android-tests" / "LanProtocolTest.java"),
    ]
    with tempfile.TemporaryDirectory() as temp:
        subprocess.run(
            [jdk("javac"), "-encoding", "UTF-8", "-d", temp, *sources],
            cwd=ROOT,
            check=True,
        )
        subprocess.run(
            [jdk("java"), "-cp", temp, "com.floralnotepaper.mobile.LanProtocolTest"],
            cwd=ROOT,
            check=True,
        )


if __name__ == "__main__":
    main()
