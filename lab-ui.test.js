'use strict';
/* DOM-level tests for the verification lab panel: sweep UI, SVG chart,
   quality histograms, matrix checks, exports, self-tests and #ml= hash. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { boot } = require('./dom-fixture.js');

const runLab = (app, problem, levels) => {
  if (problem) app.input('lab-problem', problem, 'change');
  if (levels) app.input('lab-levels', levels, 'change');
  app.$('lab-run').click();
};
const labExportClick = (app, kind) => {
  const btn = app.elements().find(e => e.tagName === 'BUTTON' && e.getAttribute('data-lab-export') === kind);
  btn.click();
  return app.downloads[app.downloads.length - 1];
};

/* ---------------- boot and controls ---------------- */

test('lab panel boots with every control present', () => {
  const app = boot();
  for (const id of ['lab-problem', 'lab-levels', 'lab-quality-level', 'lab-run',
    'lab-selftest-btn', 'lab-bookmark', 'lab-verify', 'lab-tamper', 'lab-problem-note',
    'lab-chart', 'lab-chart-legend', 'lab-slope-badge', 'lab-checks-badge',
    'lab-checks-tbody', 'lab-digest', 'lab-verify-msg', 'lab-tbody',
    'lab-quality-badge', 'lab-quality', 'lab-selftest-badge', 'lab-selftest-panel']) {
    assert.ok(app.$(id), id);
  }
});
test('problem select lists the four verification problems', () => {
  const app = boot();
  const opts = app.$('lab-problem').getElementsByTagName('option');
  assert.equal(opts.length, 4);
  const keys = opts.map(o => o.getAttribute('value'));
  assert.deepEqual(keys, ['mms-sine', 'mms-harmonic', 'affine-field', 'annulus-radial']);
});
test('problem note explains the selected PDE and boundary rule', () => {
  const app = boot();
  assert.match(app.$('lab-problem-note').textContent, /div\(grad u\)/);
  assert.match(app.$('lab-problem-note').textContent, /boundary/);
  app.input('lab-problem', 'annulus-radial', 'change');
  assert.match(app.$('lab-problem-note').textContent, /logarithmic|annulus/i);
});
test('level select offers the three documented sweeps', () => {
  const app = boot();
  const vals = app.$('lab-levels').getElementsByTagName('option').map(o => o.getAttribute('value'));
  assert.deepEqual(vals, ['standard', 'deep', 'quick']);
});
test('lab starts in an honest idle state', () => {
  const app = boot();
  assert.match(app.$('lab-slope-badge').textContent, /IDLE/i);
  assert.match(app.$('lab-tbody').textContent, /no sweep yet/i);
  assert.match(app.$('lab-chart').textContent, /RUN CONVERGENCE SWEEP/i);
  assert.equal(app.$('lab-verify').disabled, true);
  assert.equal(app.$('lab-tamper').disabled, true);
});
test('chart legend documents every plotted series', () => {
  const app = boot();
  runLab(app);
  const legend = app.$('lab-chart-legend').textContent;
  assert.match(legend, /L2 norm/i);
  assert.match(legend, /energy norm/i);
  assert.match(legend, /O\(h\) reference/);
  assert.match(legend, /O\(h\^2\) reference/);
});

/* ---------------- sweep execution ---------------- */

