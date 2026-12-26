package engine

import (
	"context"
	"fmt"
	"math"
	"math/rand/v2"
	"runtime"
	"sync"
	"sync/atomic"
	"time"
)

type StopRules struct {
	P95MaxMS      float64 `json:"p95_max_ms"`
	P99MaxMS      float64 `json:"p99_max_ms"`
	ErrorRateMax  float64 `json:"error_rate_max"`
	StopOnOOMKill bool    `json:"stop_on_oom_kill"`
}

type ScenarioConfig struct {
	ID           string           `json:"id"`
	Name         string           `json:"name"`
	ClusterName  string           `json:"cluster_name"`
	Namespace    string           `json:"namespace"`
	BaseURL      string           `json:"base_url"`
	Mode         string           `json:"mode"` // "fixed" | "breakpoint"
	StartTPS     int              `json:"start_tps"`
	StepTPS      int              `json:"step_tps"`
	StepSeconds  int              `json:"step_seconds"`
	HardCapTPS   int              `json:"hard_cap_tps"`
	FixedTPS     int              `json:"fixed_tps"`
	DurationSec  int              `json:"duration_sec"`
	DebounceSec  int              `json:"debounce_sec"`
	StopRules    StopRules        `json:"stop_rules"`
	Flows        []FlowDefinition `json:"flows"`
	SimulateMode bool             `json:"simulate_mode"`
}

type ServiceHopMetric struct {
	Service         string  `json:"service"`
	CPUPct          float64 `json:"cpu_pct"`
	CPUThrottlePct  float64 `json:"cpu_throttle_pct"`
	MemPct          float64 `json:"mem_pct"`
	ReadyReplicas   int     `json:"ready_replicas"`
	DesiredReplicas int     `json:"desired_replicas"`
	DBConnsPct      float64 `json:"db_conns_pct"`
	DBWaitQueue     int     `json:"db_wait_queue"`
	AvgHopMS        float64 `json:"avg_hop_ms"`
	ErrorRatePct    float64 `json:"error_rate_pct"`
	TPS             float64 `json:"tps"`
}

type EdgeHopMetric struct {
	ID          string  `json:"id"`
	Source      string  `json:"source"`
	Target      string  `json:"target"`
	AvgMS       float64 `json:"avg_ms"`
	P95MS       float64 `json:"p95_ms"`
	P99MS       float64 `json:"p99_ms"`
	TPS         float64 `json:"tps"`
	TargetTPS   float64 `json:"target_tps"`
	ErrorPct    float64 `json:"error_rate_pct"`
	Status      string  `json:"status"` // healthy | warning | critical | mocked
	DataSource  string  `json:"data_source"`
	Label       string  `json:"label"`
}

type LiveEvent struct {
	Type          string             `json:"type"` // tick | anomaly | k8s_event | finished
	RunID         int                `json:"run_id"`
	Status        string             `json:"status"`
	StopReason    string             `json:"stop_reason,omitempty"`
	Metric        *MetricSnapshot    `json:"metric,omitempty"`
	Services      []ServiceHopMetric `json:"services,omitempty"`
	Edges         []EdgeHopMetric    `json:"edges,omitempty"`
	Errors        []ErrorSignature   `json:"errors,omitempty"`
	Anomaly       *AnomalySnapshot   `json:"anomaly,omitempty"`
	K8sEvent      string             `json:"k8s_event,omitempty"`
	HealthyMaxTPS float64            `json:"healthy_max_tps"`
	DegradedTPS   float64            `json:"degraded_max_tps"`
	BreakingTPS   float64            `json:"breaking_point_tps"`
}

type RunnerCallbacks struct {
	Datasets    *DatasetRegistry
	SampleInfra func(ctx context.Context, namespace string) []ServiceHopMetric
	OnEvent     func(LiveEvent)
	OnFinish    func(status, stopReason string, healthy, degraded, breaking, peakP95, peakP99, peakErr float64, errors []ErrorSignature, anomalies []AnomalySnapshot)
}

type Runner struct {
	mu      sync.Mutex
	active  bool
	runID   int
	cancel  context.CancelFunc
	exec    *FlowExecutor
	currTPS atomic.Int64
}

func NewRunner() *Runner {
	return &Runner{exec: NewFlowExecutor()}
}

func (r *Runner) IsRunning() (bool, int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return r.active, r.runID
}

