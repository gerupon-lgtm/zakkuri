// L-10 入力した長さに合わせて頂点を調整する（F-019。求積に使う長さ「入力した長さ」）。DOMに触らない純粋な計算
// 考え方: 入力した長さ（頂点どうしの距離）はほぼ厳密に満たし、それ以外は画像から求めた位置にできるだけ近く保つ。
//   最小化する量 = Σ W·(距離 − 入力値)² + Σ |頂点 − 画像からの位置|²   （W を十分大きくして、入力値をほぼ厳密に守る）
// ガウス・ニュートン法で解く。辺の長さだけでは形が決まらない分（角度など）は、画像の形が補う。
export const W_LENGTH = 1e8;      // 入力した長さの重み
export const TOL_M = 0.0005;      // 満たせたとみなす差（0.5mm）
export const TOL_DEG = 0.05;      // 角度を満たせたとみなす差（0.05°）
export const ANGLE_STEP = 15;     // 角度の補正の単位（°）【想定】

/** 頂点 k の内角（ラジアン、0〜2π）。sgn は多角形の向き（signedArea の符号） */
export function interiorAngle(prev, cur, next, sgn) {
  const u = { x: prev.x - cur.x, y: prev.y - cur.y }, v = { x: next.x - cur.x, y: next.y - cur.y };
  const cr = u.x * v.y - u.y * v.x, dt = u.x * v.x + u.y * v.y;
  let a = sgn > 0 ? Math.atan2(-cr, dt) : Math.atan2(cr, dt);
  if (a < 0) a += 2 * Math.PI;
  return a;
}
/** すべての頂点の内角（度） */
export function interiorAngles(pts) {
  const n = pts.length, sgn = Math.sign(pts.reduce((s, p, i) => { const q = pts[(i + 1) % n]; return s + p.x * q.y - q.x * p.y; }, 0)) || 1;
  return pts.map((p, k) => interiorAngle(pts[(k - 1 + n) % n], p, pts[(k + 1) % n], sgn) * 180 / Math.PI);
}
/** いちばん近い ANGLE_STEP の倍数（度） */
export const snapAngle = (deg, step = ANGLE_STEP) => Math.round(deg / step) * step;

function solve(A, b) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

/**
 * @param {{x,y}[]} p0 画像から求めた実座標（m）
 * @param {{i:number, j:number, L:number}[]} cons 頂点番号の組と、入力した長さ（m）
 * @param {{k:number, deg:number}[]} angles 頂点番号と、指定した内角（度）。角度も、長さと同じく強い重みでほぼ厳密に満たす
 * @param {{a:number, b:number, c:number, d:number}[]} lines 一直線にそろえる辺の組（辺 a-b の延長の上に、頂点 c・d を乗せる）
 * @returns {{pts:{x,y}[], maxMove:number, maxResidual:number, maxAngleResidual:number, code?:string}}
 */