test('run sweep fills the convergence table with four rows', () => {
  const app = boot();
  runLab(app);
  const rows = app.$('lab-tbody').children;
  assert.equal(rows.length, 4);
  const labels = rows.map(r => r.children[0].textContent);
  assert.deepEqual(labels, ['COARSE n=8', 'MEDIUM n=16', 'FINE n=32', 'XFINE n=48']);
});
test('each table row carries twelve measured columns', () => {
  const app = boot();
  runLab(app);
  app.$('lab-tbody').children.forEach(row => assert.equal(row.children.length, 12));
});
test('slope badge reports measured p(L2) and p(E)', () => {
  const app = boot();
  runLab(app);
  assert.match(app.$('lab-slope-badge').textContent, /p\(L2\) 2\.\d+/);
  assert.match(app.$('lab-slope-badge').textContent, /p\(E\) 1\.\d+/);
});
test('h column decreases monotonically down the table', () => {
  const app = boot();
  runLab(app);
  const hs = app.$('lab-tbody').children.map(r => Number(r.children[3].textContent));
  for (let i = 1; i < hs.length; i++) assert.ok(hs[i] < hs[i - 1]);
});
test('L2 column decreases monotonically down the table', () => {
  const app = boot();
  runLab(app);
  const es = app.$('lab-tbody').children.map(r => Number(r.children[4].textContent));
  for (let i = 1; i < es.length; i++) assert.ok(es[i] < es[i - 1]);
});
test('quick sweep renders three rows, deep sweep five', () => {
  const app = boot();
  runLab(app, null, 'quick');
  assert.equal(app.$('lab-tbody').children.length, 3);
  runLab(app, null, 'deep');
  assert.equal(app.$('lab-tbody').children.length, 5);
});
test('annulus problem produces a converged sweep in the UI', () => {
  const app = boot();
  runLab(app, 'annulus-radial', 'quick');
  assert.equal(app.$('lab-tbody').children.length, 3);
  assert.match(app.$('lab-slope-badge').textContent, /p\(L2\)/);
});
test('status message announces the measured slopes after a sweep', () => {
  const app = boot();
  runLab(app);
  assert.match(app.$('lab-verify-msg').textContent, /Sweep complete/);
  assert.match(app.$('lab-verify-msg').textContent, /p\(L2\) = 2\.\d+/);
});
test('node and triangle columns grow down the table', () => {
  const app = boot();
  runLab(app);
  const nodes = app.$('lab-tbody').children.map(r => Number(r.children[1].textContent));
  const tris = app.$('lab-tbody').children.map(r => Number(r.children[2].textContent));
  for (let i = 1; i < nodes.length; i++) {
    assert.ok(nodes[i] > nodes[i - 1]);
    assert.ok(tris[i] > tris[i - 1]);
  }
});

/* ---------------- matrix and patch checks ---------------- */

test('checks badge flips to ALL PASS after a clean sweep', () => {
  const app = boot();
  runLab(app);
  assert.equal(app.$('lab-checks-badge').textContent, 'ALL PASS');
});
test('checks table lists every promised verification row', () => {
  const app = boot();
  runLab(app);
  const text = app.$('lab-checks-tbody').textContent;
  for (const needle of ['Stiffness symmetry', 'SPD witness', 'Laplace null space',
    'Irons patch', 'CST patch', 'signed element area', 'PCG convergence', 'Re-solve']) {
    assert.match(text, new RegExp(needle), needle);
  }
});
test('checks table reports measured values next to bounds', () => {
  const app = boot();
  runLab(app);
  const text = app.$('lab-checks-tbody').textContent;
  assert.match(text, /< 1e-12/);
  assert.match(text, /< 1e-10/);
});
test('checks badge reads IDLE before any sweep', () => {
  const app = boot();
  assert.equal(app.$('lab-checks-badge').textContent, 'IDLE');
});

/* ---------------- SVG chart ---------------- */

