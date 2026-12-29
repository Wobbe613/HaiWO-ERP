"""Create a standalone Windows kit without replacing the user's server files."""
import sys
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root = Path(__file__).resolve().parent.parent
with ZipFile(sys.argv[1], "w", ZIP_DEFLATED) as archive:
    archive.write(root / "Export-HaiWO.cmd", "Export-HaiWO.cmd")
    for name in ["migration/export.mjs", "migration/move.mjs", "server/src/config.js",
                 "server/src/shop-registry.js", "server/src/codespace.js"]:
        code = (root / name).read_text(encoding="utf8")
        code = code.replace("../server/src/", "./").replace(".js'", ".mjs'")
        archive.writestr("migration/" + Path(name).stem + ".mjs", code)
