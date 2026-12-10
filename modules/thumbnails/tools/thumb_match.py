"""thumb_match.py <base.png> <cands.mp4> <x> <y> <w> <h>: which frame of a short full rate clip of the RAW recording is the
same moment as the edit's frame? The matte belongs to the edit's frame, so the sharper raw frame may only be used when it
is the same picture: a frame or two off and their hand or mouth has moved out from under the matte. So the comparison is
made on their FACE (the box, in 1080 pixels, grown by a third), brightness and contrast evened out because the edit is
graded and the raw is not. The true frame scores about 0.06, its neighbours 0.08 to 0.12, another moment 0.25 and up.
Prints {"best": frame index, "err", "edge": the best is the first or last frame, "n": frames}."""
import json, sys
import cv2
import numpy as np
x, y, w, h = [float(v) / 2 for v in sys.argv[3:7]]
x0, y0, x1, y1 = int(max(0, x - w * 0.17)), int(max(0, y - h * 0.17)), int(min(960, x + w * 1.17)), int(min(540, y + h * 1.17))
def face(g):
    g = cv2.resize(g, (960, 540), interpolation=cv2.INTER_AREA).astype(np.float32)[y0:y1, x0:x1]
    return (g - g.mean()) / (g.std() + 1e-6)
base = face(cv2.imread(sys.argv[1], cv2.IMREAD_GRAYSCALE))
cap = cv2.VideoCapture(sys.argv[2]); errs = []
while True:
    ok, f = cap.read()
    if not ok: break
    errs.append(float(np.abs(face(cv2.cvtColor(f, cv2.COLOR_BGR2GRAY)) - base).mean()))
b = int(np.argmin(errs))
print(json.dumps({'best': b, 'err': round(errs[b], 3), 'edge': b in (0, len(errs) - 1), 'n': len(errs)}))
