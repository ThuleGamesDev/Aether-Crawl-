// UV forms traced over the existing sprites. Color and transparency are not used as height.
function dome(x, y, cx, cy, rx, ry) {
  return Math.sqrt(Math.max(0, 1 - ((x - cx) / rx) ** 2 - ((y - cy) / ry) ** 2));
}

function ridge(x, y, ax, ay, bx, by, width) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  const distance = Math.hypot(x - ax - t * dx, y - ay - t * dy) / width;
  return Math.max(0, 1 - distance ** 2) ** 2;
}

export function charonHeight(x, y) {
  const body = .28 * dome(x, y, .49, .43, .40, .43);
  const cloak = .12 * dome(x, y, .51, .65, .42, .34);
  const hood = .22 * dome(x, y, .50, .115, .142, .12);
  const face = .24 * dome(x, y, .501, .102, .058, .069);
  const nose = .09 * dome(x, y, .505, .095, .013, .022);
  const sleeves = .14 * Math.max(dome(x, y, .257, .373, .080, .15), dome(x, y, .696, .408, .088, .16));
  const folds = .075 * Math.max(
    ridge(x, y, .232, .31, .495, .218, .022),
    ridge(x, y, .515, .23, .716, .306, .031),
    ridge(x, y, .566, .405, .641, .86, .034),
    ridge(x, y, .453, .455, .387, .916, .034),
    ridge(x, y, .421, .46, .276, .819, .034),
  );
  const lantern = .29 * dome(x, y, .326, .559, .059, .082);
  const lanternFrame = .10 * Math.max(
    ridge(x, y, .286, .518, .369, .518, .011),
    ridge(x, y, .287, .587, .366, .587, .011),
    ridge(x, y, .301, .528, .342, .579, .01),
    ridge(x, y, .347, .528, .308, .58, .01),
  );
  return body + cloak + hood + face + nose + sleeves + folds + lantern + lanternFrame;
}

export function raiderHeight(x, y) {
  const crest = .18 * dome(x, y, .572, .205, .116, .064);
  const helmet = .57 * dome(x, y, .570, .303, .064, .101);
  const noseGuard = .12 * ridge(x, y, .569, .258, .566, .362, .017);
  const armor = .51 * dome(x, y, .564, .471, .124, .148);
  const pauldrons = .32 * Math.max(dome(x, y, .471, .411, .072, .052), dome(x, y, .674, .420, .064, .055));
  const buckle = .21 * dome(x, y, .568, .556, .044, .044);
  const skirt = .34 * dome(x, y, .565, .636, .153, .098);
  const limbs = .36 * Math.max(
    dome(x, y, .417, .522, .052, .123), dome(x, y, .735, .537, .051, .133),
    ridge(x, y, .496, .712, .366, .936, .054),
    ridge(x, y, .643, .704, .752, .930, .052),
  );
  const greaves = .16 * Math.max(
    ridge(x, y, .430, .799, .372, .932, .030),
    ridge(x, y, .706, .797, .747, .936, .027),
  );
  const sword = .30 * ridge(x, y, .187, .802, .370, .638, .025);
  const cape = .12 * dome(x, y, .65, .576, .17, .237);
  return armor + buckle + Math.max(crest + helmet + noseGuard, pauldrons, skirt, limbs + greaves, sword, cape);
}

function bevel(distance, width) {
  const t = Math.max(0, Math.min(1, distance / width));
  return t * t * (3 - 2 * t);
}

function panel(x, y, left, top, right, bottom, width) {
  return bevel(Math.min(x - left, right - x, y - top, bottom - y), width);
}

export function sealedGateHeight(x, y) {
  const frame = panel(x, y, .06, .026, .94, .982, .026);
  const opening = panel(x, y, .098, .066, .901, .92, .020);
  const rails = Math.max(
    panel(x, y, .075, .101, .925, .196, .025),
    panel(x, y, .078, .270, .923, .344, .018),
    panel(x, y, .078, .601, .923, .711, .022),
    panel(x, y, .077, .796, .924, .902, .026),
  );
  const bars = Math.max(...[.202, .353, .503, .653, .802].map(center =>
    panel(x, y, center - .026, .176, center + .026, .829, .022)));
  const seal = panel(x, y, .402, .380, .597, .628, .035);
  return .16 + .34 * (frame - opening) + .21 * opening + .30 * rails + .15 * bars + .21 * seal;
}
