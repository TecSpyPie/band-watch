"use strict";
/* HamShack by M0GLP & M3VRV: the preamp's pure maths, shared by the browser (sdr.js) and the tests.
 * Receive-only: this lifts weak signals for listening. It never transmits and never touches the radio's power. */
(function (root) {
  // AF preamp: turn a boost in dB into a linear gain. Clamped to a sensible 0–24 dB (0 = off).
  function preampLin(db) {
    const d = Math.max(0, Math.min(24, Number(db) || 0));
    return Math.pow(10, d / 20);
  }

  // A soft-limiter curve for a WaveShaper: transparent below the knee, then a gentle knee up to a
  // ceiling just under 1. So a boosted weak signal is lifted without ever clipping or blasting the ears.
  function limiterCurve(n) {
    n = n || 1024;
    const curve = new Float32Array(n), knee = 0.8, ceil = 1;
    for (let i = 0; i < n; i++) {
      const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
      const y = a <= knee ? a : knee + (ceil - knee) * Math.tanh((a - knee) / (ceil - knee));
      curve[i] = Math.sign(x) * y;
    }
    return curve;
  }

  // The RF tuner gain to send (tenths of a dB). "Weak signal" forces the tuner's top gain; otherwise
  // the value the user chose (which may be -1 for the tuner's own automatic gain).
  function rfGain(weak, normalTenths, maxTenths) {
    return weak ? maxTenths : normalTenths;
  }

  const api = { preampLin, limiterCurve, rfGain };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Preamp = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