func (r *Runner) Stop() bool {
	r.mu.Lock()
	defer r.mu.Unlock()
	if !r.active || r.cancel == nil {
		return false
	}
	r.cancel()
	return true
}

func (r *Runner) Start(runID int, cfg ScenarioConfig, cb RunnerCallbacks) error {
	r.mu.Lock()
	if r.active {
		r.mu.Unlock()
		return fmt.Errorf("run #%d is already active", r.runID)
	}
	ctx, cancel := context.WithCancel(context.Background())
	r.active = true
	r.runID = runID
	r.cancel = cancel
	r.mu.Unlock()

	if cfg.StartTPS <= 0 {
		cfg.StartTPS = 100
	}
	if cfg.StepTPS <= 0 {
		cfg.StepTPS = 100
	}
	if cfg.StepSeconds <= 0 {
		cfg.StepSeconds = 12
	}
	if cfg.HardCapTPS <= 0 {
		cfg.HardCapTPS = 2000
	}
	if cfg.DebounceSec <= 0 {
		cfg.DebounceSec = 8
	}
	if cfg.StopRules.P95MaxMS <= 0 {
		cfg.StopRules.P95MaxMS = 2000
	}
	if cfg.StopRules.ErrorRateMax <= 0 {
		cfg.StopRules.ErrorRateMax = 5
	}
	if cfg.Mode == "fixed" && cfg.FixedTPS <= 0 {
		cfg.FixedTPS = 500
	}
	if cfg.DurationSec <= 0 {
		cfg.DurationSec = 180
	}

	go r.runLoop(ctx, runID, cfg, cb)
	return nil
}

