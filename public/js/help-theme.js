// The Help guide and the privacy page use the same colours as HamShack itself (Settings > Display). Its own file, so the
// Content-Security-Policy can refuse inline scripts.
try { const d = JSON.parse(localStorage.getItem("bw-display")); if (d && d.theme && d.theme !== "system") document.documentElement.dataset.theme = d.theme; } catch { /* default */ }
