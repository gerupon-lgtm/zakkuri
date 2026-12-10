// 入力（作業データ）から、補正・縮尺・分割・三斜求積までを毎回計算し直す（計算結果は保存しない）。DOMに触らない
import { buildRectify, mmPerPx } from "./homography.js";
import { estimateScale, paperScaleDenominator } from "./scale.js";
import { triangulateFewest, triangulateAccurate, trisValid } from "./triangulate.js";
import { sansha } from "./sansha.js";
import { adjustToLengths, interiorAngles, collinearCandidates } from "./adjust.js";
import { truncateArea } from "./chimoku.js";
import { coordAreaTable } from "../shared/coordarea.js";
import { validatePolygon, area, segmentsIntersect } from "../shared/geometry.js";

/** 辺の基準の2点を、今の頂点に合わせて解決する（頂点に付いた基準は頂点と一緒に動く） */
export function resolveRef(work, r) {
  const v = (id) => work.vertices.find((x) => x.id === id);
  const a = r.v1 ? v(r.v1) : r.p1, b = r.v2 ? v(r.v2) : r.p2;
  return a && b ? { p1: { x: a.x, y: a.y }, p2: { x: b.x, y: b.y } } : null;
}

/** 交差している辺の組（外周が閉じているとき） */
export function crossingEdges(pts) {
  const n = pts.length, out = [];
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (j === i + 1 || (i === 0 && j === n - 1)) continue;
    if (segmentsIntersect(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) out.push([i, j]);
  }
  return out;
}

