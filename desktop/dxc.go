package main

// DX cluster spots from HamQTH.com (https://www.hamqth.com/developers.php, GET /api/v2/spots). HamQTH's API is free
// for other programs if they say where the data comes from, and asks to be asked no more often than every
// 15 seconds: HamShack keeps one answer a minute for everybody. The same tidying as public/js/dxc-data.js.

import (
	"errors"
	"math"
	"regexp"
	"sort"
	"strings"
	"time"
)

const dxcTTL = time.Minute

var dxcCallRe = regexp.MustCompile(`^[A-Z0-9/]{3,20}$`)
var dxcContinents = map[string]bool{"EU": true, "NA": true, "SA": true, "AS": true, "AF": true, "OC": true, "AN": true}

// dxcSpot is one HamQTH spot in HamShack's shape, or nil if it isn't usable.
func dxcSpot(r map[string]any) map[string]any {
	call := strings.ToUpper(clip(r["dxcall"], 20))
	k, ok := numOf(r["freq"])
	if !dxcCallRe.MatchString(call) || !ok || k <= 100 || k >= 1.3e6 {
		return nil
	}
	mode := strings.ToUpper(clip(r["mode"], 8))
	if mode != "CW" && mode != "SSB" && mode != "DIGI" {
		mode = ""
	}
	cont := strings.ToUpper(clip(r["continent"], 2))
	if !dxcContinents[cont] {
		cont = ""
	}
	when := ""
	if t, err := time.Parse(time.RFC3339Nano, clip(r["time"], 40)); err == nil {
		when = t.UTC().Format("2006-01-02T15:04:05.000Z")
	}
	lotw, _ := r["lotw"].(bool)
	return map[string]any{
		"call": call, "kHz": math.Round(k*10) / 10, "mode": mode,
		"by": strings.ToUpper(clip(r["spotter"], 20)), "note": clip(r["comment"], 120),
		"time": when, "country": clip(r["country"], 60), "cont": cont, "lotw": lotw,
	}
}

func (s *Server) getDxSpots() (map[string]any, error) {
	return s.cache.Get("dxspots", dxcTTL, func() (map[string]any, error) {
		var body struct {
			Spots []any `json:"spots"`
		}
		if err := s.fetchJSON(s.cfg.HamqthURL+"?limit=200", 20*time.Second, &body); err != nil {
			return nil, err
		}
		if body.Spots == nil {
			return nil, errors.New("HamQTH sent no list of spots")
		}
		spots := []map[string]any{}
		for _, row := range body.Spots {
			if m, ok := row.(map[string]any); ok {
				if x := dxcSpot(m); x != nil {
					spots = append(spots, x)
				}
			}
		}
		sort.SliceStable(spots, func(i, j int) bool { return spots[i]["time"].(string) > spots[j]["time"].(string) })
		if len(spots) > 200 {
			spots = spots[:200]
		}
		return map[string]any{"spots": spots, "at": s.clock.Millis(), "source": "HamQTH.com"}, nil
	})
}
