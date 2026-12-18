"""Draws the application icon source from the Comforge mark (the website's logo paths)."""
import sys
from PIL import Image, ImageDraw

S = 1024
img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(img)
d.rounded_rectangle((64, 64, S - 64, S - 64), radius=200, fill=(15, 23, 42, 255))
k = (S - 2 * 190) / 32
p = lambda x, y: (190 + x * k, 190 + y * k)
hexagon = [p(16, 4), p(26, 9.8), p(26, 22.2), p(16, 28), p(6, 22.2), p(6, 9.8)]
d.line(hexagon + [hexagon[0], hexagon[1]], fill=(226, 232, 240, 255), width=int(2.6 * k), joint="curve")
d.line([p(12, 13), p(16, 16), p(12, 19)], fill=(165, 216, 232, 255), width=int(2 * k), joint="curve")
d.line([p(17.5, 19.5), p(20.5, 19.5)], fill=(165, 216, 232, 255), width=int(2 * k))
img.save(sys.argv[1])
