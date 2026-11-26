/* MeshLab verification laboratory.
 *
 * Deterministic h-refinement convergence sweeps against manufactured and
 * closed-form solutions, per-element quality metrics, stiffness matrix
 * symmetry and positive-definiteness checks, Irons linear patch tests,
 * SHA-256 checksummed reports and strict URL-hash bookmark state coding.
 *
 * Everything is measured, never assumed: convergence slopes come out of
 * real solves on real meshes, the digest stamps deterministic content
 * (no timestamps, no random values), and every check reports the number
 * it measured next to the bound it was compared against.
 *
 * Zero dependencies beyond field.js and fem.js. Runs in Node (CommonJS)
 * and in the browser (attaches window.MeshLabLab). */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./field.js'), require('./fem.js'));
  } else {
    root.MeshLabLab = factory(root.MeshField, root.MeshLab);
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (Field, M) {
  'use strict';
  if (!Field || !M) throw new Error('MeshLabLab: field.js and fem.js are required');

  /* ------------------------------------------------------------------ */
  /* Triangle quadrature and element geometry                            */
  /* ------------------------------------------------------------------ */

  /* Degree-5 exact seven-point rule, weights normalized to unit area. */
  var QUAD = [
    [1 / 3, 1 / 3, 1 / 3, 0.225],
    [0.797426985353087, 0.101286507323456, 0.101286507323456, 0.125939180544827],
    [0.101286507323456, 0.797426985353087, 0.101286507323456, 0.125939180544827],
    [0.101286507323456, 0.101286507323456, 0.797426985353087, 0.125939180544827],
    [0.470142064105115, 0.470142064105115, 0.059715871789770, 0.132394152788506],
    [0.470142064105115, 0.059715871789770, 0.470142064105115, 0.132394152788506],
    [0.059715871789770, 0.470142064105115, 0.470142064105115, 0.132394152788506]
  ];

  function triNodes(mesh, el) { return el.nodes.map(function (id) { return mesh.nodes[id]; }); }

  function triGrad(mesh, el) {
    var p = triNodes(mesh, el);
    var cross = (p[1].x - p[0].x) * (p[2].y - p[0].y) - (p[2].x - p[0].x) * (p[1].y - p[0].y);
    if (!Number.isFinite(cross) || Math.abs(cross) <= 1e-20) throw new Error('MeshLabLab: degenerate triangle');
    return {
      cross: cross, area: Math.abs(cross) / 2, signedArea: cross / 2, p: p,
      gx: [(p[1].y - p[2].y) / cross, (p[2].y - p[0].y) / cross, (p[0].y - p[1].y) / cross],
      gy: [(p[2].x - p[1].x) / cross, (p[0].x - p[2].x) / cross, (p[1].x - p[0].x) / cross]
    };
  }

  function quadPoint(p, q) {
    return { x: q[0] * p[0].x + q[1] * p[1].x + q[2] * p[2].x,
      y: q[0] * p[0].y + q[1] * p[1].y + q[2] * p[2].y };
  }

  /* ------------------------------------------------------------------ */
  /* Mesh size and per-element quality metrics                           */
  /* ------------------------------------------------------------------ */

  function meshSize(mesh) {
    var hMax = 0, hMin = Infinity, sum = 0;
    mesh.elements.forEach(function (el) {
      var p = triNodes(mesh, el);
      var d = Math.max(
        Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y),
        Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y),
        Math.hypot(p[0].x - p[2].x, p[0].y - p[2].y));
      if (d > hMax) hMax = d;
      if (d < hMin) hMin = d;
      sum += d;
    });
    return { hMax: hMax, hMin: hMin, hMean: sum / mesh.elements.length };
  }

  /* min interior angle (deg), circumradius/(2*inradius) aspect ratio
     (equilateral = 1), and (60-deg normalized) skewness in [0, 1). */
  function elementQuality(mesh) {
    var elements = [], count = 0;
    var summary = { count: 0, minAngle: 180, maxAngle: 0, meanMinAngle: 0,
      maxAspectRatio: 0, meanAspectRatio: 0, maxSkewness: 0, meanSkewness: 0,
      minArea: Infinity, maxArea: 0, area: 0 };
    mesh.elements.forEach(function (el, id) {
      var p = triNodes(mesh, el);
      var a = Math.hypot(p[2].x - p[1].x, p[2].y - p[1].y);
      var b = Math.hypot(p[0].x - p[2].x, p[0].y - p[2].y);
      var c = Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
      var s = (a + b + c) / 2;
      var g = triGrad(mesh, el);
      var A = g.area;
      var rIn = A / s, rOut = a * b * c / (4 * A);
      var aspect = rOut / (2 * rIn);
      var angles = [0, 1, 2].map(function (e) {
        var u = p[(e + 1) % 3], v = p[(e + 2) % 3];
        var ux = u.x - p[e].x, uy = u.y - p[e].y, vx = v.x - p[e].x, vy = v.y - p[e].y;
        var cosine = (ux * vx + uy * vy) / Math.sqrt((ux * ux + uy * uy) * (vx * vx + vy * vy) || 1e-30);
        return Math.acos(Math.max(-1, Math.min(1, cosine))) * 180 / Math.PI;
      });
      var minA = Math.min.apply(null, angles), maxA = Math.max.apply(null, angles);
      var skew = Math.max((maxA - 60) / 120, (60 - minA) / 60, 0);
      var row = { id: id, minAngle: minA, maxAngle: maxA, aspectRatio: aspect,
        skewness: skew, area: A, signedArea: g.signedArea };
      elements.push(row); count++;
      summary.minAngle = Math.min(summary.minAngle, minA);
      summary.maxAngle = Math.max(summary.maxAngle, maxA);
      summary.maxAspectRatio = Math.max(summary.maxAspectRatio, aspect);
      summary.maxSkewness = Math.max(summary.maxSkewness, skew);
      summary.minArea = Math.min(summary.minArea, A);
      summary.maxArea = Math.max(summary.maxArea, A);
      summary.area += A;
      summary.meanMinAngle += minA;
      summary.meanAspectRatio += aspect;
      summary.meanSkewness += skew;
    });
    if (count) {
      summary.meanMinAngle /= count; summary.meanAspectRatio /= count; summary.meanSkewness /= count;
    }
    summary.count = count;
    return { elements: elements, summary: summary };
  }

  function histogram(values, edges) {
    var counts = edges.slice(0, -1).map(function () { return 0; });
    values.forEach(function (v) {
      var placed = false;
      for (var i = 0; i < edges.length - 1; i++) {
        if (v >= edges[i] && (v < edges[i + 1] || (i === edges.length - 2 && v <= edges[i + 1]))) {
          counts[i]++; placed = true; break;
        }
      }
      if (!placed) counts[v < edges[0] ? 0 : counts.length - 1]++;
    });
    return { edges: edges.slice(), counts: counts, total: values.length };
  }

  var QUALITY_BINS = {
    minAngle: [0, 10, 20, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90],
    aspectRatio: [1, 1.1, 1.2, 1.3, 1.5, 1.75, 2, 2.5, 3, 4, 8, 1e9],
    skewness: [0, 0.05, 0.1, 0.15, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1]
  };

  function qualityHistogram(quality, metric) {
    if (!QUALITY_BINS[metric]) throw new Error('MeshLabLab: unknown quality metric ' + metric);
    return histogram(quality.elements.map(function (e) { return e[metric]; }), QUALITY_BINS[metric]);
  }

  /* Positive area / Jacobian check: every element must keep positive
     orientation (the triangulator guarantees CCW winding). */
  function jacobianCheck(mesh) {
    var minSigned = Infinity, nonPositive = 0, zeroCount = 0;
    mesh.elements.forEach(function (el) {
      var s = triGrad(mesh, el).signedArea;
      if (s < minSigned) minSigned = s;
      if (!(s > 0)) nonPositive++;
      if (Math.abs(s) <= 1e-20) zeroCount++;
    });
    return { minSignedArea: minSigned, nonPositiveCount: nonPositive,
      zeroCount: zeroCount, elementCount: mesh.elements.length, pass: nonPositive === 0 };
  }

  /* ------------------------------------------------------------------ */
  /* Scalar stiffness assembly and matrix checks                         */
  /* ------------------------------------------------------------------ */

  /* Assemble the exact same Poisson stiffness the solver uses (constant
     gradient triangle, k * area * (grad Ni . grad Nj)) into row Maps. */
  function assembleScalar(mesh, conductivity) {
    var k = conductivity === undefined ? 1 : conductivity;
    if (!(k > 0)) throw new Error('MeshLabLab: conductivity must be positive');
    var n = mesh.nodes.length;
    var rows = Array.from({ length: n }, function () { return new Map(); });
    mesh.elements.forEach(function (el) {
      var g = triGrad(mesh, el);
      el.nodes.forEach(function (a, i) {
        el.nodes.forEach(function (c, j) {
          rows[a].set(c, (rows[a].get(c) || 0) + k * g.area * (g.gx[i] * g.gx[j] + g.gy[i] * g.gy[j]));
        });
      });
    });
    return { rows: rows, nodes: n };
  }

  function boundarySetOf(mesh) {
    if (Array.isArray(mesh.boundaryNodes) && mesh.boundaryNodes.length) return new Set(mesh.boundaryNodes);
    var edgeCount = new Map();
    mesh.elements.forEach(function (el) {
      for (var e = 0; e < el.nodes.length; e++) {
        var u = el.nodes[e], v = el.nodes[(e + 1) % el.nodes.length];
        var key = u < v ? u + ':' + v : v + ':' + u;
        edgeCount.set(key, (edgeCount.get(key) || 0) + 1);
      }
    });
    var set = new Set();
    edgeCount.forEach(function (count, key) {
      if (count === 1) key.split(':').forEach(function (id) { set.add(Number(id)); });
    });
    return set;
  }

  function symmetryInfNorm(rows) {
    var worst = 0;
    rows.forEach(function (row, i) {
      row.forEach(function (v, j) {
        var back = (rows[j] && rows[j].get(i)) || 0;
        var d = Math.abs(v - back);
        if (d > worst) worst = d;
      });
    });
    return worst;
  }

  function denseSymmetryInfNorm(K) {
    var worst = 0;
    for (var i = 0; i < K.length; i++) {
      for (var j = i + 1; j < K.length; j++) {
        var d = Math.abs(K[i][j] - K[j][i]);
        if (d > worst) worst = d;
      }
    }
    return worst;
  }

  /* Reduced (Dirichlet constrained) submatrix for the free DOFs. */
  function reducedRows(rows, prescribed) {
    var index = new Map(), free = [];
    rows.forEach(function (_, i) { if (!prescribed.has(i)) { index.set(i, free.length); free.push(i); } });
    var out = free.map(function (a) {
      var row = new Map();
      rows[a].forEach(function (v, c) { if (index.has(c)) row.set(index.get(c), v); });
      return row;
    });
    return { rows: out, free: free, index: index };
  }

  /* Dense Cholesky on the reduced matrix: exact SPD witness for meshes
     small enough that an O(n^3) factorization is cheap. Returns the
     smallest pivot; a non-positive pivot means not SPD. */
  function choleskySPD(rows, maxSize) {
    var n = rows.length;
    if (n > (maxSize || 400)) return { attempted: false, reason: 'matrix larger than Cholesky bound' };
    var A = Array.from({ length: n }, function () { return new Float64Array(n); });
    rows.forEach(function (row, i) { row.forEach(function (v, j) { A[i][j] = v; }); });
    var minPivot = Infinity;
    for (var k = 0; k < n; k++) {
      var s = A[k][k];
      for (var j = 0; j < k; j++) s -= A[k][j] * A[k][j];
      if (!(s > 0) || !Number.isFinite(s)) return { attempted: true, spd: false, minPivot: s, step: k };
      var piv = Math.sqrt(s);
      if (piv < minPivot) minPivot = piv;
      A[k][k] = piv;
      for (var i = k + 1; i < n; i++) {
        var t = A[i][k];
        for (var q = 0; q < k; q++) t -= A[i][q] * A[k][q];
        A[i][k] = t / piv;
      }
    }
    return { attempted: true, spd: true, minPivot: minPivot, size: n };
  }

  /* PCG curvature witness: CG only makes progress on an SPD matrix; every
     iteration asserts positive curvature inside solvePCG, so convergence
     is a positive-definiteness witness for the reduced operator. */
  function pcgSpdWitness(reduced) {
    var n = reduced.rows.length;
    if (!n) return { attempted: false, reason: 'no free dofs' };
    var rhs = new Float64Array(n);
    for (var i = 0; i < n; i++) rhs[i] = 1 + (i % 7) * 0.5;
    var result = Field.solvePCG(reduced.rows, rhs, { tolerance: 1e-10, maxIterations: Math.max(64, n * 8) });
    return { attempted: true, spd: result.converged, iterations: result.iterations,
      relativeResidual: result.relativeResidual, nonzeros: result.nonzeros };
  }

  /* Full stiffness inspection on a scalar mesh: ||K - K^T||_inf, diagonal
     positivity, Laplace null-space row sums, and an SPD witness. */
  function stiffnessChecks(mesh, conductivity, opts) {
    var asm = assembleScalar(mesh, conductivity);
    var bound = boundarySetOf(mesh);
    var reduced = reducedRows(asm.rows, bound);
    var sym = symmetryInfNorm(asm.rows);
    var minDiag = Infinity, maxRowSum = 0, nnz = 0;
    asm.rows.forEach(function (row, i) {
      var diag = row.get(i) || 0;
      if (diag < minDiag) minDiag = diag;
      var sum = 0;
      row.forEach(function (v) { sum += v; nnz++; });
      if (Math.abs(sum) > maxRowSum) maxRowSum = Math.abs(sum);
    });
    var limit = opts && opts.choleskyLimit !== undefined ? opts.choleskyLimit : 400;
    var chol = choleskySPD(reduced.rows, limit);
    var witness = pcgSpdWitness(reduced);
    var spdPass = chol.attempted ? (chol.spd && witness.spd) : witness.spd;
    return {
      nodes: asm.nodes, freeDofs: reduced.free.length, boundaryDofs: bound.size, nonzeros: nnz,
      symmetryInf: sym, symmetryPass: sym < 1e-12,
      minDiagonal: minDiag, diagonalPositive: minDiag > 0,
      rowSumMax: maxRowSum, laplaceNullSpace: maxRowSum < 1e-10,
      cholesky: chol, pcgWitness: witness,
      spdPass: spdPass,
      pass: sym < 1e-12 && minDiag > 0 && spdPass
    };
  }

  /* CST elasticity stiffness symmetry through the real solver result. */
  function cstStiffnessChecks() {
    var mesh = M.generatePlateMesh(4, 3, 2, 1, 0);
    var sol = M.solvePlateCST(mesh, { E: 2e11, nu: 0.3, t: 0.01 },
      { left: 'fixed' }, { rightNodesForce: 10000 });
    var sym = denseSymmetryInfNorm(sol.stiffnessMatrix);
    var minDiag = Infinity;
    for (var i = 0; i < sol.stiffnessMatrix.length; i++) {
      if (sol.stiffnessMatrix[i][i] < minDiag) minDiag = sol.stiffnessMatrix[i][i];
    }
    return { symmetryInf: sym, symmetryPass: sym < 1e-12,
      minDiagonal: minDiag, diagonalPositive: minDiag > 0,
      dofs: sol.stiffnessMatrix.length, pass: sym < 1e-12 && minDiag > 0 };
  }

  /* ------------------------------------------------------------------ */
  /* Error norms                                                         */
  /* ------------------------------------------------------------------ */

  function l2Error(mesh, values, exact) {
    var intE = 0, intU = 0;
    mesh.elements.forEach(function (el) {
      var g = triGrad(mesh, el);
      for (var q = 0; q < QUAD.length; q++) {
        var pt = quadPoint(g.p, QUAD[q]);
        var uh = QUAD[q][0] * values[el.nodes[0]] + QUAD[q][1] * values[el.nodes[1]] + QUAD[q][2] * values[el.nodes[2]];
        var ue = exact(pt.x, pt.y, mesh);
        var e = uh - ue;
        intE += g.area * QUAD[q][3] * e * e;
        intU += g.area * QUAD[q][3] * ue * ue;
      }
    });
    return { l2: Math.sqrt(intE), l2Rel: Math.sqrt(intE / (intU || 1e-30)) };
  }

  function energyError(mesh, values, gradFn, conductivity) {
    var k = conductivity === undefined ? 1 : conductivity;
    var intE = 0, intU = 0;
    mesh.elements.forEach(function (el) {
      var g = triGrad(mesh, el);
      var ux = g.gx[0] * values[el.nodes[0]] + g.gx[1] * values[el.nodes[1]] + g.gx[2] * values[el.nodes[2]];
      var uy = g.gy[0] * values[el.nodes[0]] + g.gy[1] * values[el.nodes[1]] + g.gy[2] * values[el.nodes[2]];
      for (var q = 0; q < QUAD.length; q++) {
        var pt = quadPoint(g.p, QUAD[q]);
        var ge = gradFn(pt.x, pt.y, mesh);
        var dx = ux - ge[0], dy = uy - ge[1];
        intE += g.area * QUAD[q][3] * k * (dx * dx + dy * dy);
        intU += g.area * QUAD[q][3] * k * (ge[0] * ge[0] + ge[1] * ge[1]);
      }
    });
    return { energy: Math.sqrt(intE), energyRel: Math.sqrt(intE / (intU || 1e-30)) };
  }

  /* ------------------------------------------------------------------ */
  /* Irons patch tests                                                   */
  /* ------------------------------------------------------------------ */

  /* Prescribe u = a + bx + cy on every boundary node, source-free solve,
     then compare interior nodes. Linear fields are reproduced exactly by
     P1 elements, so the residual sits at solver tolerance. */
  function patchTest(mesh, coeffs) {
    var c = coeffs || { a: 1.25, b: 2.5, c: -3.75 };
    var bound = boundarySetOf(mesh);
    if (!bound.size) throw new Error('MeshLabLab: patch test needs boundary nodes');
    var exact = function (x, y) { return c.a + c.b * x + c.c * y; };
    var sol = Field.solvePoisson(mesh, { conductivity: 1, source: 0,
      boundary: function (node, i) { return bound.has(i) ? exact(node.x, node.y) : undefined; },
      tolerance: 1e-12, maxIterations: Math.max(64, mesh.nodes.length * 8) });
    var maxError = 0, worst = -1;
    mesh.nodes.forEach(function (node, i) {
      if (bound.has(i)) return;
      var e = Math.abs(sol.values[i] - exact(node.x, node.y));
      if (e > maxError) { maxError = e; worst = i; }
    });
    var boundaryError = 0;
    bound.forEach(function (i) {
      var node = mesh.nodes[i];
      boundaryError = Math.max(boundaryError, Math.abs(sol.values[i] - exact(node.x, node.y)));
    });
    return { coeffs: { a: c.a, b: c.b, c: c.c }, maxError: maxError, worstNode: worst,
      boundaryError: boundaryError, freeDofs: sol.freeDofs.length, boundaryDofs: bound.size,
      iterations: sol.diagnostics.iterations, residual: maxError, pass: maxError < 1e-10 };
  }

  /* CST constant-strain patch test in traction form: a uniform edge
     traction must reproduce a uniform stress state exactly. */
  function cstPatchTest(force) {
    var F = force || 7000;
    var mesh = M.generatePlateMesh(4, 3, 2, 1, 0);
    var mid = mesh.grid[Math.floor(mesh.ny / 2)][0];
    var sol = M.solvePlateCST(mesh, { E: 2e11, nu: 0.3, t: 0.01 },
      { left: 'rollerX', fixedNodes: [mid] }, { rightNodesForce: F });
    var sigma0 = F / (1 * 0.01);
    var residual = 0;
    sol.elements.forEach(function (el) {
      residual = Math.max(residual, Math.abs(el.stress.sigmaX - sigma0),
        Math.abs(el.stress.sigmaY), Math.abs(el.stress.tauXY));
    });
    var rel = residual / Math.abs(sigma0);
    return { appliedSigmaX: sigma0, residual: residual, relativeResidual: rel,
      elements: sol.elements.length, pass: rel < 1e-12 };
  }

  /* ------------------------------------------------------------------ */
  /* Problems and refinement levels                                      */
  /* ------------------------------------------------------------------ */

  var PROBLEMS = {
    'mms-sine': {
      key: 'mms-sine', name: 'Manufactured sine field',
      domain: 'unit square', conductivity: 1,
      pde: '-div(grad u) = 2*pi^2*sin(pi*x)*sin(pi*y)',
      boundaryRule: 'u = 0 on the square boundary (exact value prescribed)',
      expectL2: 2, expectEnergy: 1,
      note: 'closed-form manufactured solution; textbook orders are p(L2)=2 and p(E)=1',
      meshFor: function (n) { return Field.generateFieldMesh(n, n, 1, 1); },
      exact: function (x, y) { return Math.sin(Math.PI * x) * Math.sin(Math.PI * y); },
      grad: function (x, y) {
        return [Math.PI * Math.cos(Math.PI * x) * Math.sin(Math.PI * y),
          Math.PI * Math.sin(Math.PI * x) * Math.cos(Math.PI * y)];
      },
      source: function (x, y) { return 2 * Math.PI * Math.PI * Math.sin(Math.PI * x) * Math.sin(Math.PI * y); }
    },
    'mms-harmonic': {
      key: 'mms-harmonic', name: 'Harmonic quadratic field',
      domain: 'unit square', conductivity: 1,
      pde: 'laplace u = 0 with u = x^2 - y^2 (harmonic polynomial)',
      boundaryRule: 'u = x^2 - y^2 prescribed on every boundary node',
      expectL2: 2, expectEnergy: 1,
      note: 'source-free manufactured solution; discretization error still O(h^2) in L2',
      meshFor: function (n) { return Field.generateFieldMesh(n, n, 1, 1); },
      exact: function (x, y) { return x * x - y * y; },
      grad: function (x, y) { return [2 * x, -2 * y]; },
      source: function () { return 0; }
    },
    'affine-field': {
      key: 'affine-field', name: 'Affine field reproduction',
      domain: 'unit square', conductivity: 1,
      pde: 'laplace u = 0 with u = 3 + 2x - 5y',
      boundaryRule: 'exact affine value on every boundary node',
      expectL2: null, expectEnergy: null,
      note: 'P1 elements reproduce affine fields to solver precision at every h',
      meshFor: function (n) { return Field.generateFieldMesh(n, n, 1, 1); },
      exact: function (x, y) { return 3 + 2 * x - 5 * y; },
      grad: function () { return [2, -5]; },
      source: function () { return 0; }
    },
    'annulus-radial': {
      key: 'annulus-radial', name: 'Annulus radial conduction',
      domain: 'annulus rIn = 0.35 m, rOut = 1 m (polygon approximation)', conductivity: 1,
      pde: 'laplace T = 0 with T = 100 on the inner ring and T = 0 on the outer',
      boundaryRule: 'exact logarithmic profile on every boundary node',
      expectL2: 2, expectEnergy: 1,
      note: 'boundary is polygonal, so measured orders are approximate',
      meshFor: function (n) {
        return Field.generateDomainMesh({ type: 'annulus', nx: n, ny: n, width: 2, height: 2, ratio: 0.35 });
      },
      exact: function (x, y, mesh) {
        var m = mesh.meta, r = Math.hypot(x - m.center.x, y - m.center.y);
        return 100 * Math.log(r / m.rOut) / Math.log(m.rIn / m.rOut);
      },
      grad: function (x, y, mesh) {
        var m = mesh.meta, dx = x - m.center.x, dy = y - m.center.y;
        var r = Math.hypot(dx, dy) || 1e-30;
        var s = 100 / (Math.log(m.rIn / m.rOut) * r * r);
        return [s * dx, s * dy];
      },
      source: function () { return 0; }
    }
  };

  function listProblems() {
    return Object.keys(PROBLEMS).map(function (key) {
      var p = PROBLEMS[key];
      return { key: key, name: p.name, pde: p.pde, boundaryRule: p.boundaryRule,
        expectL2: p.expectL2, expectEnergy: p.expectEnergy, note: p.note, domain: p.domain };
    });
  }

  var LEVELS = [
    { key: 'coarse', label: 'Coarse', n: 8 },
    { key: 'medium', label: 'Medium', n: 16 },
    { key: 'fine', label: 'Fine', n: 32 },
    { key: 'xfine', label: 'Extra fine', n: 48 },
    { key: 'ultra', label: 'Ultra', n: 60 }
  ];

  var LEVEL_SETS = {
    quick: ['coarse', 'medium', 'fine'],
    standard: ['coarse', 'medium', 'fine', 'xfine'],
    deep: ['coarse', 'medium', 'fine', 'xfine', 'ultra']
  };

  function levelFor(key) {
    var found = null;
    LEVELS.forEach(function (l) { if (l.key === key) found = l; });
    if (!found) throw new Error('MeshLabLab: unknown refinement level ' + key);
    return found;
  }

  /* ------------------------------------------------------------------ */
  /* h-refinement convergence sweep                                      */
  /* ------------------------------------------------------------------ */

  function solveProblem(problem, mesh) {
    var bound = boundarySetOf(mesh);
    return Field.solvePoisson(mesh, { conductivity: problem.conductivity || 1,
      source: problem.source ? function (x, y) { return problem.source(x, y, mesh); } : 0,
      boundary: function (node, i) { return bound.has(i) ? problem.exact(node.x, node.y, mesh) : undefined; },
      tolerance: 1e-12, maxIterations: Math.max(64, mesh.nodes.length * 8) });
  }

  function runSweep(problemKey, levelKeys) {
    var problem = PROBLEMS[problemKey];
    if (!problem) throw new Error('MeshLabLab: unknown problem ' + problemKey);
    var keys = levelKeys || LEVEL_SETS.standard;
    if (typeof keys === 'string') keys = LEVEL_SETS[keys];
    if (!Array.isArray(keys) || keys.length < 2) throw new Error('MeshLabLab: sweep needs at least two levels');
    var rows = keys.map(function (key) {
      var level = levelFor(key);
      var mesh = problem.meshFor(level.n);
      var sol = solveProblem(problem, mesh);
      var sizes = meshSize(mesh);
      var quality = elementQuality(mesh);
      var jac = jacobianCheck(mesh);
      var l2 = l2Error(mesh, sol.values, problem.exact);
      var en = energyError(mesh, sol.values, problem.grad, problem.conductivity || 1);
      var stiff = stiffnessChecks(mesh, problem.conductivity || 1, { choleskyLimit: 400 });
      return {
        key: key, label: level.label, n: level.n,
        nodes: mesh.nodes.length, elements: mesh.elements.length,
        boundaryNodes: mesh.boundaryNodes ? mesh.boundaryNodes.length : 0,
        h: sizes.hMax, hMean: sizes.hMean,
        l2: l2.l2, l2Rel: l2.l2Rel, energy: en.energy, energyRel: en.energyRel,
        minAngle: quality.summary.minAngle, maxAspectRatio: quality.summary.maxAspectRatio,
        maxSkewness: quality.summary.maxSkewness, minSignedArea: jac.minSignedArea,
        pcgIterations: sol.diagnostics.iterations, pcgResidual: sol.diagnostics.relativeResidual,
        pcgConverged: sol.diagnostics.converged,
        symmetryInf: stiff.symmetryInf, diagonalPositive: stiff.diagonalPositive,
        rowSumMax: stiff.rowSumMax, spdMethod: stiff.cholesky.attempted ? 'cholesky+pcg' : 'pcg-witness',
        spdPass: stiff.spdPass, jacobiPass: jac.pass,
        mesh: mesh, values: sol.values, quality: quality, solution: sol
      };
    });
    for (var i = 0; i < rows.length; i++) {
      rows[i].slopeL2 = i === 0 ? null :
        Math.log(rows[i - 1].l2 / rows[i].l2) / Math.log(rows[i - 1].h / rows[i].h);
      rows[i].slopeEnergy = i === 0 ? null :
        Math.log(rows[i - 1].energy / rows[i].energy) / Math.log(rows[i - 1].h / rows[i].h);
    }
    var first = rows[0], last = rows[rows.length - 1];
    var slopes = {
      l2: Math.log(first.l2 / last.l2) / Math.log(first.h / last.h),
      energy: Math.log(first.energy / last.energy) / Math.log(first.h / last.h),
      pairwiseL2: rows.slice(1).map(function (r) { return r.slopeL2; }),
      pairwiseEnergy: rows.slice(1).map(function (r) { return r.slopeEnergy; })
    };
    /* Independent reproducibility witness: an identical re-solve of the
       finest mesh must reproduce the nodal field bit for bit. */
    var redo = solveProblem(problem, last.mesh);
    var maxDiff = 0;
    for (i = 0; i < last.values.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(redo.values[i] - last.values[i]));
    }
    var checks = {
      jacobian: { pass: rows.every(function (r) { return r.jacobiPass; }),
        minSignedArea: Math.min.apply(null, rows.map(function (r) { return r.minSignedArea; })) },
      stiffness: { pass: rows.every(function (r) { return r.symmetryInf < 1e-12 && r.spdPass; }),
        worstSymmetryInf: Math.max.apply(null, rows.map(function (r) { return r.symmetryInf; })),
        worstRowSum: Math.max.apply(null, rows.map(function (r) { return r.rowSumMax; })) },
      patchScalar: patchTest(rows[0].mesh),
      patchCST: cstPatchTest(),
      reproducibility: { maxDifference: maxDiff, pass: maxDiff === 0 },
      monotonicL2: rows.every(function (r, i) { return i === 0 || r.l2 < rows[i - 1].l2; }),
      monotonicEnergy: rows.every(function (r, i) { return i === 0 || r.energy < rows[i - 1].energy; }),
      converged: rows.every(function (r) { return r.pcgConverged; })
    };
    return { problem: listProblems().filter(function (p) { return p.key === problemKey; })[0],
      levelKeys: keys, rows: rows, slopes: slopes, checks: checks };
  }

  /* ------------------------------------------------------------------ */
  /* Deterministic checksummed reports                                   */
  /* ------------------------------------------------------------------ */

  function rowSummary(r) {
    return { level: r.key, label: r.label, n: r.n, nodes: r.nodes, elements: r.elements,
      boundaryNodes: r.boundaryNodes, h: r.h, hMean: r.hMean,
      l2: r.l2, l2Rel: r.l2Rel, energy: r.energy, energyRel: r.energyRel,
      slopeL2: r.slopeL2, slopeEnergy: r.slopeEnergy,
      minAngle: r.minAngle, maxAspectRatio: r.maxAspectRatio, maxSkewness: r.maxSkewness,
      minSignedArea: r.minSignedArea, pcgIterations: r.pcgIterations,
      pcgResidual: r.pcgResidual, pcgConverged: r.pcgConverged,
      symmetryInf: r.symmetryInf, diagonalPositive: r.diagonalPositive,
      rowSumMax: r.rowSumMax, spdMethod: r.spdMethod, spdPass: r.spdPass };
  }

  function digestScope() {
    return 'compact JSON of this report object without the integrity field';
  }

  /* The report is fully deterministic: no timestamps, no random ids, so a
     re-run of the same sweep rebuilds the same digest byte for byte. */
  function buildReport(sweep) {
    var report = {
      format: 'MeshLab FEM verification report v1.0.0',
      generator: 'meshlab fem-lab deterministic verification engine',
      determinism: 'no timestamps or random values; identical sweeps produce identical bytes',
      problem: { key: sweep.problem.key, name: sweep.problem.name, domain: sweep.problem.domain,
        pde: sweep.problem.pde, boundaryRule: sweep.problem.boundaryRule,
        expectL2: sweep.problem.expectL2, expectEnergy: sweep.problem.expectEnergy,
        note: sweep.problem.note },
      units: { length: 'm', field: 'u', flux: 'grad u', errorNorms: 'absolute and relative' },
      method: { element: 'P1 constant-gradient triangle', solver: 'Jacobi PCG, tolerance 1e-12',
        quadrature: '7-point degree-5 triangle rule', norms: 'L2 and H1 energy seminorm' },
      levels: sweep.levelKeys.slice(),
      rows: sweep.rows.map(rowSummary),
      slopes: { l2: sweep.slopes.l2, energy: sweep.slopes.energy,
        pairwiseL2: sweep.slopes.pairwiseL2, pairwiseEnergy: sweep.slopes.pairwiseEnergy },
      checks: {
        stiffnessSymmetry: { bound: '<1e-12', worst: sweep.checks.stiffness.worstSymmetryInf,
          pass: sweep.rows.every(function (r) { return r.symmetryInf < 1e-12; }) },
        laplaceNullSpace: { bound: '<1e-10', worstRowSum: sweep.checks.stiffness.worstRowSum,
          pass: sweep.checks.stiffness.worstRowSum < 1e-10 },
        spdWitness: { methods: sweep.rows.map(function (r) { return r.spdMethod; }),
          pass: sweep.checks.stiffness.pass },
        patchScalar: { bound: '<1e-10', residual: sweep.checks.patchScalar.maxError,
          pass: sweep.checks.patchScalar.pass },
        patchCST: { bound: '<1e-9', residual: sweep.checks.patchCST.residual,
          pass: sweep.checks.patchCST.pass },
        jacobian: { bound: 'signed area > 0 for every element',
          minSignedArea: sweep.checks.jacobian.minSignedArea, pass: sweep.checks.jacobian.pass },
        monotonicRefinement: { l2: sweep.checks.monotonicL2, energy: sweep.checks.monotonicEnergy,
          pass: sweep.checks.monotonicL2 && sweep.checks.monotonicEnergy },
        reproducibility: { bound: '0', maxDifference: sweep.checks.reproducibility.maxDifference,
          pass: sweep.checks.reproducibility.pass },
        pcgConverged: { pass: sweep.checks.converged }
      }
    };
    report.integrity = {
      algorithm: 'SHA-256',
      scope: digestScope(),
      classification: 'unkeyed tamper-detection digest; it detects edits but proves no authorship or authenticity',
      hash: M.sha256(JSON.stringify(report))
    };
    return report;
  }

  function verifyReport(report) {
    if (!report || typeof report !== 'object' || !report.integrity ||
        !/^[0-9a-f]{64}$/.test(String(report.integrity.hash))) {
      return { pass: false, reason: 'report has no well-formed SHA-256 integrity field' };
    }
    var clone = JSON.parse(JSON.stringify(report));
    var embedded = clone.integrity.hash;
    delete clone.integrity;
    var computed = M.sha256(JSON.stringify(clone));
    return { pass: computed === embedded, computed: computed, embedded: embedded,
      reason: computed === embedded ? 'digest matches the report content' : 'digest mismatch: the content was edited after the digest was stamped' };
  }

  function reportJson(report) {
    if (!report || !report.integrity) throw new Error('MeshLabLab: build a report first');
    return JSON.stringify(report, null, 2) + '\n';
  }

  function reportCsv(sweep) {
    var header = ['level', 'label', 'grid_n', 'nodes', 'triangles', 'boundary_nodes',
      'h_max_m', 'h_mean_m', 'l2_error', 'l2_relative', 'energy_error', 'energy_relative',
      'slope_l2', 'slope_energy', 'min_angle_deg', 'max_aspect_ratio', 'max_skewness',
      'min_signed_area_m2', 'pcg_iterations', 'pcg_relative_residual',
      'symmetry_inf_norm', 'spd_pass', 'jacobian_pass'];
    var rows = sweep.rows.map(function (r) {
      return [r.key, r.label, r.n, r.nodes, r.elements, r.boundaryNodes,
        r.h, r.hMean, r.l2, r.l2Rel, r.energy, r.energyRel,
        r.slopeL2 === null ? '' : r.slopeL2, r.slopeEnergy === null ? '' : r.slopeEnergy,
        r.minAngle, r.maxAspectRatio, r.maxSkewness, r.minSignedArea,
        r.pcgIterations, r.pcgResidual, r.symmetryInf,
        r.spdPass ? 'yes' : 'no', r.jacobiPass ? 'yes' : 'no'];
    });
    return M.toCsv(header, rows);
  }

  function reportMarkdown(report) {
    if (!report || !report.integrity) throw new Error('MeshLabLab: build a report first');
    var L = [];
    L.push('# MeshLab FEM verification report');
    L.push('');
    L.push('- Problem: ' + report.problem.name + ' (' + report.problem.key + ')');
    L.push('- PDE: ' + report.problem.pde);
    L.push('- Boundary rule: ' + report.problem.boundaryRule);
    L.push('- Element: ' + report.method.element + '; solver: ' + report.method.solver);
    L.push('- Determinism: ' + report.determinism);
    L.push('');
    L.push('| level | nodes | triangles | h (m) | L2 error | p(L2) | energy error | p(E) | min angle | max aspect | max skew |');
    L.push('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
    report.rows.forEach(function (r) {
      L.push('| ' + r.level + ' | ' + r.nodes + ' | ' + r.elements + ' | ' + fmtShort(r.h) +
        ' | ' + fmtShort(r.l2Rel) + ' | ' + (r.slopeL2 === null ? '-' : r.slopeL2.toFixed(3)) +
        ' | ' + fmtShort(r.energyRel) + ' | ' + (r.slopeEnergy === null ? '-' : r.slopeEnergy.toFixed(3)) +
        ' | ' + r.minAngle.toFixed(2) + ' | ' + r.maxAspectRatio.toFixed(3) + ' | ' + r.maxSkewness.toFixed(3) + ' |');
    });
    L.push('');
    L.push('Observed slopes first to last: p(L2) = ' + report.slopes.l2.toFixed(3) +
      ', p(E) = ' + report.slopes.energy.toFixed(3) + '.');
    L.push('');
    L.push('## Checks');
    L.push('');
    Object.keys(report.checks).forEach(function (key) {
      var c = report.checks[key];
      var val = c.worst !== undefined ? fmtShort(c.worst) :
        (c.residual !== undefined ? fmtShort(c.residual) :
        (c.worstRowSum !== undefined ? fmtShort(c.worstRowSum) :
        (c.maxDifference !== undefined ? fmtShort(c.maxDifference) :
        (c.minSignedArea !== undefined ? fmtShort(c.minSignedArea) : ''))));
      L.push('- ' + key + ': ' + (c.pass ? 'PASS' : 'FAIL') + (val ? ' (' + val + ')' : ''));
    });
    L.push('');
    L.push('## Integrity');
    L.push('');
    L.push('- ' + report.integrity.algorithm + ' (' + report.integrity.scope + ')');
    L.push('- ' + report.integrity.hash);
    L.push('- ' + report.integrity.classification);
    L.push('');
    return L.join('\n');
  }

  function reportVtk(sweep, report) {
    var last = sweep.rows[sweep.rows.length - 1];
    var problem = PROBLEMS[sweep.problem.key];
    var absErr = last.mesh.nodes.map(function (n, i) {
      return Math.abs(last.values[i] - problem.exact(n.x, n.y, last.mesh));
    });
    var title = 'MeshLab convergence sweep ' + sweep.problem.key +
      (report && report.integrity ? ' sha256:' + report.integrity.hash.slice(0, 16) : '');
    return Field.exportVtk(last.mesh, { title: title,
      pointScalars: [
        { name: 'u_h', values: last.values.slice() },
        { name: 'abs_error', values: absErr }],
      cellScalars: [
        { name: 'min_angle_deg', values: last.quality.elements.map(function (e) { return e.minAngle; }) },
        { name: 'area', values: last.quality.elements.map(function (e) { return e.area; }) }] });
  }

  /* ------------------------------------------------------------------ */
  /* Strict URL-hash bookmark codec (#ml=)                               */
  /* ------------------------------------------------------------------ */

  var BOOKMARK_KEYS = {
    p: { type: 'enum', values: null },
    v: { type: 'enum', values: ['force', 'stress', 'deformed', 'modes'] },
    l: { type: 'number', min: 0, max: 5 },
    s: { type: 'number', min: 1, max: 500 },
    r: { type: 'number', min: 0.5, max: 3 },
    gh: { type: 'flag' }, rx: { type: 'flag' }, g: { type: 'flag' },
    f: { type: 'enum', values: ['all', 'tension', 'compression', 'critical'] },
    t: { type: 'enum', values: ['dark', 'light'] },
    m: { type: 'number', min: 0, max: 9, integer: true },
    ph: { type: 'number', min: 0, max: 360 }
  };

  function plainDecimal(v) {
    if (!Number.isFinite(v)) return String(v);
    if (Object.is(v, -0)) return '0';
    var s = String(v);
    if (!/[eE]/.test(s)) return s;
    var parts = s.toLowerCase().split('e');
    var coeff = parts[0], exp = Number(parts[1]);
    var neg = coeff.charAt(0) === '-';
    if (neg) coeff = coeff.slice(1);
    var bits = coeff.split('.');
    var digits = bits.join('');
    var point = bits[0].length + exp;
    var out;
    if (point <= 0) out = '0.' + '0'.repeat(-point) + digits;
    else if (point >= digits.length) out = digits + '0'.repeat(point - digits.length);
    else out = digits.slice(0, point) + '.' + digits.slice(point);
    out = out.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
    return (neg ? '-' : '') + out;
  }

  function encodeBookmark(state) {
    var pairs = [];
    ['p', 'v', 'l', 's', 'r', 'gh', 'rx', 'g', 'f', 't', 'm', 'ph'].forEach(function (k) {
      var v = state[k];
      if (v === undefined || v === null) return;
      if (BOOKMARK_KEYS[k].type === 'flag') { pairs.push(k + '=' + (v ? '1' : '0')); return; }
      if (BOOKMARK_KEYS[k].type === 'number' && typeof v === 'number' && Number.isFinite(v)) {
        pairs.push(k + '=' + plainDecimal(v));
        return;
      }
      pairs.push(k + '=' + String(v));
    });
    return 'ml.1.' + pairs.join('&');
  }

  function encodeBookmarkHash(state) { return '#ml=' + encodeBookmark(state); }

  /* Strict decoder: any malformed token, unknown key, duplicate key, bad
     enum, non-finite or out-of-range number rejects the whole hash. */
  function decodeBookmark(text, presetKeys) {
    if (typeof text !== 'string') return null;
    var raw = text.replace(/^#\??/, '');
    if (raw.indexOf('ml=') === 0) raw = raw.slice(3);
    if (raw.indexOf('ml.') !== 0) return null;
    var body = raw.slice(3);
    var dot = body.indexOf('.');
    if (dot < 0) return null;
    if (body.slice(0, dot) !== '1') return null;
    var pairs = body.slice(dot + 1).split('&');
    var out = {}, seen = {};
    var presets = presetKeys || (M.getPresets ? M.getPresets().map(function (p) { return p.key; }) : []);
    for (var i = 0; i < pairs.length; i++) {
      var eq = pairs[i].indexOf('=');
      if (eq <= 0) return null;
      var k = pairs[i].slice(0, eq), v = pairs[i].slice(eq + 1);
      var spec = BOOKMARK_KEYS[k];
      if (!spec || seen[k] || v === '') return null;
      seen[k] = true;
      if (spec.type === 'flag') {
        if (v !== '0' && v !== '1') return null;
        out[k] = v === '1';
      } else if (spec.type === 'enum') {
        var allowed = k === 'p' ? presets : spec.values;
        if (allowed.indexOf(v) === -1) return null;
        out[k] = v;
      } else {
        if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(v)) return null;
        var num = Number(v);
        if (!Number.isFinite(num)) return null;
        if (spec.integer && !Number.isInteger(num)) return null;
        if (num < spec.min || num > spec.max) return null;
        out[k] = num;
      }
    }
    return Object.keys(out).length ? out : null;
  }

  /* ------------------------------------------------------------------ */
  /* Formatting and the in-page self-test battery                        */
  /* ------------------------------------------------------------------ */

  function fmtShort(v) {
    if (v === null || v === undefined || !Number.isFinite(v)) return '-';
    var a = Math.abs(v);
    if (a !== 0 && (a >= 1e5 || a < 1e-3)) return v.toExponential(3);
    return Number(v.toPrecision(4)).toString();
  }

  function runSelfTests() {
    var out = [];
    function rec(id, name, fn) {
      var item = { id: id, name: name };
      try {
        var r = fn();
        item.pass = !!r.pass;
        item.detail = r.detail;
        item.value = r.value;
      } catch (e) {
        item.pass = false;
        item.detail = 'threw: ' + e.message;
      }
      out.push(item);
    }
    var KATS = [
      ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
      ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
      ['The quick brown fox jumps over the lazy dog',
        'd7a8fbb307d7809469ca9abcb0082e4f8d5651e46d3cdb762d02d0bf37c9e592'],
      ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
        '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1']
    ];
    KATS.forEach(function (pair, i) {
      rec('st-0' + (i + 1), 'SHA-256 FIPS 180-4 known-answer ' + (i + 1), function () {
        var got = M.sha256(pair[0]);
        return { pass: got === pair[1], detail: got.slice(0, 16) + '...', value: got };
      });
    });
    var rect = Field.generateFieldMesh(6, 4, 1, 1);
    var stiff = stiffnessChecks(rect, 1);
    rec('st-05', 'Scalar stiffness symmetry ||K - K^T||inf < 1e-12', function () {
      return { pass: stiff.symmetryPass, detail: 'measured ' + fmtShort(stiff.symmetryInf), value: stiff.symmetryInf };
    });
    var annulus = Field.generateDomainMesh({ type: 'annulus', nx: 12, ny: 12, width: 2, height: 2, ratio: 0.35 });
    var stiffA = stiffnessChecks(annulus, 1);
    rec('st-06', 'Scalar stiffness symmetry on the annulus domain', function () {
      return { pass: stiffA.symmetryPass, detail: 'measured ' + fmtShort(stiffA.symmetryInf), value: stiffA.symmetryInf };
    });
    var cstK = cstStiffnessChecks();
    rec('st-07', 'CST stiffness symmetry ||K - K^T||inf < 1e-12', function () {
      return { pass: cstK.symmetryPass, detail: 'measured ' + fmtShort(cstK.symmetryInf) + ' over ' + cstK.dofs + ' dofs', value: cstK.symmetryInf };
    });
    rec('st-08', 'Positive diagonal and Laplace null space |K*1|inf ~ 0', function () {
      return { pass: stiff.diagonalPositive && stiff.laplaceNullSpace,
        detail: 'min diagonal ' + fmtShort(stiff.minDiagonal) + ', worst row sum ' + fmtShort(stiff.rowSumMax),
        value: stiff.rowSumMax };
    });
    rec('st-09', 'SPD witness: Cholesky factorization of the reduced system', function () {
      var c = stiff.cholesky;
      return { pass: !!(c.attempted && c.spd), detail: c.attempted ? 'min pivot ' + fmtShort(c.minPivot) : 'not attempted', value: c.minPivot };
    });
    rec('st-10', 'SPD witness: PCG curvature probe converges', function () {
      var w = stiff.pcgWitness;
      return { pass: !!(w.attempted && w.spd), detail: 'converged in ' + w.iterations + ' iterations to ' + fmtShort(w.relativeResidual), value: w.relativeResidual };
    });
    [['rect', rect], ['L domain', Field.generateDomainMesh({ type: 'l', nx: 8, ny: 8, width: 2, height: 2 })],
      ['annulus', annulus]].forEach(function (pair, i) {
      rec('st-1' + (i + 1), 'Irons linear patch-test residual < 1e-10 (' + pair[0] + ')', function () {
        var r = patchTest(pair[1]);
        return { pass: r.pass, detail: 'residual ' + fmtShort(r.maxError) + ' over ' + r.freeDofs + ' free dofs', value: r.maxError };
      });
    });
    rec('st-14', 'CST constant-stress patch test residual < 1e-9', function () {
      var r = cstPatchTest();
      return { pass: r.pass, detail: 'residual ' + fmtShort(r.residual) + ' over ' + r.elements + ' elements', value: r.residual };
    });
    var miniSweep = runSweep('mms-sine', 'quick');
    rec('st-15', 'h-refinement L2 error strictly decreases', function () {
      var r = miniSweep.checks.monotonicL2;
      return { pass: r, detail: miniSweep.rows.map(function (x) { return fmtShort(x.l2Rel); }).join(' -> '), value: miniSweep.slopes.l2 };
    });
    rec('st-16', 'h-refinement energy norm strictly decreases', function () {
      var r = miniSweep.checks.monotonicEnergy;
      return { pass: r, detail: miniSweep.rows.map(function (x) { return fmtShort(x.energyRel); }).join(' -> '), value: miniSweep.slopes.energy };
    });
    rec('st-17', 'Positive element area (Jacobian) on every sweep mesh', function () {
      var worst = Math.min.apply(null, miniSweep.rows.map(function (x) { return x.minSignedArea; }));
      return { pass: miniSweep.checks.jacobian.pass, detail: 'min signed area ' + fmtShort(worst), value: worst };
    });
    rec('st-18', 'CSV export escapes spreadsheet formula injection', function () {
      var ok = M.csvEscape('=cmd|evil') === "'=cmd|evil" && M.csvEscape(' +1+1') === "' +1+1" &&
        M.csvEscape('a,b') === '"a,b"' && !/[,\r\n][=@]/.test(reportCsv(miniSweep));
      return { pass: ok, detail: "cell '=cmd|evil' -> \"'\" prefixed; no raw formula cells" };
    });
    var rep = buildReport(miniSweep);
    rec('st-19', 'Report digest is deterministic across identical rebuilds', function () {
      var rep2 = buildReport(miniSweep);
      return { pass: rep.integrity.hash === rep2.integrity.hash, detail: rep.integrity.hash.slice(0, 16) + '...', value: rep.integrity.hash };
    });
    rec('st-20', 'Tamper detection flips the verification verdict', function () {
      var clean = verifyReport(rep);
      var mutated = JSON.parse(JSON.stringify(rep));
      mutated.rows[0].l2Rel = mutated.rows[0].l2Rel * 2;
      var dirty = verifyReport(mutated);
      return { pass: clean.pass === true && dirty.pass === false,
        detail: dirty.computed ? dirty.computed.slice(0, 16) + '... vs embedded ' + dirty.embedded.slice(0, 16) + '...' : 'no digest' };
    });
    rec('st-21', 'Strict bookmark codec round-trips the live state', function () {
      var state = { p: 'crane', v: 'deformed', l: 2.5, s: 200, r: 1.5, gh: true, rx: false, g: true, f: 'tension', t: 'light', m: 3, ph: 45 };
      var enc = encodeBookmark(state);
      var dec = decodeBookmark('#ml=' + enc);
      var same = JSON.stringify(dec) === JSON.stringify(state);
      return { pass: same && decodeBookmark('#ml=' + enc + '&bogus=1') === null &&
        decodeBookmark('#rx=1') === null, detail: enc };
    });
    rec('st-22', 'Observed L2 slope sits in the expected band [1.6, 2.5]', function () {
      var p = miniSweep.slopes.l2;
      return { pass: p >= 1.6 && p <= 2.5, detail: 'p(L2) = ' + p.toFixed(3) + ', p(E) = ' + miniSweep.slopes.energy.toFixed(3), value: p };
    });
    var passed = out.filter(function (t) { return t.pass; }).length;
    return { tests: out, passed: passed, failed: out.length - passed, total: out.length,
      allPass: passed === out.length };
  }

  return {
    version: '1.0.0',
    QUAD: QUAD, LEVELS: LEVELS, LEVEL_SETS: LEVEL_SETS, PROBLEMS: PROBLEMS,
    listProblems: listProblems, levelFor: levelFor,
    triGrad: triGrad, meshSize: meshSize, elementQuality: elementQuality,
    qualityHistogram: qualityHistogram, QUALITY_BINS: QUALITY_BINS, histogram: histogram,
    jacobianCheck: jacobianCheck, assembleScalar: assembleScalar,
    boundarySetOf: boundarySetOf, symmetryInfNorm: symmetryInfNorm,
    denseSymmetryInfNorm: denseSymmetryInfNorm, reducedRows: reducedRows,
    choleskySPD: choleskySPD, pcgSpdWitness: pcgSpdWitness,
    stiffnessChecks: stiffnessChecks, cstStiffnessChecks: cstStiffnessChecks,
    l2Error: l2Error, energyError: energyError, quadPoint: quadPoint,
    patchTest: patchTest, cstPatchTest: cstPatchTest,
    solveProblem: solveProblem, runSweep: runSweep, rowSummary: rowSummary,
    buildReport: buildReport, verifyReport: verifyReport,
    reportJson: reportJson, reportCsv: reportCsv, reportMarkdown: reportMarkdown,
    reportVtk: reportVtk, encodeBookmark: encodeBookmark,
    encodeBookmarkHash: encodeBookmarkHash, decodeBookmark: decodeBookmark,
    BOOKMARK_KEYS: BOOKMARK_KEYS, fmtShort: fmtShort, runSelfTests: runSelfTests
  };
});
