package engine

import (
	"fmt"
	"math"
	"sort"
	"time"
)

type AnomalySnapshot struct {
	Code        string            `json:"anomaly_code"`
	Severity    string            `json:"severity"` // warning | critical | recovery
	WindowStart time.Time         `json:"window_start"`
	WindowPeak  time.Time         `json:"window_peak"`
	WindowEnd   time.Time         `json:"window_end"`
	TriggerMsg  string            `json:"trigger_msg"`
	LoadMetrics map[string]any    `json:"load_metrics"`
	K8sDelta    map[string]any    `json:"k8s_metrics_delta"`
	TopErrors   []ErrorSignature  `json:"top_errors"`
	K8sEvents   []string          `json:"k8s_events"`
}

// AnomalyDetector combines SLO threshold breach + rolling median/MAD spike detection
// with coalescing so nearby alerts form a single incident window.
type AnomalyDetector struct {
	historyP95     []float64
	active         bool
	currentCode    string
	currentStart   time.Time
	currentPeak    time.Time
	currentPeakP95 float64
	currentSev     string
	currentTrigger string
	counter        int
	snapshots      []AnomalySnapshot
	p95WarnMS      float64
	p95CritMS      float64
	errCritPct     float64
}

func NewAnomalyDetector(p95CritMS, errCritPct float64) *AnomalyDetector {
	if p95CritMS <= 0 {
		p95CritMS = 2000
	}
	if errCritPct <= 0 {
		errCritPct = 5
	}
	return &AnomalyDetector{
		p95WarnMS:  p95CritMS * 0.5,
		p95CritMS:  p95CritMS,
		errCritPct: errCritPct,
	}
}

func (d *AnomalyDetector) Evaluate(snap MetricSnapshot, k8sSummary map[string]any, events []string, errs []ErrorSignature) *AnomalySnapshot {
	p95 := snap.All.P95MS
	errPct := snap.All.ErrorRatePct

	med, mad := rollingMedianMAD(d.historyP95)
	madScore := 0.0
	if len(d.historyP95) >= 8 && mad > 5 {
		madScore = math.Abs(p95-med) / mad
	}

	isCrit := p95 >= d.p95CritMS || errPct >= d.errCritPct
	isWarn := !isCrit && (p95 >= d.p95WarnMS || (madScore > 4.5 && p95 > med*1.6 && p95 > 250))

	d.historyP95 = append(d.historyP95, p95)
	if len(d.historyP95) > 45 {
		d.historyP95 = d.historyP95[1:]
	}

	if isCrit || isWarn {
		sev := "warning"
		if isCrit {
			sev = "critical"
		}
		trigger := fmt.Sprintf("p95 %.0fms (baseline %.0fms), err %.2f%%", p95, med, errPct)
		if !d.active {
			d.counter++
			d.active = true
			d.currentCode = fmt.Sprintf("SPK-%02d", d.counter)
			d.currentStart = snap.TS
			d.currentPeak = snap.TS
			d.currentPeakP95 = p95
			d.currentSev = sev
			d.currentTrigger = trigger
		} else {
			if sev == "critical" {
				d.currentSev = "critical"
			}
			if p95 >= d.currentPeakP95 {
				d.currentPeak = snap.TS
				d.currentPeakP95 = p95
				d.currentTrigger = trigger
			}
		}
		return nil
	}

	// Recover & close active incident window
	if d.active {
		closed := d.buildSnapshot(snap, k8sSummary, events, errs)
		d.active = false
		d.snapshots = append(d.snapshots, closed)
		return &closed
	}
	return nil
}

// Finalize closes any active spike window at the end of a test run.
func (d *AnomalyDetector) Finalize(lastSnap MetricSnapshot, k8sSummary map[string]any, events []string, errs []ErrorSignature) *AnomalySnapshot {
	if !d.active {
		return nil
	}
	closed := d.buildSnapshot(lastSnap, k8sSummary, events, errs)
	d.active = false
	d.snapshots = append(d.snapshots, closed)
	return &closed
}

func (d *AnomalyDetector) buildSnapshot(snap MetricSnapshot, k8sSummary map[string]any, events []string, errs []ErrorSignature) AnomalySnapshot {
	top := errs
	if len(top) > 5 {
		top = top[:5]
	}
	evCopy := events
	if len(evCopy) > 8 {
		evCopy = evCopy[len(evCopy)-8:]
	}
	return AnomalySnapshot{
		Code:        d.currentCode,
		Severity:    d.currentSev,
		WindowStart: d.currentStart,
		WindowPeak:  d.currentPeak,
		WindowEnd:   snap.TS,
		TriggerMsg:  d.currentTrigger,
		LoadMetrics: map[string]any{
			"target_tps":   snap.All.TargetTPS,
			"achieved_tps": snap.All.AchievedTPS,
			"dropped_tps":  snap.All.DroppedTPS,
			"p50_ms":       snap.All.P50MS,
			"p90_ms":       snap.All.P90MS,
			"p95_ms":       d.currentPeakP95,
			"p99_ms":       snap.All.P99MS,
			"error_rate":   snap.All.ErrorRatePct,
			"by_flow":      snap.ByFlow,
		},
		K8sDelta:  k8sSummary,
		TopErrors: top,
		K8sEvents: evCopy,
	}
}

func (d *AnomalyDetector) List() []AnomalySnapshot {
	out := make([]AnomalySnapshot, len(d.snapshots))
	copy(out, d.snapshots)
	return out
}

func rollingMedianMAD(vals []float64) (float64, float64) {
	if len(vals) == 0 {
		return 0, 0
	}
	sorted := append([]float64(nil), vals...)
	sort.Float64s(sorted)
	med := percentile(sorted, 0.5)
	devs := make([]float64, len(sorted))
	for i, v := range sorted {
		devs[i] = math.Abs(v - med)
	}
	sort.Float64s(devs)
	return med, percentile(devs, 0.5)
}