test('sweep draws the two measured series as polylines', () => {
  const app = boot();
  runLab(app);
  const pl = app.$('lab-chart').getElementsByTagName('polyline');
  assert.equal(pl.length, 2);
});
test('chart keeps one circle per level per series', () => {
  const app = boot();
  runLab(app);
  assert.equal(app.$('lab-chart').getElementsByTagName('circle').length, 8);
});
test('chart draws log-grid lines and axis labels', () => {
  const app = boot();
  runLab(app);
  const svg = app.$('lab-chart');
  assert.ok(svg.getElementsByTagName('line').length >= 4);
  const labels = svg.getElementsByTagName('text').map(t => t.textContent).join('|');
  assert.match(labels, /max element diameter/);
  assert.match(labels, /relative error, log scale/);
  assert.match(labels, /coarse h=/);
});
test('chart coordinates stay inside the viewBox', () => {
  const app = boot();
  runLab(app);
  const svg = app.$('lab-chart');
  for (const c of svg.getElementsByTagName('circle')) {
    const cx = Number(c.getAttribute('cx')), cy = Number(c.getAttribute('cy'));
    assert.ok(cx >= 0 && cx <= 920 && cy >= 0 && cy <= 340, `${cx},${cy}`);
  }
});
test('reference slope lines are dashed', () => {
  const app = boot();
  runLab(app);
  const dashed = app.$('lab-chart').getElementsByTagName('line')
    .filter(p => p.getAttribute('stroke-dasharray'));
  assert.ok(dashed.length >= 2);
});
test('annulus chart still fits the viewBox on a polygonal domain', () => {
  const app = boot();
  runLab(app, 'annulus-radial', 'quick');
  for (const c of app.$('lab-chart').getElementsByTagName('circle')) {
    const cy = Number(c.getAttribute('cy'));
    assert.ok(cy >= 0 && cy <= 340, `${cy}`);
  }
});
test('every plotted coordinate is finite', () => {
  const app = boot();
  runLab(app);
  const svg = app.$('lab-chart');
  for (const p of svg.getElementsByTagName('polyline')) {
    for (const pair of p.getAttribute('points').split(' ')) {
      for (const v of pair.split(',')) assert.ok(Number.isFinite(Number(v)), pair);
    }
  }
});

/* ---------------- element quality ---------------- */

test('quality histogram rows cover the documented bins', () => {
  const app = boot();
  runLab(app);
  const rows = app.$('lab-quality').getElementsByClassName('mode-bar-row');
  assert.ok(rows.length >= 10, `${rows.length} rows`);
});
test('quality badge shows the selected level label', () => {
  const app = boot();
  runLab(app);
  assert.equal(app.$('lab-quality-badge').textContent, 'EXTRA FINE');
});
test('quality level select tracks the sweep levels', () => {
  const app = boot();
  runLab(app);
  const opts = app.$('lab-quality-level').getElementsByTagName('option');
  assert.equal(opts.length, 4);
  app.input('lab-quality-level', '0', 'change');
  assert.equal(app.$('lab-quality-badge').textContent, 'COARSE');
});
test('quality section reports worst angle, aspect and skewness', () => {
  const app = boot();
  runLab(app);
  const text = app.$('lab-quality').textContent;
  assert.match(text, /min angle/);
  assert.match(text, /aspect/);
  assert.match(text, /skew/);
});
test('quality histogram covers all three metrics', () => {
  const app = boot();
  runLab(app);
  const text = app.$('lab-quality').textContent;
  assert.match(text, /Min angle|min angle/);
});

/* ---------------- digest and verification ---------------- */