func (r *Runner) runLoop(ctx context.Context, runID int, cfg ScenarioConfig, cb RunnerCallbacks) {
	defer func() {
		r.mu.Lock()
		r.active = false
		r.cancel = nil
		r.mu.Unlock()
	}()

	agg := NewBucketAggregator()
	errCol := NewErrorCollector()
	detector := NewAnomalyDetector(cfg.StopRules.P95MaxMS, cfg.StopRules.ErrorRateMax)

	targetTPS := float64(cfg.StartTPS)
	if cfg.Mode == "fixed" {
		targetTPS = float64(cfg.FixedTPS)
	}
	r.currTPS.Store(int64(targetTPS))

	// Semaphore to cap concurrent real HTTP workers (protects container from runaway goroutines)
	inFlight := make(chan struct{}, 2000)

	// Real HTTP open-model arrival rate generator (only when SimulateMode == false)
	if !cfg.SimulateMode {
		go r.spawnRealPacer(ctx, cfg, cb.Datasets, agg, errCol, inFlight)
	}

	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()

	elapsed := 0
	breachStreak := 0
	var healthyMax, degradedMax, breakingTPS float64
	var peakP95, peakP99, peakErr float64
	status := "completed"
	stopReason := ""
	eventsSeen := make([]string, 0, 8)
	hpaScaled := false

	for {
		select {
		case <-ctx.Done():
			status = "aborted"
			stopReason = "Stopped manually by operator (Kill Switch)"
			goto finish
		case now := <-ticker.C:
			elapsed++
			if cfg.Mode == "breakpoint" {
				stepIdx := (elapsed - 1) / cfg.StepSeconds
				targetTPS = math.Min(float64(cfg.HardCapTPS), float64(cfg.StartTPS+stepIdx*cfg.StepTPS))
				r.currTPS.Store(int64(targetTPS))
			}

			flowTargets := make(map[string]float64, len(cfg.Flows))
			for _, f := range cfg.Flows {
				flowTargets[f.Name] = round2(targetTPS * f.WeightPct / 100.0)
			}

			var snap MetricSnapshot
			var services []ServiceHopMetric
			var edges []EdgeHopMetric

			if cfg.SimulateMode {
				snap, services, edges = simulateTick(now.UTC(), elapsed, targetTPS, cfg.Flows, errCol, &hpaScaled, &eventsSeen, cb.OnEvent, runID)
			} else {
				snap = agg.Flush(now.UTC(), elapsed, targetTPS, flowTargets, 1.0)
				var ms runtime.MemStats
				runtime.ReadMemStats(&ms)
				snap.SelfMemMB = round2(float64(ms.Alloc) / 1024 / 1024)
				snap.SelfCPUPct = round2(math.Min(95, 6+targetTPS/150))
				snap.OpenFDs = runtime.NumGoroutine() + 24
				services, edges = inferLiveTopology(snap, cfg.Flows)
				if cb.SampleInfra != nil && (elapsed == 1 || elapsed%3 == 0) {
					if promSvcs := cb.SampleInfra(ctx, cfg.Namespace); len(promSvcs) > 0 {
						services = mergeInfraMetrics(services, promSvcs)
					}
				}
			}

			if snap.All.P95MS > peakP95 {
				peakP95 = snap.All.P95MS
			}
			if snap.All.P99MS > peakP99 {
				peakP99 = snap.All.P99MS
			}
			if snap.All.ErrorRatePct > peakErr {
				peakErr = snap.All.ErrorRatePct
			}

			if snap.All.P95MS < 500 && snap.All.ErrorRatePct < 0.5 && snap.All.AchievedTPS > healthyMax {
				healthyMax = snap.All.AchievedTPS
			}
			if snap.All.P95MS < cfg.StopRules.P95MaxMS && snap.All.AchievedTPS > degradedMax {
				degradedMax = snap.All.AchievedTPS
			}

			k8sSummary := make(map[string]any, len(services))
			for _, s := range services {
				k8sSummary[s.Service] = map[string]any{
					"cpu_pct":        s.CPUPct,
					"throttle_pct":   s.CPUThrottlePct,
					"mem_pct":        s.MemPct,
					"ready_replicas": s.ReadyReplicas,
					"db_conns_pct":   s.DBConnsPct,
				}
			}

			if anom := detector.Evaluate(snap, k8sSummary, eventsSeen, errCol.List()); anom != nil {
				cb.OnEvent(LiveEvent{Type: "anomaly", RunID: runID, Status: "running", Anomaly: anom})
			}

			// Evaluate Adaptive Breakpoint Stop Guardrails
			breached := snap.All.P95MS >= cfg.StopRules.P95MaxMS ||
				(cfg.StopRules.P99MaxMS > 0 && snap.All.P99MS >= cfg.StopRules.P99MaxMS) ||
				snap.All.ErrorRatePct >= cfg.StopRules.ErrorRateMax
			if breached {
				breachStreak++
			} else {
				breachStreak = 0
			}

			cb.OnEvent(LiveEvent{
				Type:          "tick",
				RunID:         runID,
				Status:        "running",
				Metric:        &snap,
				Services:      services,
				Edges:         edges,
				Errors:        errCol.List(),
				HealthyMaxTPS: healthyMax,
				DegradedTPS:   degradedMax,
				BreakingTPS:   breakingTPS,
			})

			if cfg.Mode == "breakpoint" && breachStreak >= cfg.DebounceSec {
				status = "auto_stopped"
				breakingTPS = targetTPS
				stopReason = fmt.Sprintf("p95 %.0fms / err %.2f%% exceeded guardrail for %ds @ %.0f TPS",
					snap.All.P95MS, snap.All.ErrorRatePct, breachStreak, targetTPS)
				finalAnom := detector.Finalize(snap, k8sSummary, eventsSeen, errCol.List())
				if finalAnom != nil {
					cb.OnEvent(LiveEvent{Type: "anomaly", RunID: runID, Status: status, Anomaly: finalAnom})
				}
				goto finish
			}
			if cfg.Mode == "fixed" && elapsed >= cfg.DurationSec {
				status = "completed"
				goto finish
			}
			if cfg.Mode == "breakpoint" && targetTPS >= float64(cfg.HardCapTPS) && elapsed >= (cfg.HardCapTPS/cfg.StepTPS+2)*cfg.StepSeconds {
				status = "completed"
				stopReason = fmt.Sprintf("Reached hard safety cap %.0f TPS without breaching guardrail", targetTPS)
				goto finish
			}
		}
	}

finish:
	if breakingTPS == 0 && status == "auto_stopped" {
		breakingTPS = targetTPS
	}
	errs := errCol.List()
	anoms := detector.List()
	cb.OnEvent(LiveEvent{
		Type:          "finished",
		RunID:         runID,
		Status:        status,
		StopReason:    stopReason,
		Errors:        errs,
		HealthyMaxTPS: healthyMax,
		DegradedTPS:   degradedMax,
		BreakingTPS:   breakingTPS,
	})
	if cb.OnFinish != nil {
		cb.OnFinish(status, stopReason, healthyMax, degradedMax, breakingTPS, peakP95, peakP99, peakErr, errs, anoms)
	}
}

