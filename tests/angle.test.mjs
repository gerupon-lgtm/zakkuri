// F-020 角度の指定と、F-007 三斜のモード（ZC-0.6.0）
import test from "node:test";
import assert from "node:assert/strict";
import { adjustToLengths, interiorAngles, snapAngle } from "../src/core/adjust.js";
import { compute } from "../src/core/compute.js";
import { area } from "../src/shared/geometry.js";

const P = (x, y) => ({ x, y });

test("角度: 手でなぞってずれた長方形も、4つの角を90°に指定すると直角になる（1か所だけでもその角は90°）", () => {
  const p0 = [P(0, 0), P(20.2, 0.3), P(20.0, 29.9), P(-0.1, 30.2)];
  const r = adjustToLengths(p0, [], [0, 1, 2, 3].map((k) => ({ k, deg: 90 })));
  assert.equal(r.code, undefined); interiorAngles(r.pts).forEach((a) => assert.ok(Math.abs(a - 90) < 0.01, `${a}`));
  assert.ok(r.maxMove < 0.3);
  const r1 = adjustToLengths(p0, [], [{ k: 1, deg: 90 }]); assert.ok(Math.abs(interiorAngles(r1.pts)[1] - 90) < 0.01);
  const flipped = adjustToLengths(p0.map((p) => P(p.x, -p.y)), [], [{ k: 0, deg: 90 }]); // 向きが逆（画像の y は下向き）でも同じ
  assert.ok(Math.abs(interiorAngles(flipped.pts)[0] - 90) < 0.01);
  assert.equal(snapAngle(88.7), 90); assert.equal(snapAngle(133), 135); assert.equal(snapAngle(97.6), 105);
});

const base = (jit) => {
  const s = 0.02, pts = [[0, 0], [5, 0], [5, 2], [8, 2], [8, 7], [5, 7], [5, 8], [0, 8]];
  return { image: { width: 1000, height: 1000 }, rectify: { enabled: false }, closed: true, chimoku: "宅地", anisotropic: false, triangles: null,
    vertices: pts.map(([x, y], i) => ({ id: `v${i}`, x: 50 + x / s + jit[i][0], y: 50 + y / s + jit[i][1] })),
    refs: { lengths: [{ id: "r0", v1: "v0", v2: "v1", lengthM: 5 }, { id: "r1", v1: "v6", v2: "v7", lengthM: 5 }], area: { valueM2: null } }, drawing: {} };
};
const jit = [[0.4, -0.3], [0, 0.2], [-0.3, 0], [0.2, 0.3], [0, -0.4], [0.3, 0], [-0.2, 0.2], [0, 0]];

test("compute: 角度を指定すると、画像の長さのモードでも直角になり、図面・面積に反映される。合計が合わない指定は警告", () => {
  const w = base(jit);
  const c0 = compute(w); assert.ok(c0.anglesImg.some((a) => Math.abs(a - 90) > 0.3));
  w.vertices.forEach((v, i) => { if (Math.abs(c0.anglesImg[i] - 90) <= 5) v.angleDeg = 90; });
  const c1 = compute(w);
  assert.equal(c1.adjust.angles, 6); assert.equal(c1.adjust.code, undefined); // L字の内側の角（270°）2つは対象外
  interiorAngles(c1.real).forEach((a, i) => { if (w.vertices[i].angleDeg === 90) assert.ok(Math.abs(a - 90) < 0.01); });
  w.vertices.forEach((v, i) => { v.angleDeg = snapAngle(c0.anglesImg[i]); }); // 全部15°単位: 90×6＋270×2＝1080 で合う
  const c2 = compute(w); assert.ok(!c2.warnings.includes("ANGLE_SUM_MISMATCH")); assert.equal(c2.adjust.code, undefined);
  w.vertices[2].angleDeg = 255; // 合計が合わない
  assert.ok(compute(w).warnings.includes("ANGLE_SUM_MISMATCH"));
});

test("compute: 三斜のモード。L字（直角）で「誤差が少ない」は直角の辺を底辺にして、座標の面積とほぼ同じ", () => {
  const w = base(jit.map(() => [0, 0]));
  w.refs.lengths = w.refs.lengths.slice(0, 1);
  const s = compute(w); assert.equal(s.sansha.rows.length, 4); // 長方形ごとに2つ
  w.sanshaMode = "accurate"; const a = compute(w);
  assert.ok(Math.abs(a.sansha.diff) <= Math.abs(s.sansha.diff) + 1e-9);
  assert.ok(Math.abs(a.sansha.T / 20000 - 55) < 0.005, `${a.sansha.T}`);
});