export function adjustToLengths(p0, cons, angles = [], lines = []) {
  const n = p0.length;
  if (!cons.length && !angles.length && !lines.length) return { pts: p0.map((p) => ({ ...p })), maxMove: 0, maxResidual: 0, maxAngleResidual: 0 };
  const sgn = Math.sign(p0.reduce((s, p, i) => { const q = p0[(i + 1) % n]; return s + p.x * q.y - q.x * p.y; }, 0)) || 1;
  const Lm = p0.reduce((s, p, i) => s + Math.hypot(p0[(i + 1) % n].x - p.x, p0[(i + 1) % n].y - p.y), 0) / n || 1;
  const W_ANGLE = W_LENGTH * Lm * Lm; // 角度（ラジアン）の差を、長さと同じくらいの強さで効かせる
  const wrap = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
  const angRes = (x, k, deg) => { const P = (m) => ({ x: x[2 * m], y: x[2 * m + 1] }); return wrap(interiorAngle(P((k - 1 + n) % n), P(k), P((k + 1) % n), sgn) - deg * Math.PI / 180); };
  const x = p0.flatMap((p) => [p.x, p.y]);
  for (let it = 0; it < 60; it++) {
    const N = Array.from({ length: 2 * n }, () => new Array(2 * n).fill(0)), g = new Array(2 * n).fill(0);
    for (let k = 0; k < n; k++) { N[2 * k][2 * k] += 1; N[2 * k + 1][2 * k + 1] += 1; g[2 * k] += x[2 * k] - p0[k].x; g[2 * k + 1] += x[2 * k + 1] - p0[k].y; }
    for (const { i, j, L } of cons) {
      const dx = x[2 * i] - x[2 * j], dy = x[2 * i + 1] - x[2 * j + 1], d = Math.hypot(dx, dy) || 1e-12;
      const J = [dx / d, dy / d, -dx / d, -dy / d], idx = [2 * i, 2 * i + 1, 2 * j, 2 * j + 1], r = d - L;
      for (let a = 0; a < 4; a++) { g[idx[a]] += W_LENGTH * J[a] * r; for (let b = 0; b < 4; b++) N[idx[a]][idx[b]] += W_LENGTH * J[a] * J[b]; }
    }
    for (const { k, deg } of angles) { // 角度の項（ヤコビアンは数値微分）
      const ids = [(k - 1 + n) % n, k, (k + 1) % n].flatMap((m) => [2 * m, 2 * m + 1]), r = angRes(x, k, deg), h = 1e-7 * Lm;
      const J = ids.map((q) => { const s = x[q]; x[q] = s + h; const rp = angRes(x, k, deg); x[q] = s - h; const rm = angRes(x, k, deg); x[q] = s; return wrap(rp - rm) / (2 * h); });
      for (let a = 0; a < 6; a++) { g[ids[a]] += W_ANGLE * J[a] * r; for (let b = 0; b < 6; b++) N[ids[a]][ids[b]] += W_ANGLE * J[a] * J[b]; }
    }
    for (const { a, b, c, d } of lines) for (const q of [c, d]) { // 頂点 q と、直線 a-b との距離（符号つき）
      const ids = [a, b, q].flatMap((m) => [2 * m, 2 * m + 1]);
      const res = () => { const ax = x[2 * a], ay = x[2 * a + 1], bx = x[2 * b], by = x[2 * b + 1], L = Math.hypot(bx - ax, by - ay) || 1e-12; return ((bx - ax) * (x[2 * q + 1] - ay) - (by - ay) * (x[2 * q] - ax)) / L; };
      const r = res(), h = 1e-7 * Lm;
      const J = ids.map((k) => { const s = x[k]; x[k] = s + h; const rp = res(); x[k] = s - h; const rm = res(); x[k] = s; return (rp - rm) / (2 * h); });
      for (let i = 0; i < 6; i++) { g[ids[i]] += W_LENGTH * J[i] * r; for (let j = 0; j < 6; j++) N[ids[i]][ids[j]] += W_LENGTH * J[i] * J[j]; }
    }
    const dlt = solve(N, g.map((v) => -v)); if (!dlt) break;
    let mx = 0; for (let k = 0; k < 2 * n; k++) { x[k] += dlt[k]; mx = Math.max(mx, Math.abs(dlt[k])); }
    if (mx < 1e-10) break;
  }
  const pts = [...Array(n).keys()].map((k) => ({ x: x[2 * k], y: x[2 * k + 1] }));
  const maxMove = Math.max(...pts.map((p, k) => Math.hypot(p.x - p0[k].x, p.y - p0[k].y)));
  const maxResidual = Math.max(0, ...cons.map(({ i, j, L }) => Math.abs(Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y) - L)));
  const lineDist = (a, b, q) => { const L = Math.hypot(pts[b].x - pts[a].x, pts[b].y - pts[a].y) || 1e-12; return Math.abs((pts[b].x - pts[a].x) * (pts[q].y - pts[a].y) - (pts[b].y - pts[a].y) * (pts[q].x - pts[a].x)) / L; };
  const maxLineResidual = Math.max(0, ...lines.flatMap(({ a, b, c, d }) => [lineDist(a, b, c), lineDist(a, b, d)]));
  const maxAngleResidual = Math.max(0, ...angles.map(({ k, deg }) => Math.abs(angRes(x, k, deg)) * 180 / Math.PI));
  return { pts, maxMove, maxResidual, maxAngleResidual, maxLineResidual, ...(maxResidual > TOL_M || maxAngleResidual > TOL_DEG || maxLineResidual > TOL_M ? { code: "ADJUST_INCONSISTENT" } : {}) };
}

/**
 * 一直線にそろえる候補（F-021）: 向きが同じで（外周を回る向き）、ほぼ平行（3°以内）、ずれが小さい（2辺の端から端までの長さの3%以内、かつ30cm以内）辺の組。
 * 隣り合う辺どうしは対象外（それは角度の指定で扱う）。pts は実座標（m）【想定: 3°・3%・30cm】
 */
export function collinearCandidates(pts) {
  const n = pts.length, out = [];
  const dir = (i) => { const a = pts[i], b = pts[(i + 1) % n]; const L = Math.hypot(b.x - a.x, b.y - a.y); return L ? { x: (b.x - a.x) / L, y: (b.y - a.y) / L, L } : null; };
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    if (i === 0 && j === n - 1) continue;
    const u = dir(i), v = dir(j); if (!u || !v) continue;
    if (u.x * v.x + u.y * v.y < Math.cos(3 * Math.PI / 180)) continue; // 同じ向きで3°以内
    const a = pts[i], off = (p) => Math.abs(u.x * (p.y - a.y) - u.y * (p.x - a.x));
    const span = Math.max(...[pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]].flatMap((p) => [pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]].map((q) => Math.hypot(p.x - q.x, p.y - q.y))));
    const o = Math.max(off(pts[j]), off(pts[(j + 1) % n]));
    if (o <= Math.min(0.3, span * 0.03)) out.push({ a: i, b: (i + 1) % n, c: j, d: (j + 1) % n });
  }
  return out;
}