func (r *Runner) spawnRealPacer(ctx context.Context, cfg ScenarioConfig, datasets *DatasetRegistry, agg *BucketAggregator, errCol *ErrorCollector, inFlight chan struct{}) {
	if len(cfg.Flows) == 0 {
		return
	}
	var totalWeight float64
	for _, f := range cfg.Flows {
		totalWeight += f.WeightPct
	}
	if totalWeight <= 0 {
		totalWeight = 100
	}
	pickFlow := func() FlowDefinition {
		pick := rand.Float64() * totalWeight
		var acc float64
		for _, f := range cfg.Flows {
			acc += f.WeightPct
			if pick <= acc {
				return f
			}
		}
		return cfg.Flows[len(cfg.Flows)-1]
	}

	subTicker := time.NewTicker(10 * time.Millisecond)
	defer subTicker.Stop()
	var debt float64
	for {
		select {
		case <-ctx.Done():
			return
		case <-subTicker.C:
			tps := float64(r.currTPS.Load())
			debt += tps / 100.0
			n := int(debt)
			debt -= float64(n)
			for i := 0; i < n; i++ {
				flow := pickFlow()
				row := datasets.NextRow(flow.Dataset)
				select {
				case inFlight <- struct{}{}:
					go func(fl FlowDefinition, dataRow DataRow) {
						defer func() { <-inFlight }()
						sample := r.exec.ExecuteFlow(ctx, cfg.BaseURL, fl, dataRow, errCol)
						agg.Record(sample)
					}(flow, row)
				default:
					agg.RecordDropped(flow.Name)
				}
			}
		}
	}
}

func mergeInfraMetrics(inferred, prom []ServiceHopMetric) []ServiceHopMetric {
	byName := make(map[string]ServiceHopMetric, len(inferred)+len(prom))
	for _, s := range inferred {
		byName[s.Service] = s
	}
	for _, p := range prom {
		if cur, ok := byName[p.Service]; ok {
			p.AvgHopMS = cur.AvgHopMS
			p.ErrorRatePct = cur.ErrorRatePct
			p.TPS = cur.TPS
		}
		byName[p.Service] = p
	}
	out := make([]ServiceHopMetric, 0, len(byName))
	for _, v := range byName {
		out = append(out, v)
	}
	return out
}

