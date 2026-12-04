"use strict";
// HamShack preamp maths: the AF boost, the soft limiter, and the weak-signal RF override.
const test = require("node:test");
const assert = require("node:assert");
const P = require("../public/js/preamp.js");

test("AF preamp: dB to linear, 0 = off, clamped to 0–24 dB", () => {
  assert.equal(P.preampLin(0), 1, "0 dB is unity (off)");
  assert.ok(Math.abs(P.preampLin(6) - 1.9953) < 1e-3, "+6 dB ~= x2");
  assert.ok(Math.abs(P.preampLin(20) - 10) < 1e-6, "+20 dB = x10");
  assert.equal(P.preampLin(100), P.preampLin(24), "clamped at +24 dB");
  assert.equal(P.preampLin(-5), 1, "negative is clamped to 0 dB (off)");
  assert.equal(P.preampLin("x"), 1, "rubbish is off, not NaN");
});

test("soft limiter curve: transparent when quiet, never clips or blasts", () => {
  const n = 1025, c = P.limiterCurve(n); // odd length so the exact centre exists
  assert.equal(c.length, n);
  // Ceiling: everything stays safely under 1 (no clipping), and it's symmetric.
  let max = 0;
  for (const v of c) max = Math.max(max, Math.abs(v));
  assert.ok(max < 1, "never reaches full scale");
  assert.ok(max > 0.9, "but still uses most of the range");
  assert.ok(Math.abs(c[0] + c[n - 1]) < 1e-6, "odd-symmetric");
  assert.ok(Math.abs(c[(n - 1) / 2]) < 1e-6, "zero in, zero out");
  // Monotonic: louder in never gets quieter out.
  for (let i = 1; i < n; i++) assert.ok(c[i] >= c[i - 1] - 1e-9, "monotonic");
  // Transparent below the knee: a quiet sample (x = 0.4) passes through unchanged.
  const idx = Math.round((0.4 + 1) / 2 * (n - 1));
  const x = idx / (n - 1) * 2 - 1;
  assert.ok(Math.abs(c[idx] - x) < 1e-6, "linear (transparent) below the knee");
});

test("weak-signal RF override: forces the tuner's top gain, else leaves the user's choice", () => {
  const MAX = 496; // RTL_GAINS top, tenths of a dB
  assert.equal(P.rfGain(true, 250, MAX), MAX, "weak on -> top gain");
  assert.equal(P.rfGain(false, 250, MAX), 250, "weak off -> chosen gain");
  assert.equal(P.rfGain(false, -1, MAX), -1, "weak off -> keeps auto (-1)");
  assert.equal(P.rfGain(true, -1, MAX), MAX, "weak overrides auto");
});
