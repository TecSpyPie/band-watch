package main

import "testing"

func TestDxcSpot(t *testing.T) {
	got := dxcSpot(map[string]any{
		"spotter": "w3lpl", "dxcall": "a71em", "freq": 28003.64, "mode": "CW", "comment": "Heard in MD",
		"time": "2026-10-03T07:58:00Z", "country": "Qatar", "continent": "AS", "lotw": true,
	})
	if got == nil {
		t.Fatal("a good spot was dropped")
	}
	want := map[string]any{"call": "A71EM", "kHz": 28003.6, "mode": "CW", "by": "W3LPL", "note": "Heard in MD",
		"time": "2026-10-03T07:58:00.000Z", "country": "Qatar", "cont": "AS", "lotw": true}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s = %v, want %v", k, got[k], v)
		}
	}
	odd := dxcSpot(map[string]any{"dxcall": "G0ABC", "freq": "14025", "mode": "rtty", "continent": "XX", "time": "nonsense"})
	if odd == nil || odd["mode"] != "" || odd["cont"] != "" || odd["time"] != "" || odd["kHz"] != 14025.0 {
		t.Errorf("unknown mode, continent and time should be empty: %v", odd)
	}
	for _, bad := range []map[string]any{
		{"dxcall": "<b>x</b>", "freq": 14000},
		{"dxcall": "EA0TEST", "freq": nil},
		{"dxcall": "EA0TEST", "freq": 50},
	} {
		if dxcSpot(bad) != nil {
			t.Errorf("should be dropped: %v", bad)
		}
	}
}