export function compute(work) {
  const out = { errors: [], warnings: [] };
  const img = work.image; if (!img) return out;
  const R = buildRectify(work.rectify, img.width, img.height);
  if (R.code) { out.rectifyError = R.code; out.errors.push(R.code); return out; }
  out.R = R;
  const V = work.vertices.map(R.map);
  out.Vr = V;
  const closed = work.closed && V.length >= 3;
  out.polyCode = closed ? validatePolygon(V) : (work.vertices.length >= 3 ? null : "POLY_TOO_FEW");
  if (closed && out.polyCode === "POLY_SELF_INTERSECT") out.crossing = crossingEdges(V);
  if (closed && !out.polyCode) out.anglesPx = interiorAngles(V); // 補正後の画像での内角（縮尺が出る前の目安）
  const polyOk = closed && !out.polyCode;
  const areaPx = polyOk ? area(V) : null;

  // 縮尺
  const lengths = [];
  for (const r of work.refs.lengths) { const p = resolveRef(work, r); if (p) lengths.push({ id: r.id, p1: R.map(p.p1), p2: R.map(p.p2), lengthM: r.lengthM }); }
  const ar = work.refs.area;
  const areaRef = ar && ar.valueM2 != null && ar.valueM2 !== "" ? { valueM2: Number(ar.valueM2), chisekiChosa: !!ar.chisekiChosa } : null;
  const sc = estimateScale({ lengths, areaPx, area: areaRef, anisotropic: !!work.anisotropic });
  out.scale = sc;
  if (sc.code) return out;
  out.warnings.push(...sc.warnings);
  const mm = mmPerPx(work.rectify.paper, R.width, R.height);
  out.paperDen = mm ? paperScaleDenominator(Math.sqrt(sc.sx * sc.sy), mm) : null;
  const toReal = (p) => ({ x: p.x * sc.sx, y: p.y * sc.sy });
  out.real = V.map(toReal);
  if (work.north) { const a = R.map({ x: work.north.x1, y: work.north.y1 }), b = R.map({ x: work.north.x2, y: work.north.y2 }); out.northReal = { x: (b.x - a.x) * sc.sx, y: (b.y - a.y) * sc.sy }; }
  out.edgeLen = V.map((p, i) => { const q = V[(i + 1) % V.length]; return Math.hypot((q.x - p.x) * sc.sx, (q.y - p.y) * sc.sy); });
  if (!polyOk) return out;

  // 求積に使う長さ（F-019）: "input" なら、頂点どうしに入力した長さに合わせて頂点を調整する
  // 角度の指定（F-020）: 頂点に内角を指定していれば、長さのモードによらず、その角度になるよう頂点を調整する
  const idx = new Map(work.vertices.map((v, i) => [v.id, i]));
  const cons = work.refs.lengths.filter((r) => r.v1 && r.v2 && idx.has(r.v1) && idx.has(r.v2) && r.v1 !== r.v2).map((r) => ({ i: idx.get(r.v1), j: idx.get(r.v2), L: r.lengthM }));
  const angles = work.vertices.map((v, k) => (Number.isFinite(v.angleDeg) ? { k, deg: v.angleDeg } : null)).filter(Boolean);
  // 一直線にそろえる辺の組（F-021）。頂点のidで持つ（頂点を足しても崩れないように）
  const lines = (work.collinear ?? []).map((c) => ({ a: idx.get(c[0]), b: idx.get(c[1]), c: idx.get(c[2]), d: idx.get(c[3]) })).filter((l) => [l.a, l.b, l.c, l.d].every((v) => v != null));
  // 自動でそろえる（alignLines）: 長さ・角度に合わせた形で、一直線に近い辺の組を毎回探す（頂点を動かしても追従する）
  if (work.alignLines) {
    const pre = (work.lengthMode === "input" && cons.length) || angles.length ? adjustToLengths(out.real, work.lengthMode === "input" ? cons : [], angles).pts : out.real;
    for (const c of collinearCandidates(pre)) if (!lines.some((l) => l.a === c.a && l.c === c.c)) lines.push(c);
  }
  out.lines = lines.map((l) => ({ ...l }));
  out.anglesImg = interiorAngles(out.real); // 画像から求めた内角（調整する前）
  out.adjustable = cons.length > 0;
  const useLen = work.lengthMode === "input" && cons.length;
  if (angles.length === out.real.length && Math.abs(angles.reduce((s, a) => s + a.deg, 0) - (out.real.length - 2) * 180) > 1e-6) out.warnings.push("ANGLE_SUM_MISMATCH");
  if (useLen || angles.length || lines.length) {
    const a = adjustToLengths(out.real, useLen ? cons : [], angles, lines);
    out.adjust = { maxMove: a.maxMove, maxResidual: a.maxResidual, maxAngleResidual: a.maxAngleResidual, count: useLen ? cons.length : 0, angles: angles.length, lines: lines.length, code: a.code };
    if (a.code) out.warnings.push(a.code);
    if (validatePolygon(a.pts)) { out.adjust.code = "ADJUST_BROKE_SHAPE"; out.warnings.push("ADJUST_BROKE_SHAPE"); }
    else { out.real = a.pts; out.edgeLen = a.pts.map((p, i) => { const q = a.pts[(i + 1) % a.pts.length]; return Math.hypot(q.x - p.x, q.y - p.y); }); }
  }

  // 分割（保存した分け方が今の頂点で有効なら使う。無効なら自動分割に戻す）
  let tris = work.triangles;
  out.trisReset = false;
  // 三斜のモード（F-007）: simple（既定。三角形の数がいちばん少ない分け方、底辺はいちばん長い辺）・accurate（丸めの誤差が少ない分け方と底辺）
  const accurate = work.sanshaMode === "accurate";
  if (!(tris && trisValid(out.real, tris))) { out.trisReset = !!tris; tris = accurate ? triangulateAccurate(out.real) : triangulateFewest(out.real); }
  out.tris = tris;
  out.sansha = sansha(out.real, tris, { base: accurate ? "accurate" : "longest" });
  // 座標法の求積表（F-022）: 辺の長さ（縮尺・入力した長さ・角度で調整した形）から求めた座標。点1を原点、X＝北（未指定なら画像の上）、Y＝東
  let nv = out.northReal && Math.hypot(out.northReal.x, out.northReal.y) > 0 ? out.northReal : { x: 0, y: -1 };
  { const L = Math.hypot(nv.x, nv.y); nv = { x: nv.x / L, y: nv.y / L }; }
  const ev = { x: -nv.y, y: nv.x }, o = out.real[0];
  out.coordTable = coordAreaTable(out.real.map((p) => { const dx = p.x - o.x, dy = p.y - o.y; return { X: dx * nv.x + dy * nv.y, Y: dx * ev.x + dy * ev.y }; }), out.real.map((_, i) => String(i + 1)));
  out.areaMethod = work.drawing?.areaMethod === "coord" ? "coord" : "sansha"; // 既定は三斜
  if (out.areaMethod === "coord") { // 倍面積（mm²）→ cm²（地積の端数処理は同じ関数。1cm²未満は切り捨て）
    out.chiseki = truncateArea(Math.floor(out.coordTable.double / 100), work.chimoku);
    out.approxM2 = out.coordTable.double / 2e6;
  } else {
    out.chiseki = truncateArea(out.sansha.T, work.chimoku);
    out.approxM2 = out.sansha.T / 20000;
  }
  if (areaRef && sc.method !== "area") {
    const base = out.chiseki.value ?? out.approxM2;
    out.compare = { diff: base - areaRef.valueM2, pct: (base - areaRef.valueM2) / areaRef.valueM2 * 100 };
  }
  // 三斜の合計と座標法の差（利用者には見せない）
  if (Math.abs(out.sansha.diff) > out.sansha.tolerance && typeof console !== "undefined") console.debug("[zakkuri] 三斜と座標法の差が大きい", out.sansha.diff, out.sansha.tolerance);
  return out;
}
