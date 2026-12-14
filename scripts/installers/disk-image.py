"""Create a drag-to-Applications disk image on macOS."""
from pathlib import Path
import sys
import dmgbuild

root = Path(sys.argv[1]).resolve()
dmgbuild.build_dmg(
    str(root / "Clockstitch.dmg"),
    "Clockstitch",
    settings={
        "files": [str(root / "Clockstitch-darwin-universal" / "Clockstitch.app")],
        "symlinks": {"Applications": "/Applications"},
        "icon_locations": {"Clockstitch.app": (159, 194), "Applications": (481, 194)},
        "window_rect": ((180, 180), (640, 370)),
        "icon_size": 100,
        "text_size": 14,
        "icon": str(Path("build/mark.icns").resolve()),
        "background": str(root / "finder.png"),
        "format": "ULFO",
    },
)
