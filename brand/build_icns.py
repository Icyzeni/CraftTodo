import sys, os
from PIL import Image
out = sys.argv[1]
img = Image.open(os.path.join(out, 'crafttodo-mark-512.png'))
img.save(os.path.join(out, 'icon.icns'), format='ICNS', sizes=[(16,16),(32,32),(128,128),(256,256),(512,512)])