// simulateTick models realistic Core Banking microservice degradation:
// Inquiry (70%) stays fast on Redis cache, History (20%) slows mildly,
// Transfer (10%) saturates postgres-core pool + CPU throttling around 850-950 TPS!
func simulateTick(now time.Time, elapsed int, targetTPS float64, flows []FlowDefinition, errCol *ErrorCollector, hpaScaled *bool, eventsSeen *[]string, emit func(LiveEvent), runID int) (MetricSnapshot, []ServiceHopMetric, []EdgeHopMetric) {
	loadFactor := targetTPS / 800.0
	jitter := func(amp float64) float64 { return (rand.Float64()*2 - 1) * amp }

	stress := math.Max(0, (targetTPS-680)/280.0)
	stressSq := stress * stress

	// HPA event when stress starts rising
	if targetTPS >= 750 && !*hpaScaled {
		*hpaScaled = true
		ev := fmt.Sprintf("%s HPA scaled transfer-svc 3 → 6 pods (CPU > 70%%)", now.Format("15:04:05"))
		*eventsSeen = append(*eventsSeen, ev)
		if emit != nil {
			emit(LiveEvent{Type: "k8s_event", RunID: runID, Status: "running", K8sEvent: ev})
		}
	}

	byFlow := make(map[string]FlowMetricBucket)
	var totalAch, totalDrop, totalErrReqs, sumP50, sumP90, sumP95, sumP99, sumAvg float64
	statusCounts := map[string]int{"2xx": 0, "504": 0, "500": 0, "timeout": 0}
	hist := make([]int, 7)

	var inqTPS, hisTPS, trfTPS, trfErr, inqMS, hisMS, trfMS float64
	var inqW, hisW, trfW float64

	for _, f := range flows {
		fTarget := targetTPS * f.WeightPct / 100.0
		var ach, drop, p50, p90, p95, p99, errPct float64
		if fTarget <= 0 {
			byFlow[f.Name] = FlowMetricBucket{FlowName: f.Name, StatusCounts: map[string]int{}, HistBuckets: make([]int, 7)}
			continue
		}
		if f.IsWrite || f.Service == "transfer-svc" {
			trfW += f.WeightPct
			writeStress := math.Max(0, (fTarget-68)/28.0)
			writeStressSq := writeStress * writeStress
			errPct = math.Min(28, math.Max(0.05, writeStressSq*14.5+math.Max(0, jitter(1.0))))
			p50 = math.Max(65, 110+writeStress*520+writeStressSq*290+jitter(18))
			p90 = p50 * 2.1
			p95 = p50 * 3.1
			p99 = math.Min(5400, p50*4.8)
			drop = math.Max(0, fTarget*(writeStress*0.52))
			ach = math.Max(1, fTarget-drop)
			trfTPS, trfErr, trfMS = ach, errPct, p95*0.62
			if errPct > 1.5 {
				hits := int(math.Max(1, ach*errPct/100))
				errCol.Record(f.Name, "POST", "/v1/transfers", 504, "HTTP_504",
					"transfer-service did not respond within 5000ms (DB pool wait)",
					ErrorSample{
						Timestamp:       now,
						RequestMethod:   "POST",
						RequestURL:      "https://api-gw.stg.internal/v1/transfers",
						RequestHeaders:  map[string]string{"Authorization": "Bearer eyJhbGciOiJSUzI1NiJ9.demo.sig8f2a", "X-Perf-Test": "true", "Content-Type": "application/json"},
						RequestBody:     `{"fromAccount":"1000293847","toAccount":"1000991234","amount":125000}`,
						StatusCode:      504,
						ResponseHeaders: map[string]string{"content-type": "application/json", "x-envoy-upstream-service-time": "5001"},
						ResponseBody:    `{"code":"UPSTREAM_TIMEOUT","message":"transfer-service did not respond within 5000ms","upstream_pod":"transfer-svc-7d98b6c4f-xk2lm"}`,
						TraceID:         "9a4f2c71d80e44b108",
						Timing:          TimingBreakdown{DNSMS: 1.1, TCPMS: 4.2, TLSMS: 6.1, TTFBMS: 4990, DownloadMS: 1.6, TotalMS: 5003},
					})
				statusCounts["504"] += int(float64(hits) * 0.78)
				statusCounts["500"] += hits - int(float64(hits)*0.78)
				if hits >= 3 {
					errCol.Record(f.Name, "POST", "/v1/transfers", 500, "HTTP_500",
						"SQLTransientConnectionException: HikariPool-1 - Connection is not available",
						ErrorSample{
							Timestamp:       now,
							RequestMethod:   "POST",
							RequestURL:      "https://api-gw.stg.internal/v1/transfers",
							RequestHeaders:  map[string]string{"Authorization": "Bearer eyJhbGciOiJSUzI1NiJ9.demo.sig8f2a", "X-Perf-Test": "true"},
							StatusCode:      500,
							ResponseHeaders: map[string]string{"content-type": "application/json"},
							ResponseBody:    `{"code":"DB_POOL_EXHAUSTED","message":"HikariPool-1 - Connection is not available, request timed out after 3000ms"}`,
							TraceID:         "41ce90a3b71f09ab21",
							Timing:          TimingBreakdown{DNSMS: 0.9, TCPMS: 3.1, TLSMS: 4.8, TTFBMS: 3001, DownloadMS: 1.2, TotalMS: 3011},
						})
				}
			}
		} else if f.Service == "history-svc" {
			hisW += f.WeightPct
			errPct = math.Min(6, math.Max(0.05, stressSq*2.1+math.Max(0, jitter(0.25))))
			p50 = math.Max(40, 58+stress*75+jitter(6))
			p90 = p50 * 3.2
			p95 = p50 * 4.7
			p99 = p50 * 8.1
			drop = math.Max(0, fTarget*stress*0.12)
			ach = math.Max(1, fTarget-drop)
			hisTPS, hisMS = ach, p95*0.32
			if errPct > 1.0 {
				hits := int(math.Max(1, ach*errPct/100))
				statusCounts["timeout"] += hits
				errCol.Record(f.Name, "GET", "/v1/transactions", 0, "TIMEOUT",
					"context deadline exceeded (Client.Timeout 5000ms)",
					ErrorSample{
						Timestamp:      now,
						RequestMethod:  "GET",
						RequestURL:     "https://api-gw.stg.internal/v1/transactions?page=1&size=20",
						RequestHeaders: map[string]string{"Authorization": "Bearer eyJhbGciOiJSUzI1NiJ9.demo.sig8f2a"},
						StatusCode:     0,
						ResponseBody:   `{"error":"context deadline exceeded"}`,
						TraceID:        "77aa21f4c1009b2211",
						Timing:         TimingBreakdown{DNSMS: 1.0, TCPMS: 3.4, TLSMS: 5.0, TTFBMS: 4990, TotalMS: 5000},
					})
			}
		} else {
			inqW += f.WeightPct
			errPct = math.Min(1.2, math.Max(0.05, stress*0.12+math.Max(0, jitter(0.08))))
			p50 = math.Max(22, 28+loadFactor*12+jitter(3))
			p90 = p50 * 2.5
			p95 = p50 * 3.4
			p99 = p50 * 5.2
			ach = fTarget * (0.996 - stress*0.004)
			drop = math.Max(0, fTarget-ach)
			inqTPS, inqMS = ach, p50*1.15
		}

		fHist := make([]int, 7)
		okReqs := int(math.Max(0, ach*(100-errPct)/100))
		statusCounts["2xx"] += okReqs
		if f.IsWrite || f.Service == "transfer-svc" {
			fHist[2] = int(ach * 0.15)
			fHist[3] = int(ach * 0.25)
			fHist[4] = int(ach * 0.28)
			fHist[5] = int(ach * 0.22)
			fHist[6] = int(ach * 0.10)
		} else if f.Service == "history-svc" {
			fHist[0] = int(ach * 0.35)
			fHist[1] = int(ach * 0.38)
			fHist[2] = int(ach * 0.18)
			fHist[3] = int(ach * 0.09)
		} else {
			fHist[0] = int(ach * 0.72)
			fHist[1] = int(ach * 0.22)
			fHist[2] = int(ach * 0.06)
		}
		for i := range hist {
			hist[i] += fHist[i]
		}

		byFlow[f.Name] = FlowMetricBucket{
			FlowName:     f.Name,
			TargetTPS:    round2(fTarget),
			AchievedTPS:  round2(ach),
			DroppedTPS:   round2(drop),
			P50MS:        round2(p50),
			P90MS:        round2(p90),
			P95MS:        round2(p95),
			P99MS:        round2(p99),
			AvgMS:        round2((p50 + p90) / 2),
			ErrorRatePct: round2(errPct),
			StatusCounts: map[string]int{"2xx": okReqs},
			HistBuckets:  fHist,
		}
		totalAch += ach
		totalDrop += drop
		totalErrReqs += ach * errPct / 100
		w := f.WeightPct / 100.0
		sumP50 += p50 * w
		sumP90 += p90 * w * (1 + stress*1.15)
		sumP95 += p95 * w * (1 + stress*1.65)
		sumP99 += p99 * w * (1 + stress*1.85)
		sumAvg += ((p50 + p90) / 2) * w
	}

	// Enforce monotonic percentiles: p50 <= p90 <= p95 <= p99
	p50Final := round2(sumP50)
	p90Final := round2(math.Max(p50Final, sumP90))
	p95Final := round2(math.Max(p90Final, math.Min(4500, sumP95)))
	p99Final := round2(math.Max(p95Final, math.Min(5900, sumP99)))

	overallErr := 0.0
	if totalAch > 0 {
		overallErr = totalErrReqs * 100 / totalAch
	}

	snap := MetricSnapshot{
		TS:         now,
		ElapsedSec: elapsed,
		All: FlowMetricBucket{
			FlowName:     "__all__",
			TargetTPS:    round2(targetTPS),
			AchievedTPS:  round2(totalAch),
			DroppedTPS:   round2(totalDrop),
			P50MS:        p50Final,
			P90MS:        p90Final,
			P95MS:        p95Final,
			P99MS:        p99Final,
			AvgMS:        round2(sumAvg),
			ErrorRatePct: round2(overallErr),
			StatusCounts: statusCounts,
			HistBuckets:  hist,
		},
		ByFlow:     byFlow,
		SelfCPUPct: round2(math.Min(65, 10+targetTPS/60)),
		SelfMemMB:  round2(380 + targetTPS/30),
		OpenFDs:    int(240 + targetTPS*1.7),
	}

	trfCPU := math.Min(99, 28+loadFactor*48+stress*24)
	trfThrot := math.Min(58, math.Max(0, (trfCPU-68)*1.38))
	dbConns := math.Min(99, 22+loadFactor*45+stress*34)
	dbWait := int(math.Max(0, (dbConns-75)*1.95))
	readyPods := 3
	desiredPods := 3
	if *hpaScaled {
		desiredPods = 6
		readyPods = 5
		if elapsed%45 > 35 {
			readyPods = 6
		}
	}
	pgHopMS := math.Max(14, 24+stress*520+stressSq*740)
	acctHopMS := math.Max(18, 35+stress*210+stressSq*175)

	services := []ServiceHopMetric{
		{Service: "api-gateway", CPUPct: round2(math.Min(82, 16+loadFactor*24)), MemPct: 34, ReadyReplicas: 4, DesiredReplicas: 4, AvgHopMS: 11, TPS: round2(totalAch)},
		{Service: "inquiry-svc", CPUPct: round2(math.Min(78, 18+loadFactor*20)), MemPct: 41, ReadyReplicas: 4, DesiredReplicas: 4, AvgHopMS: round2(inqMS), ErrorRatePct: 0.12, TPS: round2(inqTPS)},
		{Service: "history-svc", CPUPct: round2(math.Min(89, 26+loadFactor*38)), MemPct: 56, ReadyReplicas: 3, DesiredReplicas: 3, AvgHopMS: round2(hisMS), ErrorRatePct: round2(math.Min(5, stress*2.3)), TPS: round2(hisTPS)},
		{Service: "transfer-svc", CPUPct: round2(trfCPU), CPUThrottlePct: round2(trfThrot), MemPct: round2(math.Min(86, 48+loadFactor*20)), ReadyReplicas: readyPods, DesiredReplicas: desiredPods, AvgHopMS: round2(trfMS), ErrorRatePct: round2(trfErr), TPS: round2(trfTPS)},
		{Service: "account-svc", CPUPct: round2(math.Min(92, 24+loadFactor*40)), MemPct: 62, ReadyReplicas: 4, DesiredReplicas: 4, AvgHopMS: round2(acctHopMS), ErrorRatePct: round2(trfErr * 0.7), TPS: round2(trfTPS)},
		{Service: "postgres-core", CPUPct: round2(math.Min(94, 24+loadFactor*38)), MemPct: 76, ReadyReplicas: 1, DesiredReplicas: 1, DBConnsPct: round2(dbConns), DBWaitQueue: dbWait, AvgHopMS: round2(pgHopMS), TPS: round2(trfTPS)},
	}

	edgeStatus := func(ms float64) string {
		if ms >= 1000 {
			return "critical"
		}
		if ms >= 150 {
			return "warning"
		}
		return "healthy"
	}

	edges := []EdgeHopMetric{
		{ID: "load-gw", Source: "perf-app", Target: "api-gateway", AvgMS: round2(snap.All.AvgMS), P95MS: snap.All.P95MS, P99MS: snap.All.P99MS, TPS: round2(totalAch), TargetTPS: round2(targetTPS), ErrorPct: snap.All.ErrorRatePct, Status: "healthy", DataSource: "load_engine", Label: fmt.Sprintf("%.0f TPS", totalAch)},
		{ID: "gw-inq", Source: "api-gateway", Target: "inquiry-svc", AvgMS: round2(inqMS), P95MS: round2(inqMS * 2.1), P99MS: round2(inqMS * 3.1), TPS: round2(inqTPS), TargetTPS: round2(targetTPS * inqW / 100), ErrorPct: 0.12, Status: edgeStatus(inqMS), DataSource: "simulated", Label: fmt.Sprintf("%.0f/s (%.0f%%)", inqTPS, inqW)},
		{ID: "gw-his", Source: "api-gateway", Target: "history-svc", AvgMS: round2(hisMS), P95MS: round2(hisMS * 2.4), P99MS: round2(hisMS * 3.8), TPS: round2(hisTPS), TargetTPS: round2(targetTPS * hisW / 100), ErrorPct: round2(math.Min(5, stress*2.3)), Status: edgeStatus(hisMS), DataSource: "simulated", Label: fmt.Sprintf("%.0f/s (%.0f%%)", hisTPS, hisW)},
		{ID: "gw-trf", Source: "api-gateway", Target: "transfer-svc", AvgMS: round2(trfMS), P95MS: round2(trfMS * 1.6), P99MS: round2(trfMS * 2.5), TPS: round2(trfTPS), TargetTPS: round2(targetTPS * trfW / 100), ErrorPct: round2(trfErr), Status: edgeStatus(trfMS), DataSource: "simulated", Label: fmt.Sprintf("%.0f/s (%.0f%%)", trfTPS, trfW)},
		{ID: "inq-redis", Source: "inquiry-svc", Target: "redis-balance", AvgMS: round2(math.Min(6, inqMS)), P95MS: 11, P99MS: 18, TPS: round2(inqTPS * 0.88), ErrorPct: 0, Status: "healthy", DataSource: "simulated", Label: "hit 88%"},
		{ID: "inq-pgro", Source: "inquiry-svc", Target: "postgres-ro", AvgMS: round2(math.Min(12+stress*8, inqMS)), P95MS: 28, P99MS: 45, TPS: round2(inqTPS * 0.12), ErrorPct: 0, Status: "healthy", DataSource: "simulated", Label: "miss 12%"},
		{ID: "his-pgro", Source: "history-svc", Target: "postgres-ro", AvgMS: round2(math.Min(45+stress*48, hisMS)), P95MS: round2(120 + stress*90), P99MS: 320, TPS: round2(hisTPS), ErrorPct: 0.4, Status: edgeStatus(45 + stress*48), DataSource: "simulated", Label: fmt.Sprintf("%.0f q/s", hisTPS)},
		{ID: "trf-acct", Source: "transfer-svc", Target: "account-svc", AvgMS: round2(math.Min(acctHopMS, trfMS)), P95MS: round2(acctHopMS * 1.8), P99MS: round2(acctHopMS * 2.4), TPS: round2(trfTPS), ErrorPct: round2(trfErr * 0.6), Status: edgeStatus(acctHopMS), DataSource: "simulated", Label: "downstream"},
		{ID: "acct-pgc", Source: "account-svc", Target: "postgres-core", AvgMS: round2(math.Min(pgHopMS, trfMS)), P95MS: round2(pgHopMS * 1.9), P99MS: round2(pgHopMS * 2.9), TPS: round2(trfTPS), ErrorPct: round2(trfErr), Status: edgeStatus(pgHopMS), DataSource: "simulated", Label: fmt.Sprintf("Pool %.0f%%", dbConns)},
		{ID: "trf-kafka", Source: "transfer-svc", Target: "kafka-events", AvgMS: round2(math.Min(8, trfMS)), P95MS: 14, P99MS: 22, TPS: round2(trfTPS), ErrorPct: 0, Status: "mocked", DataSource: "simulated", Label: "async"},
	}

	return snap, services, edges
}