import { collinearCandidates } from "../src/core/adjust.js";
test("一直線にそろえる（F-021）: なぞってずれたL字（長方形2つ）も、角を90°にして離れた辺をそろえると、三斜が長方形ごとの2分割（4つ）になる", () => {
  const s = 0.02, pts = [[0, 0], [5, 0], [5, 2], [8, 2], [8, 7], [5, 7], [5, 8], [0, 8]];
  const jit = [[2, -1], [1, 2], [-2, 1], [2, 2], [0, -2], [3, 0], [-2, 2], [1, 1]]; // 1px＝2cm のなぞりのずれ
  const w = { image: { width: 1000, height: 1000 }, rectify: { enabled: false }, closed: true, chimoku: "宅地", anisotropic: false, triangles: null,
    vertices: pts.map(([x, y], i) => ({ id: `v${i}`, x: 50 + x / s + jit[i][0], y: 50 + y / s + jit[i][1] })),
    refs: { lengths: [{ id: "r0", v1: "v0", v2: "v1", lengthM: 5 }], area: { valueM2: null } }, drawing: {} };
  const c0 = compute(w); assert.equal(c0.tris.length, 6); // なぞったままだと細かく分かれる
  w.vertices.forEach((v, i) => { v.angleDeg = snapAngle(c0.anglesImg[i]); });
  const c1 = compute(w); assert.equal(c1.tris.length, 6); // 角だけでは、離れた辺（辺2–3と辺6–7）が一直線にならない
  const cand = collinearCandidates(c1.real);
  assert.deepEqual(cand.map((x) => [x.a, x.b, x.c, x.d]), [[1, 2, 5, 6]]);
  w.collinear = cand.map((x) => [x.a, x.b, x.c, x.d].map((k) => `v${k}`));
  const c2 = compute(w);
  assert.equal(c2.adjust.code, undefined); assert.equal(c2.adjust.lines, 1);
  assert.equal(c2.tris.length, 4);
  // 細い長方形の向かい合う辺（向きが逆）は候補にしない
  assert.equal(collinearCandidates([[0, 0], [10, 0], [10, 0.2], [0, 0.2]].map(([x, y]) => ({ x, y }))).length, 0);
});

test("自動でそろえる（alignLines）: 角を指定して alignLines を入れると、保存した組がなくても一直線の辺をそろえ、4つに分かれる。頂点を動かしても追従", () => {
  const s = 0.02, pts = [[0, 0], [5, 0], [5, 2], [8, 2], [8, 7], [5, 7], [5, 8], [0, 8]];
  const jit = [[2, -1], [1, 2], [-2, 1], [2, 2], [0, -2], [3, 0], [-2, 2], [1, 1]];
  const w = { image: { width: 1000, height: 1000 }, rectify: { enabled: false }, closed: true, chimoku: "宅地", anisotropic: false, triangles: null,
    vertices: pts.map(([x, y], i) => ({ id: `v${i}`, x: 50 + x / s + jit[i][0], y: 50 + y / s + jit[i][1] })),
    refs: { lengths: [{ id: "r0", v1: "v0", v2: "v1", lengthM: 5 }], area: { valueM2: null } }, drawing: {} };
  const c0 = compute(w); w.vertices.forEach((v, i) => { v.angleDeg = snapAngle(c0.anglesImg[i]); }); w.alignLines = true;
  const c1 = compute(w); assert.equal(c1.lines.length, 1); assert.equal(c1.tris.length, 4);
  w.sanshaMode = "accurate"; assert.equal(compute(w).tris.length, 4);
  w.vertices[5].x += 3; const c2 = compute(w); assert.equal(c2.tris.length, 4); // 3px（6cm）動かしてもそろう
});

test("座標法の求積（F-022）: 三斜と同じ形で、地積は座標の倍面積から。既定は三斜", async () => {
  const { coordAreaTable } = await import("../src/shared/coordarea.js");
  const s = 0.02, pts = [[0, 0], [5, 0], [5, 2], [8, 2], [8, 7], [5, 7], [5, 8], [0, 8]];
  const w = { image: { width: 1000, height: 1000 }, rectify: { enabled: false }, closed: true, chimoku: "宅地", anisotropic: false, triangles: null,
    vertices: pts.map(([x, y], i) => ({ id: `v${i}`, x: 50 + x / s, y: 50 + y / s })),
    refs: { lengths: [{ id: "r0", v1: "v0", v2: "v1", lengthM: 5 }], area: { valueM2: null } }, drawing: {} };
  const a = compute(w); assert.equal(a.areaMethod, "sansha");
  w.drawing.areaMethod = "coord"; const c = compute(w);
  assert.equal(c.areaMethod, "coord"); assert.equal(c.coordTable.double, 110000000); assert.equal(c.chiseki.text, "55.00");
  assert.equal(c.coordTable.rows.reduce((s2, r) => s2 + r.prod, 0), c.coordTable.double);
  assert.equal(coordAreaTable([{ X: 0, Y: 0 }, { X: 0, Y: 2 }, { X: 3, Y: 2 }]).double, 6000000);
});