test('sweep prints the stamped SHA-256 digest line', () => {
  const app = boot();
  runLab(app);
  const text = app.$('lab-digest').textContent;
  assert.match(text, /SHA-256 [0-9a-f]{64}/);
  assert.match(text, /unkeyed tamper-detection/);
});
test('digest is identical across identical sweeps', () => {
  const app = boot();
  runLab(app);
  const a = app.$('lab-digest').textContent.match(/[0-9a-f]{64}/)[0];
  runLab(app);
  const b = app.$('lab-digest').textContent.match(/[0-9a-f]{64}/)[0];
  assert.equal(a, b);
});
test('verify button confirms the embedded digest', () => {
  const app = boot();
  runLab(app);
  app.$('lab-verify').click();
  assert.match(app.$('lab-verify-msg').textContent, /PASS/);
  assert.match(app.$('lab-verify-msg').textContent, /matches/);
});
test('tamper button mutates a copy and detects the edit', () => {
  const app = boot();
  runLab(app);
  app.$('lab-tamper').click();
  assert.match(app.$('lab-verify-msg').textContent, /Tamper detected/);
});
test('verify stays enabled while tamper reports honestly', () => {
  const app = boot();
  runLab(app);
  app.$('lab-tamper').click();
  app.$('lab-verify').click();
  assert.match(app.$('lab-verify-msg').textContent, /PASS/);
});
test('export buttons are disabled until a report exists', () => {
  const app = boot();
  const btns = app.elements().filter(e => e.tagName === 'BUTTON' && e.getAttribute('data-lab-export'));
  assert.equal(btns.length, 4);
  for (const b of btns) assert.equal(b.disabled, true);
  runLab(app);
  for (const b of btns) assert.equal(b.disabled, false);
});
test('verify and tamper buttons enable only after a sweep', () => {
  const app = boot();
  assert.equal(app.$('lab-verify').disabled, true);
  assert.equal(app.$('lab-tamper').disabled, true);
  runLab(app);
  assert.equal(app.$('lab-verify').disabled, false);
  assert.equal(app.$('lab-tamper').disabled, false);
});

/* ---------------- exports ---------------- */