func inferLiveTopology(snap MetricSnapshot, flows []FlowDefinition) ([]ServiceHopMetric, []EdgeHopMetric) {
	services := make([]ServiceHopMetric, 0, len(flows)+1)
	edges := make([]EdgeHopMetric, 0, len(flows)+1)
	edges = append(edges, EdgeHopMetric{
		ID: "load-gw", Source: "perf-app", Target: "api-gateway",
		AvgMS: snap.All.AvgMS, P95MS: snap.All.P95MS, P99MS: snap.All.P99MS,
		TPS: snap.All.AchievedTPS, TargetTPS: snap.All.TargetTPS, ErrorPct: snap.All.ErrorRatePct,
		Status: "healthy", DataSource: "load_engine", Label: fmt.Sprintf("%.0f TPS", snap.All.AchievedTPS),
	})
	for _, f := range flows {
		bm := snap.ByFlow[f.Name]
		st := "healthy"
		if bm.P95MS >= 1000 || bm.ErrorRatePct >= 5 {
			st = "critical"
		} else if bm.P95MS >= 300 || bm.ErrorRatePct >= 1 {
			st = "warning"
		}
		services = append(services, ServiceHopMetric{
			Service: f.Service, AvgHopMS: bm.AvgMS, ErrorRatePct: bm.ErrorRatePct, TPS: bm.AchievedTPS,
		})
		edges = append(edges, EdgeHopMetric{
			ID: "gw-" + f.Service, Source: "api-gateway", Target: f.Service,
			AvgMS: bm.AvgMS, P95MS: bm.P95MS, P99MS: bm.P99MS,
			TPS: bm.AchievedTPS, TargetTPS: bm.TargetTPS, ErrorPct: bm.ErrorRatePct,
			Status: st, DataSource: "inferred", Label: fmt.Sprintf("%.0f TPS", bm.AchievedTPS),
		})
	}
	return services, edges
}
