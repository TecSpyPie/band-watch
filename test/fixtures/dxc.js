"use strict";
// A pretend HamQTH.com DX cluster answer (GET /api/v2/spots), in the shape hamqth.com/developers.php shows.
const ago = (min) => new Date(Date.now() - min * 60000).toISOString().replace(/\.\d+Z$/, "Z");

function hamqthSpots() {
  return {
    spots: [
      { spotter: "W3LPL", dxcall: "a71em", freq: 28003.6, band: "10M", mode: "CW", comment: "Heard in MD", time: ago(2),
        dxcc: 376, country: "Qatar", continent: "AS", lotw: true, eqsl: true },
      { spotter: "G4XYZ", dxcall: "VK9XX", freq: 14195.0, band: "20M", mode: "SSB", comment: "59 into UK", time: ago(4),
        dxcc: 35, country: "Christmas Island", continent: "OC", lotw: false, eqsl: false },
      { spotter: "DL1ABC", dxcall: "A71EM", freq: 28003.9, band: "10M", mode: "CW", comment: "", time: ago(6),
        dxcc: 376, country: "Qatar", continent: "AS", lotw: true, eqsl: true }, // the same station again: one row on the page
      { spotter: "JA1AAA", dxcall: "ZL2DX", freq: 7074.0, band: "40M", mode: "DIGI", comment: "FT4 calling JA", time: ago(8),
        dxcc: 170, country: "New Zealand", continent: "OC", lotw: true, eqsl: false },
      { spotter: "X", dxcall: "<b>x</b>", freq: 14000, mode: "CW", time: ago(1) }, // junk callsign: dropped
      { spotter: "X", dxcall: "EA0TEST", freq: null, mode: "CW", time: ago(1) }, // no frequency: dropped
    ],
  };
}

module.exports = { hamqthSpots };
