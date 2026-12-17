#!/usr/bin/env python3
"""Builds an installable .ipk and a plain .tar.gz into dist/.

The plugin is only shell, awk, JavaScript and JSON, so no OpenWrt SDK or
cross-compiler is needed. Run from anywhere:  python tools/build_package.py
"""

import gzip
import io
import re
import sys
import tarfile
import time
from pathlib import Path, PurePosixPath

PROJECT = Path(__file__).resolve().parent.parent
PACKAGE = PROJECT / "luci-app-modem-dashboard"
DIST = PROJECT / "dist"

NAME = "luci-app-modem-dashboard"
EXECUTABLES = {"usr/libexec/rpcd/luci.modem_dashboard"}
CONFFILES = ["/etc/config/modem_dashboard"]

POSTINST = """#!/bin/sh
[ -n "${IPKG_INSTROOT}" ] || {
\trm -f /tmp/luci-indexcache*
\trm -rf /tmp/luci-modulecache/
\tkillall -HUP rpcd 2>/dev/null
}
exit 0
"""

NOW = int(time.time())


def read_version():
    makefile = (PACKAGE / "Makefile").read_text(encoding="utf-8")
    version = re.search(r"^PKG_VERSION:=(\S+)", makefile, re.M).group(1)
    release = re.search(r"^PKG_RELEASE:=(\S+)", makefile, re.M).group(1)
    return f"{version}-{release}"


def collect_files():
    """Maps each path on the router (no leading slash) to its file contents."""
    files = {}
    for source_root, target_prefix in ((PACKAGE / "root", ""), (PACKAGE / "htdocs", "www/")):
        for path in sorted(source_root.rglob("*")):
            if not path.is_file():
                continue
            target = target_prefix + path.relative_to(source_root).as_posix()
            data = path.read_bytes()
            # Shell and awk scripts break on the router with CRLF, and keeping
            # every file LF keeps the package consistent.
            if b"\r" in data:
                sys.exit(f"{path} has Windows line endings, which break scripts on the router")
            files[target] = data
    return files


def add_entry(archive, name, data=None, mode=0o644):
    info = tarfile.TarInfo(name)
    info.uid = info.gid = 0
    info.uname = info.gname = "root"
    info.mtime = NOW
    if data is None:
        info.type = tarfile.DIRTYPE
        info.mode = 0o755
        archive.addfile(info)
    else:
        info.mode = mode
        info.size = len(data)
        archive.addfile(info, io.BytesIO(data))


def tar_gz(fill):
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=NOW) as compressed:
        with tarfile.open(fileobj=compressed, mode="w", format=tarfile.USTAR_FORMAT) as archive:
            fill(archive)
    return buffer.getvalue()


def file_mode(target):
    return 0o755 if target in EXECUTABLES else 0o644


def build_ipk(files, version):
    def fill_data(archive):
        directories = {str(parent) for target in files for parent in PurePosixPath(target).parents}
        directories.discard(".")
        add_entry(archive, "./")
        for directory in sorted(directories):
            add_entry(archive, f"./{directory}/")
        for target, data in files.items():
            add_entry(archive, "./" + target, data, file_mode(target))

    control = "\n".join([
        f"Package: {NAME}",
        f"Version: {version}",
        "Depends: luci-base, rpcd, sms-tool",
        "Section: luci",
        "Architecture: all",
        f"Installed-Size: {sum(len(d) for d in files.values())}",
        "Description: Dashboard for Quectel 5G modems (5G SA/NSA, LTE, bands, signal, temperature, messages)",
        "",
    ])

    def fill_control(archive):
        add_entry(archive, "./")
        add_entry(archive, "./control", control.encode())
        add_entry(archive, "./conffiles", ("\n".join(CONFFILES) + "\n").encode())
        add_entry(archive, "./postinst", POSTINST.encode(), 0o755)

    data_archive = tar_gz(fill_data)
    control_archive = tar_gz(fill_control)

    def fill_outer(archive):
        add_entry(archive, "./debian-binary", b"2.0\n")
        add_entry(archive, "./data.tar.gz", data_archive)
        add_entry(archive, "./control.tar.gz", control_archive)

    output = DIST / f"{NAME}_{version}_all.ipk"
    output.write_bytes(tar_gz(fill_outer))
    return output


def build_tarball(files, version):
    # Files only: a directory entry could change the permissions of /usr or /etc
    # when extracted over the root filesystem.
    def fill(archive):
        for target, data in files.items():
            add_entry(archive, target, data, file_mode(target))

    output = DIST / f"{NAME}_{version}.tar.gz"
    output.write_bytes(tar_gz(fill))
    return output


def main():
    DIST.mkdir(exist_ok=True)
    version = read_version()
    files = collect_files()
    for output in (build_ipk(files, version), build_tarball(files, version)):
        print(f"{output.relative_to(PROJECT)}  ({output.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
