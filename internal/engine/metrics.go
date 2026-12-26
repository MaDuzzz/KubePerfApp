package engine

import (
	"math"
	"sort"
	"sync"
	"time"
)

// HistogramBucketLabels defines the 7 latency distribution buckets used across charts.
var HistogramBucketLabels = []string{"<100ms", "100-300ms", "300-500ms", "0.5-1s", "1-2s", "2-5s", ">5s"}

type RequestSample struct {
	FlowName   string
	DurationMS float64
	StatusCode int
	IsError    bool
	Timestamp  time.Time
}

type FlowMetricBucket struct {
	FlowName     string         `json:"flow_name"`
	TargetTPS    float64        `json:"target_tps"`
	AchievedTPS  float64        `json:"achieved_tps"`
	DroppedTPS   float64        `json:"dropped_tps"`
	P50MS        float64        `json:"p50_ms"`
	P90MS        float64        `json:"p90_ms"`
	P95MS        float64        `json:"p95_ms"`
	P99MS        float64        `json:"p99_ms"`
	AvgMS        float64        `json:"avg_ms"`
	ErrorRatePct float64        `json:"error_rate_pct"`
	StatusCounts map[string]int `json:"status_counts"`
	HistBuckets  []int          `json:"hist_buckets"`
}

type MetricSnapshot struct {
	TS          time.Time                   `json:"ts"`
	ElapsedSec  int                         `json:"elapsed_sec"`
	All         FlowMetricBucket            `json:"all"`
	ByFlow      map[string]FlowMetricBucket `json:"by_flow"`
	SelfCPUPct  float64                     `json:"self_cpu_pct"`
	SelfMemMB   float64                     `json:"self_mem_mb"`
	OpenFDs     int                         `json:"open_fds"`
}

type flowAcc struct {
	latencies    []float64
	total        int
	errors       int
	dropped      int
	statusCounts map[string]int
	hist         [7]int
}

func newFlowAcc() *flowAcc {
	return &flowAcc{
		latencies:    make([]float64, 0, 256),
		statusCounts: make(map[string]int),
	}
}

func (a *flowAcc) add(durMS float64, status int, isErr bool) {
	a.total++
	if isErr || status >= 400 || status == 0 {
		a.errors++
	}
	a.latencies = append(a.latencies, durMS)
	key := statusKey(status)
	a.statusCounts[key]++
	a.hist[bucketIndex(durMS)]++
}

func statusKey(code int) string {
	switch {
	case code >= 200 && code < 300:
		return "2xx"
	case code == 504:
		return "504"
	case code == 500:
		return "500"
	case code >= 400 && code < 500:
		return "4xx"
	case code >= 500:
		return "5xx"
	default:
		return "timeout"
	}
}

func bucketIndex(ms float64) int {
	switch {
	case ms < 100:
		return 0
	case ms < 300:
		return 1
	case ms < 500:
		return 2
	case ms < 1000:
		return 3
	case ms < 2000:
		return 4
	case ms < 5000:
		return 5
	default:
		return 6
	}
}

func (a *flowAcc) finalize(name string, targetTPS float64, windowSec float64) FlowMetricBucket {
	if windowSec <= 0 {
		windowSec = 1
	}
	fb := FlowMetricBucket{
		FlowName:     name,
		TargetTPS:    round2(targetTPS),
		AchievedTPS:  round2(float64(a.total) / windowSec),
		DroppedTPS:   round2(float64(a.dropped) / windowSec),
		StatusCounts: make(map[string]int, len(a.statusCounts)),
		HistBuckets:  a.hist[:],
	}
	for k, v := range a.statusCounts {
		fb.StatusCounts[k] = v
	}
	if a.total > 0 {
		fb.ErrorRatePct = round2(float64(a.errors) * 100 / float64(a.total))
		var sum float64
		for _, v := range a.latencies {
			sum += v
		}
		fb.AvgMS = round2(sum / float64(a.total))
		sort.Float64s(a.latencies)
		fb.P50MS = round2(percentile(a.latencies, 0.50))
		fb.P90MS = round2(percentile(a.latencies, 0.90))
		fb.P95MS = round2(percentile(a.latencies, 0.95))
		fb.P99MS = round2(percentile(a.latencies, 0.99))
	}
	return fb
}

func percentile(sorted []float64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	idx := p * float64(len(sorted)-1)
	lo := int(math.Floor(idx))
	hi := int(math.Ceil(idx))
	if lo == hi {
		return sorted[lo]
	}
	frac := idx - float64(lo)
	return sorted[lo]*(1-frac) + sorted[hi]*frac
}

func round2(v float64) float64 {
	return math.Round(v*100) / 100
}

// BucketAggregator collects samples during each 1-second window.
type BucketAggregator struct {
	mu     sync.Mutex
	all    *flowAcc
	byFlow map[string]*flowAcc
}

func NewBucketAggregator() *BucketAggregator {
	return &BucketAggregator{
		all:    newFlowAcc(),
		byFlow: make(map[string]*flowAcc),
	}
}

func (b *BucketAggregator) Record(s RequestSample) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.all.add(s.DurationMS, s.StatusCode, s.IsError)
	fa, ok := b.byFlow[s.FlowName]
	if !ok {
		fa = newFlowAcc()
		b.byFlow[s.FlowName] = fa
	}
	fa.add(s.DurationMS, s.StatusCode, s.IsError)
}

func (b *BucketAggregator) RecordDropped(flowName string) {
	b.mu.Lock()
	defer b.mu.Unlock()
	b.all.dropped++
	fa, ok := b.byFlow[flowName]
	if !ok {
		fa = newFlowAcc()
		b.byFlow[flowName] = fa
	}
	fa.dropped++
}

func (b *BucketAggregator) Flush(ts time.Time, elapsedSec int, targetTotal float64, flowTargets map[string]float64, windowSec float64) MetricSnapshot {
	b.mu.Lock()
	oldAll := b.all
	oldFlows := b.byFlow
	b.all = newFlowAcc()
	b.byFlow = make(map[string]*flowAcc)
	b.mu.Unlock()

	snap := MetricSnapshot{
		TS:         ts,
		ElapsedSec: elapsedSec,
		All:        oldAll.finalize("__all__", targetTotal, windowSec),
		ByFlow:     make(map[string]FlowMetricBucket, len(oldFlows)),
	}
	for name, fa := range oldFlows {
		snap.ByFlow[name] = fa.finalize(name, flowTargets[name], windowSec)
	}
	return snap
}