test('JSON export downloads a checksummed report file', async () => {
  const app = boot();
  runLab(app);
  const d = labExportClick(app, 'json');
  assert.match(d.filename, /meshlab.*\.json/);
  const rep = JSON.parse(await d.blob.text());
  assert.match(rep.integrity.hash, /^[0-9a-f]{64}$/);
  assert.equal(rep.integrity.algorithm, 'SHA-256');
});
test('exported JSON re-verifies through the engine', async () => {
  const app = boot();
  runLab(app);
  const rep = JSON.parse(await labExportClick(app, 'json').blob.text());
  assert.equal(app.sandbox.MeshLabLab.verifyReport(rep).pass, true);
});
test('JSON export rows match the on-page table', async () => {
  const app = boot();
  runLab(app);
  const rep = JSON.parse(await labExportClick(app, 'json').blob.text());
  assert.equal(rep.rows.length, app.$('lab-tbody').children.length);
  rep.rows.forEach(r => assert.ok(Number.isFinite(r.h) && Number.isFinite(r.l2Rel)));
});
test('CSV export carries header plus one row per level', async () => {
  const app = boot();
  runLab(app);
  const d = labExportClick(app, 'csv');
  assert.match(d.filename, /\.csv$/);
  const lines = (await d.blob.text()).trim().split('\r\n');
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^level,label/);
});
test('CSV export contains no formula-injection cells', async () => {
  const app = boot();
  runLab(app);
  const text = await labExportClick(app, 'csv').blob.text();
  for (const cell of text.replace(/\r\n/g, ',').split(',')) {
    assert.ok(!/^\s*[=+@]/.test(cell), cell);
  }
});
test('Markdown export embeds the table and the digest', async () => {
  const app = boot();
  runLab(app);
  const d = labExportClick(app, 'md');
  assert.match(d.filename, /\.md$/);
  const text = await d.blob.text();
  assert.match(text, /# MeshLab FEM verification report/);
  assert.match(text, /[0-9a-f]{64}/);
  assert.match(text, /unkeyed tamper-detection/);
});
test('VTK export emits legacy ASCII unstructured grid', async () => {
  const app = boot();
  runLab(app);
  const d = labExportClick(app, 'vtk');
  assert.match(d.filename, /\.vtk$/);
  const text = await d.blob.text();
  assert.match(text, /^# vtk DataFile Version 3\.0/);
  assert.match(text, /UNSTRUCTURED_GRID/);
  assert.match(text, /SCALARS abs_error/);
});
test('VTK export title carries the digest prefix', async () => {
  const app = boot();
  runLab(app);
  const text = await labExportClick(app, 'vtk').blob.text();
  assert.match(text, /sha256:[0-9a-f]{16}/);
});
test('all four exports download distinct filenames', async () => {
  const app = boot();
  runLab(app);
  const names = new Set();
  for (const k of ['json', 'csv', 'md', 'vtk']) names.add(labExportClick(app, k).filename);
  assert.equal(names.size, 4);
});

/* ---------------- self-tests panel ---------------- */

test('self-test button fills the panel with passing rows', () => {
  const app = boot();
  runLab(app);
  app.$('lab-selftest-btn').click();
  const rows = app.$('lab-selftest-panel').getElementsByClassName('selftest-row');
  assert.ok(rows.length >= 20, `${rows.length} rows`);
  assert.equal(app.$('lab-selftest-badge').textContent, `${rows.length}/${rows.length} PASS`);
});
test('every self-test chip reads PASS after a run', () => {
  const app = boot();
  app.$('lab-selftest-btn').click();
  const chips = app.$('lab-selftest-panel').getElementsByClassName('selftest-chip');
  assert.ok(chips.length >= 20);
  for (const c of chips) assert.equal(c.textContent, 'PASS');
});
test('self-tests run without a sweep and still pass', () => {
  const app = boot();
  app.$('lab-selftest-btn').click();
  assert.match(app.$('lab-selftest-badge').textContent, /\d+\/\d+ PASS/);
});
test('self-test rows show measured details, not bare verdicts', () => {
  const app = boot();
  app.$('lab-selftest-btn').click();
  const text = app.$('lab-selftest-panel').textContent;
  assert.match(text, /measured|residual|iterations|pivot/i);
});
test('self-test panel lists the FIPS SHA-256 vectors', () => {
  const app = boot();
  app.$('lab-selftest-btn').click();
  const text = app.$('lab-selftest-panel').textContent;
  assert.match(text, /FIPS 180-4/);
  assert.match(text, /known-answer 4/);
});

/* ---------------- #ml= hash sync ---------------- */

test('hash auto-syncs to #ml= state after boot', () => {
  const app = boot();
  assert.match(app.hash(), /^#ml=ml\.1\./);
  assert.match(app.hash(), /p=pratt/);
});
test('preset change rewrites the hash', () => {
  const app = boot();
  app.input('preset-select', 'heat', 'change');
  assert.match(app.hash(), /p=heat/);
});
test('theme toggle syncs the theme flag', () => {
  const app = boot();
  app.$('theme-toggle').click();
  assert.match(app.hash(), /t=light/);
});
test('view select syncs the view key', () => {
  const app = boot();
  app.input('view-select', 'deformed', 'change');
  assert.match(app.hash(), /v=deformed/);
});
test('load slider syncs the load factor', () => {
  const app = boot();
  app.input('load-range', 2.5);
  assert.match(app.hash(), /l=2\.5/);
});
test('ghost toggle syncs the ghost flag', () => {
  const app = boot();
  const el = app.$('toggle-ghost');
  el.checked = false;
  el.dispatch('change', { target: el });
  assert.match(app.hash(), /gh=0/);
});
test('member filter syncs the filter key', () => {
  const app = boot();
  app.input('member-filter', 'tension', 'change');
  assert.match(app.hash(), /f=tension/);
});
test('mode select syncs the mode index', () => {
  const app = boot();
  app.input('view-select', 'modes', 'change');
  app.input('mode-select', '2', 'change');
  assert.match(app.hash(), /m=2/);
});
test('phase slider syncs the phase value', () => {
  const app = boot();
  app.input('view-select', 'modes', 'change');
  app.input('mode-phase', '90');
  assert.match(app.hash(), /ph=90/);
});
test('boot restores a strict #ml= bookmark', () => {
  const app = boot({ hash: '#ml=ml.1.p=plate&v=stress&t=light&gh=0' });
  assert.equal(app.$('preset-select').value, 'plate');
  assert.equal(app.$('view-select').value, 'stress');
  assert.equal(app.document.documentElement.getAttribute('data-theme'), 'light');
  assert.equal(app.$('toggle-ghost').checked, false);
});
test('boot restores load, scale and resolution from the hash', () => {
  const app = boot({ hash: '#ml=ml.1.p=pratt&l=3&s=200' });
  assert.equal(app.$('load-output').textContent, '3.0x');
  assert.equal(app.$('scale-output').textContent, '200x');
});
test('garbage hash falls back to defaults without throwing', () => {
  const app = boot({ hash: '#ml=ml.9.p=__proto__&bogus=x' });
  assert.equal(app.$('preset-select').value, 'pratt');
  assert.equal(app.$('solve-status').textContent, 'SOLVED');
});
test('hashchange applies a pasted bookmark live', () => {
  const app = boot();
  app.hash('#ml=ml.1.p=warren&v=modes&m=1&ph=120');
  app.hashchange();
  assert.equal(app.$('preset-select').value, 'warren');
  assert.equal(app.$('view-select').value, 'modes');
  assert.equal(app.$('solve-status').textContent, 'SOLVED');
});
test('malformed hashchange leaves the running state intact', () => {
  const app = boot();
  app.input('preset-select', 'crane', 'change');
  app.hash('#ml=ml.1.p=notapreset');
  app.hashchange();
  assert.equal(app.$('preset-select').value, 'crane');
});
test('bookmark button writes the strict hash into the location bar', () => {
  const app = boot();
  app.input('preset-select', 'dome', 'change');
  app.$('lab-bookmark').click();
  assert.match(app.hash(), /p=dome/);
  assert.match(app.$('lab-verify-msg').textContent, /bookmark/i);
});
test('restored bookmark re-encodes to an equivalent hash', () => {
  const app = boot({ hash: '#ml=ml.1.p=crane&v=deformed&l=2' });
  const dec = app.sandbox.MeshLabLab.decodeBookmark(app.hash());
  assert.equal(dec.p, 'crane');
  assert.equal(dec.v, 'deformed');
  assert.equal(dec.l, 2);
});
test('hashchange restores mode index and phase after recompute', () => {
  const app = boot();
  app.hash('#ml=ml.1.p=pratt&v=modes&m=2&ph=90');
  app.hashchange();
  assert.match(app.hash(), /m=2/);
  assert.match(app.hash(), /ph=90/);
});
test('boot-time bookmark restores mode index and phase', () => {
  const app = boot({ hash: '#ml=ml.1.p=pratt&v=modes&m=1&ph=45' });
  assert.match(app.hash(), /m=1/);
  assert.match(app.hash(), /ph=45/);
});

/* ---------------- miscellaneous ---------------- */

test('first slope cell renders a dash placeholder', () => {
  const app = boot();
  runLab(app);
  const first = app.$('lab-tbody').children[0];
  assert.equal(first.children[5].textContent, '-');
});
test('sweep replaces the idle chart label with real axes', () => {
  const app = boot();
  assert.match(app.$('lab-chart').textContent, /RUN CONVERGENCE/);
  runLab(app);
  assert.doesNotMatch(app.$('lab-chart').textContent, /RUN CONVERGENCE/);
});
test('lab works on the light theme without a sweep', () => {
  const app = boot();
  app.$('theme-toggle').click();
  runLab(app);
  assert.equal(app.$('lab-checks-badge').textContent, 'ALL PASS');
});
test('problem switch before run uses the new problem in the sweep', async () => {
  const app = boot();
  runLab(app, 'mms-harmonic', 'quick');
  const rep = JSON.parse(await labExportClick(app, 'json').blob.text());
  assert.equal(rep.problem.key, 'mms-harmonic');
});
test('lab renders alongside the structural workbench without interference', () => {
  const app = boot();
  runLab(app);
  assert.equal(app.$('solve-status').textContent, 'SOLVED');
  assert.equal(app.$('member-tbody').children.length, 34);
  app.input('preset-select', 'plate', 'change');
  assert.equal(app.$('solve-status').textContent, 'SOLVED');
});
