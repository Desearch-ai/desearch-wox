"""Package the Wox template build with stable ZIP entry order and timestamps."""

import sys
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

dist = Path(sys.argv[1])
output = Path(sys.argv[2])

with ZipFile(output, "w") as archive:
    for path in sorted(dist.rglob("*")):
        if path.is_file():
            entry = ZipInfo(path.relative_to(dist).as_posix())
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes(), ZIP_DEFLATED, compresslevel=9)
