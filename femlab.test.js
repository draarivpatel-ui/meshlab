'use strict';
/* Engine tests for fem-lab.js: quadrature, element quality, stiffness
   checks, Irons patch tests, convergence sweeps, checksummed reports,
   and the strict bookmark codec. */
const test = require('node:test');
const assert = require('node:assert/strict');
const LAB = require('./fem-lab.js');
const M = require('./fem.js');
const F = require('./field.js');
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} differs from ${b}`);

const rectMesh = (n = 6) => F.generateFieldMesh(n, n, 1, 1);
const rightTri = () => ({ nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }], elements: [{ nodes: [0, 1, 2] }] });
const equil = () => ({ nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: Math.sqrt(3) / 2 }], elements: [{ nodes: [0, 1, 2] }] });

/* Sweeps are expensive; share each one across its test family. */
const cache = {};
const sweepStd = () => (cache.std ||= LAB.runSweep('mms-sine', 'standard'));
const sweepQuick = () => (cache.quick ||= LAB.runSweep('mms-sine', 'quick'));
const sweepDeep = () => (cache.deep ||= LAB.runSweep('mms-sine', 'deep'));
const sweepAnn = () => (cache.ann ||= LAB.runSweep('annulus-radial', 'quick'));
const sweepHarm = () => (cache.harm ||= LAB.runSweep('mms-harmonic', 'quick'));
const sweepAff = () => (cache.aff ||= LAB.runSweep('affine-field', 'quick'));

/* ---------------- module surface ---------------- */

test('fem-lab exposes the full verification API', () => {
  for (const k of ['listProblems', 'levelFor', 'triGrad', 'meshSize', 'elementQuality',
    'qualityHistogram', 'histogram', 'jacobianCheck', 'assembleScalar', 'boundarySetOf',
    'symmetryInfNorm', 'denseSymmetryInfNorm', 'reducedRows', 'choleskySPD',
    'pcgSpdWitness', 'stiffnessChecks', 'cstStiffnessChecks', 'l2Error', 'energyError',
    'quadPoint', 'patchTest', 'cstPatchTest', 'solveProblem', 'runSweep', 'rowSummary',
    'buildReport', 'verifyReport', 'reportJson', 'reportCsv', 'reportMarkdown',
    'reportVtk', 'encodeBookmark', 'encodeBookmarkHash', 'decodeBookmark',
    'fmtShort', 'runSelfTests']) assert.equal(typeof LAB[k], 'function', k);
  assert.equal(LAB.version, '1.0.0');
});
test('QUAD is a seven-point degree-5 rule with normalized weights', () => {
  assert.equal(LAB.QUAD.length, 7);
  close(LAB.QUAD.reduce((s, q) => s + q[3], 0), 1, 1e-12);
  for (const q of LAB.QUAD) { close(q[0] + q[1] + q[2], 1, 1e-12); assert.ok(q[3] > 0); }
});
test('LEVELS are ordered by growing resolution', () => {
  for (let i = 1; i < LAB.LEVELS.length; i++) assert.ok(LAB.LEVELS[i].n > LAB.LEVELS[i - 1].n);
});
test('level sets reference defined levels', () => {
  for (const set of Object.values(LAB.LEVEL_SETS)) for (const key of set) assert.doesNotThrow(() => LAB.levelFor(key));
});
test('listProblems reports every problem without leaking internals', () => {
  const list = LAB.listProblems();
  assert.equal(list.length, Object.keys(LAB.PROBLEMS).length);
  for (const p of list) { assert.ok(p.key && p.name && p.pde && p.boundaryRule && p.note); assert.equal(p.exact, undefined); }
});
test('unknown problems and levels fail loudly', () => {
  assert.throws(() => LAB.runSweep('nope'), /unknown problem/);
  assert.throws(() => LAB.levelFor('nope'), /unknown refinement level/);
});

/* ---------------- quadrature and gradients ---------------- */

function integrate(mesh, f) {
  let sum = 0;
  for (const el of mesh.elements) {
    const g = LAB.triGrad(mesh, el);
    for (const q of LAB.QUAD) {
      const p = LAB.quadPoint(g.p, q);
      sum += g.area * q[3] * f(p.x, p.y);
    }
  }
  return sum;
}
/* Right triangle (0,0),(1,0),(0,1): analytic integrals a!b!/(a+b+2)!. */
for (const [f, exact, name] of [
  [() => 1, 1 / 2, 'constant'], [(x) => x, 1 / 6, 'x'], [(x, y) => y, 1 / 6, 'y'],
  [(x) => x * x, 1 / 12, 'x^2'], [(x, y) => x * y, 1 / 24, 'xy'],
  [(x, y) => x * x * y, 1 / 60, 'x^2 y'], [(x, y) => x * x * y * y, 1 / 180, 'x^2 y^2'],
  [(x, y) => x * x * x * y * y, 12 / 5040, 'x^3 y^2 degree five'],
]) {
  test(`quadrature is exact for ${name}`, () => close(integrate(rightTri(), f), exact, 1e-14));
}
test('triGrad shape gradients are partition of unity', () => {
  const g = LAB.triGrad(rightTri(), rightTri().elements[0]);
  close(g.gx[0] + g.gx[1] + g.gx[2], 0, 1e-15);
  close(g.gy[0] + g.gy[1] + g.gy[2], 0, 1e-15);
  close(g.area, 0.5, 1e-15);
});
test('triGrad reproduces a known affine field gradient', () => {
  const g = LAB.triGrad(rightTri(), rightTri().elements[0]);
  const v = [3, 5, 8];
  close(g.gx[0] * v[0] + g.gx[1] * v[1] + g.gx[2] * v[2], 2, 1e-14);
  close(g.gy[0] * v[0] + g.gy[1] * v[1] + g.gy[2] * v[2], 5, 1e-14);
});
test('triGrad throws on a degenerate triangle', () => {
  const mesh = { nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }], elements: [{ nodes: [0, 1, 2] }] };
  assert.throws(() => LAB.triGrad(mesh, mesh.elements[0]), /degenerate/);
});
test('quadPoint at centroid gives the mean vertex', () => {
  const mesh = rightTri(), g = LAB.triGrad(mesh, mesh.elements[0]);
  const p = LAB.quadPoint(g.p, LAB.QUAD[0]);
  close(p.x, 1 / 3, 1e-15); close(p.y, 1 / 3, 1e-15);
});

/* ---------------- mesh size ---------------- */

test('meshSize reports hMax as the longest edge on a unit grid', () => {
  const s = LAB.meshSize(rectMesh(4));
  assert.ok(s.hMax > 0.35 && s.hMax < 0.4);
  assert.ok(s.hMin <= s.hMean && s.hMean <= s.hMax);
});
test('meshSize tracks a stretched mesh', () => {
  const s = LAB.meshSize(F.generateFieldMesh(8, 2, 4, 1));
  assert.ok(s.hMax > 0.5);
});
test('mesh size shrinks roughly two-fold under refinement', () => {
  const a = LAB.meshSize(rectMesh(8)), b = LAB.meshSize(rectMesh(16));
  assert.ok(b.hMax < a.hMax);
  const ratio = a.hMax / b.hMax;
  assert.ok(ratio > 1.5 && ratio < 2.5, `ratio ${ratio}`);
});

/* ---------------- element quality ---------------- */

test('elementQuality reads a right isosceles triangle exactly', () => {
  const q = LAB.elementQuality(rightTri());
  close(q.elements[0].minAngle, 45, 1e-9);
  close(q.elements[0].maxAngle, 90, 1e-9);
  close(q.elements[0].area, 0.5, 1e-15);
});
test('elementQuality reads an equilateral triangle exactly', () => {
  const q = LAB.elementQuality(equil());
  close(q.elements[0].minAngle, 60, 1e-9);
  close(q.elements[0].aspectRatio, 1, 1e-9);
  close(q.elements[0].skewness, 0, 1e-9);
});
test('elementQuality flags a skinny triangle as bad', () => {
  const mesh = { nodes: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0.5, y: 1e-3 }], elements: [{ nodes: [0, 1, 2] }] };
  const q = LAB.elementQuality(mesh);
  assert.ok(q.summary.minAngle < 0.2);
  assert.ok(q.summary.maxAspectRatio > 100);
});
test('elementQuality summary totals match the element list', () => {
  const q = LAB.elementQuality(rectMesh(5));
  assert.equal(q.summary.count, q.elements.length);
  close(q.elements.reduce((s, e) => s + e.area, 0), q.summary.area, 1e-14);
  close(q.summary.area, 1, 1e-12);
  assert.equal(Math.min(...q.elements.map(e => e.minAngle)), q.summary.minAngle);
});
test('elementQuality ids run over every element', () => {
  const q = LAB.elementQuality(rectMesh(3));
  q.elements.forEach((e, i) => assert.equal(e.id, i));
});
test('histogram counts every value inside its bins', () => {
  const h = LAB.histogram([0.5, 1.5, 1.5, 2.5, 9.5], [0, 1, 2, 3, 10]);
  assert.deepEqual(h.counts, [1, 2, 1, 1]);
  assert.equal(h.total, 5);
});
test('histogram clamps out-of-range values to the edge bins', () => {
  const h = LAB.histogram([-5, 0.5, 100], [0, 1, 2]);
  assert.deepEqual(h.counts, [2, 1]);
});
test('qualityHistogram works for every documented metric', () => {
  const q = LAB.elementQuality(rectMesh(6));
  for (const m of ['minAngle', 'aspectRatio', 'skewness']) {
    const h = LAB.qualityHistogram(q, m);
    assert.equal(h.total, q.elements.length);
    assert.equal(h.counts.reduce((a, b) => a + b, 0), q.elements.length);
  }
});
test('qualityHistogram rejects an unknown metric', () => {
  assert.throws(() => LAB.qualityHistogram(LAB.elementQuality(rectMesh(3)), 'bogus'), /unknown quality metric/);
});
test('jacobianCheck passes on every built-in domain mesh', () => {
  for (const mesh of [rectMesh(6),
    F.generateDomainMesh({ type: 'l', nx: 8, ny: 8, width: 2, height: 2 }),
    F.generateDomainMesh({ type: 'annulus', nx: 10, ny: 10, width: 2, height: 2, ratio: 0.35 }),
    F.generateDomainMesh({ type: 'sink', nx: 8, ny: 8, width: 2, height: 2 })]) {
    const j = LAB.jacobianCheck(mesh);
    assert.equal(j.pass, true);
    assert.equal(j.nonPositiveCount, 0);
    assert.ok(j.minSignedArea > 0);
  }
});

/* ---------------- scalar stiffness assembly ---------------- */

test('assembleScalar produces a symmetric Laplacian stencil', () => {
  const asm = LAB.assembleScalar(rectMesh(4), 1);
  assert.equal(LAB.symmetryInfNorm(asm.rows), 0);
  asm.rows.forEach((row) => { assert.ok(row.size >= 2); });
});
test('assembleScalar row sums vanish (constants are in the null space)', () => {
  const asm = LAB.assembleScalar(rectMesh(6), 1);
  let worst = 0;
  asm.rows.forEach(row => { let s = 0; row.forEach(v => { s += v; }); worst = Math.max(worst, Math.abs(s)); });
  assert.ok(worst < 1e-12);
});
test('assembleScalar scale follows conductivity', () => {
  const a = LAB.assembleScalar(rectMesh(4), 1), b = LAB.assembleScalar(rectMesh(4), 2.5);
  a.rows.forEach((row, i) => row.forEach((v, j) => close(b.rows[i].get(j) || 0, v * 2.5, 1e-12)));
});
test('assembleScalar rejects non-positive conductivity', () => {
  for (const k of [0, -1, NaN]) assert.throws(() => LAB.assembleScalar(rectMesh(3), k), /conductivity/);
});
test('assembleScalar diagonal dominates off-diagonals', () => {
  const asm = LAB.assembleScalar(rectMesh(4), 1);
  asm.rows.forEach((row, i) => {
    let off = 0; row.forEach((v, j) => { if (j !== i) off += Math.abs(v); });
    assert.ok(Math.abs(row.get(i)) > 0 && Math.abs(row.get(i)) >= off - 1e-15);
  });
});
test('boundarySetOf falls back to edge counting without boundaryNodes', () => {
  const mesh = { elements: [{ nodes: [0, 1, 2] }, { nodes: [1, 3, 2] }], nodes: [0, 0, 0, 0].map(() => ({})) };
  const set = LAB.boundarySetOf(mesh);
  assert.equal(set.size, 4);
});
test('boundarySetOf prefers the authored boundary list', () => {
  const mesh = { elements: [{ nodes: [0, 1, 2] }], nodes: [0, 0, 0].map(() => ({})), boundaryNodes: [0, 1] };
  assert.equal(LAB.boundarySetOf(mesh).size, 2);
});
test('generated meshes mark a nonempty boundary', () => {
  assert.ok(LAB.boundarySetOf(rectMesh(5)).size >= 8);
});
test('reducedRows drops the prescribed dofs and reindexes cleanly', () => {
  const asm = LAB.assembleScalar(rectMesh(4), 1);
  const bound = LAB.boundarySetOf(rectMesh(4));
  const red = LAB.reducedRows(asm.rows, bound);
  assert.equal(red.rows.length + bound.size, asm.rows.length);
  red.rows.forEach(row => row.forEach((v, j) => assert.ok(j < red.rows.length)));
});

/* ---------------- stiffness matrix checks ---------------- */

for (const [name, mesh] of [
  ['rect 6x4', F.generateFieldMesh(6, 4, 1, 1)],
  ['rect 8x6', F.generateFieldMesh(8, 6, 1, 1)],
  ['L domain', F.generateDomainMesh({ type: 'l', nx: 8, ny: 8, width: 2, height: 2 })],
  ['annulus', F.generateDomainMesh({ type: 'annulus', nx: 10, ny: 10, width: 2, height: 2, ratio: 0.35 })],
  ['sink', F.generateDomainMesh({ type: 'sink', nx: 8, ny: 8, width: 2, height: 2 })],
]) {
  test(`stiffnessChecks ||K - K^T||inf < 1e-12 on ${name}`, () => {
    const c = LAB.stiffnessChecks(mesh, 1);
    assert.ok(c.symmetryInf < 1e-12, `measured ${c.symmetryInf}`);
    assert.equal(c.diagonalPositive, true);
    assert.equal(c.spdPass, true);
    assert.equal(c.pass, true);
  });
}
test('stiffnessChecks reports dof bookkeeping', () => {
  const mesh = rectMesh(4), c = LAB.stiffnessChecks(mesh, 1);
  assert.equal(c.nodes, mesh.nodes.length);
  assert.equal(c.freeDofs + c.boundaryDofs, mesh.nodes.length);
  assert.ok(c.nonzeros > 0);
});
test('Cholesky witness factorizes a small reduced system', () => {
  const c = LAB.stiffnessChecks(rectMesh(5), 1);
  assert.equal(c.cholesky.attempted, true);
  assert.equal(c.cholesky.spd, true);
  assert.ok(c.cholesky.minPivot > 0);
});
test('Cholesky is skipped above the requested limit', () => {
  const c = LAB.stiffnessChecks(rectMesh(8), 1, { choleskyLimit: 4 });
  assert.equal(c.cholesky.attempted, false);
  assert.equal(c.pass, true);
});
test('PCG witness converges on the reduced operator', () => {
  const c = LAB.stiffnessChecks(rectMesh(5), 1);
  assert.equal(c.pcgWitness.attempted, true);
  assert.equal(c.pcgWitness.spd, true);
  assert.ok(c.pcgWitness.relativeResidual < 1e-8);
});
test('Cholesky reports not-SPD on an indefinite matrix', () => {
  const rows = [new Map([[0, -1], [1, 0]]), new Map([[0, 0], [1, 1]])];
  const r = LAB.choleskySPD(rows, 10);
  assert.equal(r.attempted, true); assert.equal(r.spd, false);
});
test('CST stiffness matrix is symmetric to machine precision', () => {
  const c = LAB.cstStiffnessChecks();
  assert.ok(c.symmetryInf < 1e-12, `measured ${c.symmetryInf}`);
  assert.equal(c.dofs, 40);
  assert.equal(c.pass, true);
});
test('denseSymmetryInfNorm detects an asymmetric entry', () => {
  assert.ok(LAB.denseSymmetryInfNorm([[1, 2, 3], [2, 4, 5], [9, 5, 6]]) > 0);
  assert.equal(LAB.denseSymmetryInfNorm([[1, 2], [2, 1]]), 0);
});

/* ---------------- Irons patch tests ---------------- */

test('scalar patch test reproduces a linear field to solver precision', () => {
  const r = LAB.patchTest(rectMesh(6));
  assert.ok(r.maxError < 1e-10, `residual ${r.maxError}`);
  assert.equal(r.pass, true);
  assert.equal(r.boundaryError, 0);
});
test('patch test honors arbitrary linear coefficients', () => {
  for (const c of [{ a: 0, b: 1, c: 0 }, { a: -2, b: 0.5, c: 7 }, { a: 9, b: -3, c: -3 }]) {
    const r = LAB.patchTest(rectMesh(5), c);
    assert.ok(r.maxError < 1e-10, JSON.stringify(c));
    assert.equal(r.pass, true);
  }
});
for (const [name, mesh] of [
  ['L domain', () => F.generateDomainMesh({ type: 'l', nx: 6, ny: 6, width: 2, height: 2 })],
  ['annulus', () => F.generateDomainMesh({ type: 'annulus', nx: 8, ny: 8, width: 2, height: 2, ratio: 0.35 })],
]) {
  test(`patch test passes on the ${name}`, () => {
    const r = LAB.patchTest(mesh());
    assert.ok(r.maxError < 1e-10, `residual ${r.maxError}`);
    assert.equal(r.pass, true);
  });
}
test('patch test worst node index is a free dof', () => {
  const r = LAB.patchTest(rectMesh(5));
  assert.ok(r.worstNode >= 0);
  assert.ok(!LAB.boundarySetOf(rectMesh(5)).has(r.worstNode));
});
test('patch test needs boundary nodes', () => {
  assert.throws(() => LAB.patchTest({ nodes: [], elements: [] }), /boundary/);
});
test('CST constant-stress patch test hits solver precision', () => {
  const r = LAB.cstPatchTest();
  assert.ok(r.relativeResidual < 1e-12, `relative residual ${r.relativeResidual}`);
  assert.equal(r.pass, true);
  assert.ok(r.elements > 0);
});
test('CST patch test residual scales with the applied traction', () => {
  for (const F2 of [7000, 120000]) {
    const r = LAB.cstPatchTest(F2);
    assert.ok(r.relativeResidual < 1e-12);
    close(r.appliedSigmaX, F2 / 0.01, 1e-9);
  }
});

/* ---------------- error norms ---------------- */

test('l2Error is zero for an exactly represented affine field', () => {
  const mesh = rectMesh(4);
  const values = mesh.nodes.map(n => 3 + 2 * n.x - 5 * n.y);
  const r = LAB.l2Error(mesh, values, (x, y) => 3 + 2 * x - 5 * y);
  assert.ok(r.l2 < 1e-13, `measured ${r.l2}`);
});
test('l2Error reports the residual interpolation gap on smooth fields', () => {
  const mesh = rectMesh(6);
  const values = mesh.nodes.map(n => Math.sin(n.x) * Math.cos(n.y));
  const r = LAB.l2Error(mesh, values, (x, y) => Math.sin(x) * Math.cos(y));
  assert.ok(r.l2 > 0 && r.l2 < 1e-2 && r.l2Rel < 0.05, `measured ${r.l2}`);
});
test('l2Error measures a constant offset exactly', () => {
  const mesh = rectMesh(4);
  const values = mesh.nodes.map(() => 0);
  const r = LAB.l2Error(mesh, values, () => 1);
  close(r.l2, 1, 1e-12);
  close(r.l2Rel, 1, 1e-12);
});
test('energyError is zero for an exactly represented affine field', () => {
  const mesh = rectMesh(5);
  const values = mesh.nodes.map(n => 3 + 2 * n.x - 5 * n.y);
  const r = LAB.energyError(mesh, values, () => [2, -5], 1);
  assert.ok(r.energy < 1e-12, `measured ${r.energy}`);
});
test('energyError integrates a known constant gradient gap', () => {
  const mesh = rectMesh(4);
  const values = mesh.nodes.map(() => 0);
  const r = LAB.energyError(mesh, values, () => [3, 4], 1);
  close(r.energy, 5, 1e-12);
});
test('energyError scales by conductivity', () => {
  const mesh = rectMesh(4);
  const values = mesh.nodes.map(() => 0);
  close(LAB.energyError(mesh, values, () => [3, 4], 4).energy, 10, 1e-12);
});

/* ---------------- convergence sweeps ---------------- */

test('standard sweep returns four levels with shrinking h', () => {
  const s = sweepStd();
  assert.equal(s.rows.length, 4);
  for (let i = 1; i < 4; i++) assert.ok(s.rows[i].h < s.rows[i - 1].h);
  assert.equal(s.problem.key, 'mms-sine');
});
test('sweep node and element counts grow under refinement', () => {
  const s = sweepStd();
  for (let i = 1; i < s.rows.length; i++) {
    assert.ok(s.rows[i].nodes > s.rows[i - 1].nodes);
    assert.ok(s.rows[i].elements > s.rows[i - 1].elements);
  }
});
test('manufactured sine sweep converges at textbook orders', () => {
  const s = sweepStd();
  assert.ok(s.slopes.l2 > 1.7 && s.slopes.l2 < 2.5, `p(L2) = ${s.slopes.l2}`);
  assert.ok(s.slopes.energy > 0.7 && s.slopes.energy < 1.3, `p(E) = ${s.slopes.energy}`);
});
test('sweep error decreases monotonically in both norms', () => {
  const s = sweepStd();
  assert.equal(s.checks.monotonicL2, true);
  assert.equal(s.checks.monotonicEnergy, true);
});
test('pairwise slopes fill every level after the first', () => {
  const s = sweepStd();
  s.rows.forEach((r, i) => {
    assert.equal(r.slopeL2 === null, i === 0);
    assert.equal(r.slopeEnergy === null, i === 0);
    if (i) { assert.ok(Number.isFinite(r.slopeL2)); assert.ok(Number.isFinite(r.slopeEnergy)); }
  });
  assert.equal(s.slopes.pairwiseL2.length, s.rows.length - 1);
});
test('every sweep level keeps stiffness symmetry and SPD witnesses', () => {
  const s = sweepStd();
  for (const r of s.rows) {
    assert.ok(r.symmetryInf < 1e-12, `${r.key} ${r.symmetryInf}`);
    assert.equal(r.diagonalPositive, true);
    assert.equal(r.spdPass, true);
  }
  assert.equal(s.checks.stiffness.pass, true);
});
test('every sweep level keeps positive Jacobians', () => {
  const s = sweepStd();
  assert.equal(s.checks.jacobian.pass, true);
  for (const r of s.rows) assert.ok(r.minSignedArea > 0);
});
test('every sweep level converges PCG below tolerance', () => {
  const s = sweepStd();
  assert.equal(s.checks.converged, true);
  for (const r of s.rows) { assert.equal(r.pcgConverged, true); assert.ok(r.pcgResidual < 1e-9); }
});
test('sweep embeds scalar and CST patch checks', () => {
  const s = sweepStd();
  assert.equal(s.checks.patchScalar.pass, true);
  assert.ok(s.checks.patchScalar.maxError < 1e-10);
  assert.equal(s.checks.patchCST.pass, true);
});
test('re-solve of the finest mesh is bit-for-bit reproducible', () => {
  const s = sweepStd();
  assert.equal(s.checks.reproducibility.maxDifference, 0);
  assert.equal(s.checks.reproducibility.pass, true);
});
test('deep sweep adds the ultra level', () => {
  const s = sweepDeep();
  assert.equal(s.rows.length, 5);
  assert.equal(s.rows[4].key, 'ultra');
});
test('quick sweep has exactly three levels', () => {
  assert.equal(sweepQuick().rows.length, 3);
});
test('harmonic quadratic keeps textbook orders under refinement', () => {
  const s = sweepHarm();
  assert.ok(s.slopes.l2 > 1.4 && s.slopes.l2 < 2.7, `p(L2) = ${s.slopes.l2}`);
  assert.ok(s.slopes.energy > 0.6 && s.slopes.energy < 1.5, `p(E) = ${s.slopes.energy}`);
});
test('affine field is reproduced to solver precision at every level', () => {
  const s = sweepAff();
  for (const r of s.rows) { assert.ok(r.l2Rel < 1e-9, `${r.key} ${r.l2Rel}`); assert.ok(r.energyRel < 1e-9); }
});
test('annulus radial sweep converges toward the logarithmic profile', () => {
  const s = sweepAnn();
  assert.equal(s.checks.converged, true);
  for (const r of s.rows) assert.ok(r.l2Rel < 0.2, `${r.key} ${r.l2Rel}`);
  assert.ok(s.rows[0].boundaryNodes > 0);
});
test('sweep reports mesh quality at every level', () => {
  const s = sweepStd();
  for (const r of s.rows) {
    assert.ok(r.minAngle > 20, `${r.key} min angle ${r.minAngle}`);
    assert.ok(r.maxAspectRatio < 3);
    assert.ok(r.maxSkewness < 1);
  }
});
test('sweep levels keep the requested level keys', () => {
  assert.deepEqual(sweepQuick().levelKeys, ['coarse', 'medium', 'fine']);
});
test('runSweep rejects a one-level sweep', () => {
  assert.throws(() => LAB.runSweep('mms-sine', ['coarse']), /at least two levels/);
});
test('sweep is deterministic across identical runs', () => {
  const a = sweepQuick(), b = LAB.runSweep('mms-sine', 'quick');
  a.rows.forEach((r, i) => assert.equal(r.l2Rel, b.rows[i].l2Rel));
});

/* ---------------- checksummed reports ---------------- */

const report = () => (cache.report ||= LAB.buildReport(sweepStd()));

test('buildReport stamps a 64-hex SHA-256 over the deterministic body', () => {
  const r = report();
  assert.match(r.integrity.hash, /^[0-9a-f]{64}$/);
  assert.equal(r.integrity.algorithm, 'SHA-256');
});
test('report honestly labels the digest as unkeyed', () => {
  assert.match(report().integrity.classification, /unkeyed/);
  assert.match(report().integrity.classification, /no authorship/);
});
test('report digest scope states what is hashed', () => {
  assert.match(report().integrity.scope, /without the integrity field/);
});
test('verifyReport passes on the clean report', () => {
  const v = LAB.verifyReport(report());
  assert.equal(v.pass, true);
  assert.equal(v.computed, v.embedded);
});
for (const [name, mutate] of [
  ['row', r => { r.rows[0].l2Rel *= 2; }],
  ['slope', r => { r.slopes.l2 += 0.1; }],
  ['check verdict', r => { r.checks.patchScalar.pass = false; }],
  ['problem name', r => { r.problem.name = 'edited'; }],
  ['added key', r => { r.injected = true; }],
  ['embedded hash', r => { r.integrity.hash = 'f'.repeat(64); }],
]) {
  test(`tampered ${name} fails verification`, () => {
    const r = JSON.parse(JSON.stringify(report()));
    mutate(r);
    assert.equal(LAB.verifyReport(r).pass, false);
  });
}
test('malformed reports fail verification without throwing', () => {
  assert.equal(LAB.verifyReport(null).pass, false);
  assert.equal(LAB.verifyReport({}).pass, false);
  assert.equal(LAB.verifyReport({ integrity: {} }).pass, false);
  assert.equal(LAB.verifyReport({ integrity: { hash: 'not-hex' } }).pass, false);
});
test('two identical sweeps stamp the same digest', () => {
  const a = LAB.buildReport(sweepQuick()), b = LAB.buildReport(sweepQuick());
  assert.equal(a.integrity.hash, b.integrity.hash);
});
test('different problems stamp different digests', () => {
  const a = LAB.buildReport(sweepQuick()), b = LAB.buildReport(sweepHarm());
  assert.notEqual(a.integrity.hash, b.integrity.hash);
});
test('report contains the full deterministic method disclosure', () => {
  const r = report();
  assert.equal(r.format, 'MeshLab FEM verification report v1.0.0');
  assert.match(r.determinism, /no timestamps/);
  assert.match(r.method.element, /P1/);
  assert.match(r.method.solver, /PCG/);
  assert.equal(r.rows.length, 4);
  assert.equal(r.levels.length, 4);
});
test('reportJson round-trips into the same report', () => {
  const parsed = JSON.parse(LAB.reportJson(report()));
  assert.equal(parsed.integrity.hash, report().integrity.hash);
  assert.equal(LAB.verifyReport(parsed).pass, true);
});
test('reportJson throws without a stamped report', () => {
  assert.throws(() => LAB.reportJson({}), /build a report/);
  assert.throws(() => LAB.reportMarkdown({}), /build a report/);
});
test('reportCsv emits a header plus one line per level', () => {
  const lines = LAB.reportCsv(sweepStd()).trim().split('\r\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^level,label,grid_n/);
  assert.match(lines[1], /^coarse,Coarse,8,/);
});
test('reportCsv leaves slope cells empty on the first level', () => {
  const lines = LAB.reportCsv(sweepStd()).trim().split('\r\n');
  const cells = lines[1].split(',');
  assert.equal(cells[12], ''); assert.equal(cells[13], '');
});
test('reportCsv contains no spreadsheet formula cells', () => {
  const csv = LAB.reportCsv(sweepStd());
  for (const cell of csv.replace(/\r\n/g, ',').split(',')) assert.ok(!/^[=+@\t\r]/.test(cell.trim()), cell);
});
test('reportMarkdown embeds the digest, slopes and honesty note', () => {
  const md = LAB.reportMarkdown(report());
  assert.match(md, new RegExp(report().integrity.hash));
  assert.match(md, /p\(L2\) = 2\.\d+/);
  assert.match(md, /unkeyed tamper-detection/);
  assert.equal((md.match(/^\| (coarse|medium|fine|xfine)/gm) || []).length, 4);
});
test('reportVtk emits a valid legacy VTK grid with error fields', () => {
  const vtk = LAB.reportVtk(sweepStd(), report());
  assert.match(vtk, /^# vtk DataFile Version 3\.0/);
  assert.match(vtk, /sha256:[0-9a-f]{16}/);
  assert.match(vtk, /UNSTRUCTURED_GRID/);
  assert.match(vtk, /SCALARS abs_error/);
  assert.match(vtk, /SCALARS min_angle_deg/);
  assert.ok(!/NaN|Infinity/.test(vtk));
});
test('reportVtk point count matches the finest mesh', () => {
  const s = sweepStd(), vtk = LAB.reportVtk(s, report());
  const last = s.rows[s.rows.length - 1];
  assert.match(vtk, new RegExp(`POINTS ${last.nodes} float`));
  assert.match(vtk, new RegExp(`CELLS ${last.elements}`));
});
test('rowSummary strips solve internals but keeps measured values', () => {
  const r = LAB.rowSummary(sweepStd().rows[0]);
  assert.equal(r.mesh, undefined);
  assert.equal(r.solution, undefined);
  assert.ok(r.h > 0 && r.l2Rel > 0 && r.pcgIterations > 0);
});

/* ---------------- bookmark codec ---------------- */

test('encodeBookmark emits the strict ml.1 prefix and pairs', () => {
  const s = LAB.encodeBookmark({ p: 'pratt', v: 'force', l: 1, s: 100, r: 1, gh: true, rx: true, g: true, f: 'all', t: 'dark', m: 0, ph: 0 });
  assert.ok(s.startsWith('ml.1.'));
  assert.ok(s.includes('p=pratt')); assert.ok(s.includes('gh=1'));
});
test('encodeBookmarkHash wraps the payload in #ml=', () => {
  assert.ok(LAB.encodeBookmarkHash({ p: 'pratt' }).startsWith('#ml=ml.1.'));
});
test('codec round-trips a full state object', () => {
  const state = { p: 'dome', v: 'modes', l: 3.5, s: 250, r: 2.5, gh: false, rx: true, g: false, f: 'critical', t: 'light', m: 4, ph: 270 };
  assert.deepEqual(LAB.decodeBookmark('#ml=' + LAB.encodeBookmark(state)), state);
});
test('codec round-trips a partial state', () => {
  assert.deepEqual(LAB.decodeBookmark('#ml=' + LAB.encodeBookmark({ p: 'plate', t: 'light' })), { p: 'plate', t: 'light' });
});
test('decoder accepts every structural preset key', () => {
  for (const p of M.getPresets()) {
    const dec = LAB.decodeBookmark('#ml=ml.1.p=' + p.key);
    assert.equal(dec && dec.p, p.key, p.key);
  }
});
test('decoder accepts bare field presets like heat', () => {
  assert.equal(LAB.decodeBookmark('#ml=ml.1.p=heat').p, 'heat');
});
for (const [name, hash] of [
  ['unknown key', '#ml=ml.1.bogus=1'],
  ['duplicate key', '#ml=ml.1.p=pratt&p=crane'],
  ['bad enum view', '#ml=ml.1.v=rotate'],
  ['bad enum filter', '#ml=ml.1.f=weird'],
  ['bad enum theme', '#ml=ml.1.t=sepia'],
  ['bad preset', '#ml=ml.1.p=nope'],
  ['out-of-range load', '#ml=ml.1.l=9'],
  ['out-of-range scale', '#ml=ml.1.s=0'],
  ['out-of-range resolution', '#ml=ml.1.r=9'],
  ['out-of-range mode', '#ml=ml.1.m=11'],
  ['out-of-range phase', '#ml=ml.1.ph=720'],
  ['non-integer mode', '#ml=ml.1.m=1.5'],
  ['flag beyond 1', '#ml=ml.1.gh=2'],
  ['text number', '#ml=ml.1.l=abc'],
  ['NaN', '#ml=ml.1.l=NaN'],
  ['Infinity', '#ml=ml.1.l=Infinity'],
  ['hex', '#ml=ml.1.l=0x10'],
  ['empty value', '#ml=ml.1.p='],
  ['no equals', '#ml=ml.1.ppratt'],
  ['empty payload', '#ml=ml.1.'],
  ['wrong version 0', '#ml=ml.0.p=pratt'],
  ['wrong version 2', '#ml=ml.2.p=pratt'],
  ['no version dot', '#ml=ml1.p=pratt'],
  ['foreign fragment', '#other=1'],
  ['bare junk', 'ml.garbage'],
]) {
  test(`strict decoder rejects ${name}`, () => assert.equal(LAB.decodeBookmark(hash), null));
}
test('decoder rejects non-string input', () => {
  for (const v of [null, undefined, 42, {}, []]) assert.equal(LAB.decodeBookmark(v), null);
});
test('empty decode result becomes null, not an empty state', () => {
  assert.equal(LAB.decodeBookmark('#ml=ml.1.&x'), null);
});
test('decoder accepts hashes without the # prefix', () => {
  assert.deepEqual(LAB.decodeBookmark('ml=ml.1.p=pratt'), { p: 'pratt' });
});
test('flag encoding honors false', () => {
  const dec = LAB.decodeBookmark('#ml=' + LAB.encodeBookmark({ gh: false }));
  assert.equal(dec.gh, false);
});
test('decode of hash state survives a second encode identically', () => {
  const h = '#ml=ml.1.p=crane&v=deformed&l=2&s=150&r=1.5&gh=0&rx=1&g=0&f=tension&t=light&m=2&ph=90';
  const dec = LAB.decodeBookmark(h);
  assert.equal(LAB.encodeBookmarkHash(dec), h);
});

/* ---------------- formatting ---------------- */

test('fmtShort picks readable forms for the range we print', () => {
  assert.equal(LAB.fmtShort(0), '0');
  assert.equal(LAB.fmtShort(1.234567), '1.235');
  assert.equal(LAB.fmtShort(1e-7), '1.000e-7');
  assert.equal(LAB.fmtShort(2e6), '2.000e+6');
  assert.equal(LAB.fmtShort(NaN), '-');
  assert.equal(LAB.fmtShort(null), '-');
});

/* ---------------- self-test battery ---------------- */

const selfTests = () => (cache.st ||= LAB.runSelfTests());

test('self-test battery runs at least twenty checks', () => {
  const st = selfTests();
  assert.ok(st.total >= 20, `total ${st.total}`);
  assert.equal(st.tests.length, st.total);
});
test('self-test battery passes completely', () => {
  const st = selfTests();
  assert.equal(st.failed, 0, JSON.stringify(st.tests.filter(t => !t.pass)));
  assert.equal(st.allPass, true);
});
test('every self-test item reports id, name, pass and detail', () => {
  for (const t of selfTests().tests) {
    assert.match(t.id, /^st-\d+$/);
    assert.ok(t.name.length > 4);
    assert.equal(typeof t.pass, 'boolean');
    assert.ok(t.detail !== undefined || t.pass);
  }
});
test('self-test coverage includes every promised check', () => {
  const names = selfTests().tests.map(t => t.name).join(' | ');
  for (const needle of ['SHA-256 FIPS', 'symmetry', 'patch-test', 'CST', 'L2 error strictly decreases',
    'Positive element area', 'CSV export escapes', 'Tamper detection', 'bookmark codec', 'slope']) {
    assert.match(names, new RegExp(needle, 'i'), needle);
  }
});
test('self-test battery is deterministic across runs', () => {
  const a = selfTests(), b = LAB.runSelfTests();
  a.tests.forEach((t, i) => assert.equal(t.pass, b.tests[i].pass));
});

/* ---------------- extended edge coverage ---------------- */

for (const [f, exact, name] of [
  [(x, y) => y * y, 1 / 12, 'y^2'], [(x) => x * x * x, 1 / 20, 'x^3'],
  [(x, y) => x * x * x * x, 1 / 30, 'x^4'], [(x, y) => x * y * y * y, 1 / 120, 'x y^3'],
]) {
  test(`quadrature is exact for ${name}`, () => close(integrate(rightTri(), f), exact, 1e-14));
}
test('jacobianCheck flags an inverted element', () => {
  const mesh = { nodes: [{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 0 }], elements: [{ nodes: [0, 1, 2] }] };
  const j = LAB.jacobianCheck(mesh);
  assert.equal(j.pass, false);
  assert.equal(j.nonPositiveCount, 1);
  assert.ok(j.minSignedArea < 0);
});
test('assembleScalar reproduces the analytic element stiffness', () => {
  const asm = LAB.assembleScalar(rightTri(), 1);
  const want = [[1, -0.5, -0.5], [-0.5, 0.5, 0], [-0.5, 0, 0.5]];
  asm.rows.forEach((row, i) => {
    for (let j = 0; j < 3; j++) close(row.get(j) || 0, want[i][j], 1e-14);
  });
});
test('symmetryInfNorm detects a planted asymmetric entry', () => {
  const rows = [new Map([[0, 2], [1, 1]]), new Map([[0, 5], [1, 3]])];
  assert.ok(LAB.symmetryInfNorm(rows) > 0);
});
test('stiffnessChecks passes under a scaled conductivity', () => {
  const c = LAB.stiffnessChecks(rectMesh(5), 42.5);
  assert.equal(c.pass, true);
  assert.ok(c.symmetryInf < 1e-10);
});
test('patch test passes on the heat-sink domain', () => {
  const r = LAB.patchTest(F.generateDomainMesh({ type: 'sink', nx: 6, ny: 6, width: 2, height: 2 }));
  assert.equal(r.pass, true);
  assert.ok(r.maxError < 1e-10);
});
test('elementQuality covers the L domain and the sink domain', () => {
  for (const mesh of [F.generateDomainMesh({ type: 'l', nx: 6, ny: 6, width: 2, height: 2 }),
    F.generateDomainMesh({ type: 'sink', nx: 6, ny: 6, width: 2, height: 2 })]) {
    const q = LAB.elementQuality(mesh);
    assert.ok(q.summary.minAngle > 5 && q.summary.count > 10);
  }
});
test('meshSize on a single triangle is its longest edge', () => {
  const s = LAB.meshSize(rightTri());
  close(s.hMax, Math.SQRT2, 1e-15);
  assert.equal(s.hMin, Math.SQRT2);
});
test('mms-sine problem advertises the textbook orders', () => {
  const p = LAB.listProblems().find(p => p.key === 'mms-sine');
  assert.equal(p.expectL2, 2);
  assert.equal(p.expectEnergy, 1);
});
test('runSweep accepts an explicit level-key array', () => {
  const s = LAB.runSweep('mms-sine', ['coarse', 'xfine']);
  assert.equal(s.rows.length, 2);
  assert.ok(s.rows[1].nodes > s.rows[0].nodes);
});
test('solveProblem prescribes exact values on every boundary node', () => {
  const problem = LAB.PROBLEMS['mms-sine'];
  const mesh = problem.meshFor(8);
  const sol = LAB.solveProblem(problem, mesh);
  const bound = LAB.boundarySetOf(mesh);
  bound.forEach(i => {
    const n = mesh.nodes[i];
    close(sol.values[i], problem.exact(n.x, n.y, mesh), 1e-14);
  });
});
test('reportCsv boundary_nodes column is a positive integer', () => {
  const lines = LAB.reportCsv(sweepStd()).trim().split('\r\n');
  for (const line of lines.slice(1)) {
    const v = Number(line.split(',')[5]);
    assert.ok(Number.isInteger(v) && v > 0, line);
  }
});
test('reportVtk works without a report (title just names the sweep)', () => {
  const vtk = LAB.reportVtk(sweepQuick());
  assert.match(vtk, /MeshLab convergence sweep mms-sine/);
  assert.doesNotMatch(vtk, /sha256:/);
});
test('verifyReport explains pass and fail states', () => {
  const r = report();
  assert.match(LAB.verifyReport(r).reason, /matches/);
  const bad = JSON.parse(JSON.stringify(r));
  bad.rows[0].h = 99;
  assert.match(LAB.verifyReport(bad).reason, /edited/);
});
test('buildReport of a deep sweep reports five rows', () => {
  assert.equal(LAB.buildReport(sweepDeep()).rows.length, 5);
});
test('encodeBookmark skips absent fields', () => {
  const enc = LAB.encodeBookmark({ p: 'pratt', extra: 'ignored' });
  assert.equal(enc, 'ml.1.p=pratt');
});
test('encoder output is stable under key order', () => {
  const a = LAB.encodeBookmark({ ph: 0, m: 0, t: 'dark', p: 'pratt' });
  const b = LAB.encodeBookmark({ p: 'pratt', t: 'dark', m: 0, ph: 0 });
  assert.equal(a, b);
});
test('harmonic sweep stays converged on a deep run', () => {
  const s = LAB.runSweep('mms-harmonic', 'deep');
  assert.equal(s.checks.converged, true);
  assert.equal(s.rows.length, 5);
});
test('report rows never leak NaN or Infinity', () => {
  for (const r of report().rows) {
    for (const v of Object.values(r)) {
      if (typeof v === 'number') assert.ok(Number.isFinite(v), JSON.stringify(r));
    }
  }
});
