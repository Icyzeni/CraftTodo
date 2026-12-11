import sys, os
from PIL import Image

out = sys.argv[1]

# ICO: Pillow writes all requested sizes from a single source image.
# append_images is NOT supported for ICO -- passing it silently yields one frame.
src = Image.open(os.path.join(out, "crafttodo-mark-256.png")).convert("RGBA")
sizes = [(16, 16), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)]
src.save(
    os.path.join(out, "icon.ico"),
    format="ICO",
    sizes=sizes,
)

# Verify
im = Image.open(os.path.join(out, "icon.ico"))
print("icon.ico sizes:", sorted(im.info.get("sizes", set())))
