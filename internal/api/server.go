package api

import (
	"context"
	"embed"
	"encoding/json"
	"fmt"
	"io/fs"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/dungtm/kubeperfapp/internal/ai"
	"github.com/dungtm/kubeperfapp/internal/config"
	"github.com/dungtm/kubeperfapp/internal/crypto"
	"github.com/dungtm/kubeperfapp/internal/db"
	"github.com/dungtm/kubeperfapp/internal/engine"
	"github.com/dungtm/kubeperfapp/internal/k8s"
	"github.com/dungtm/kubeperfapp/internal/telemetry"
)

//go:embed all:webdist
var embeddedWeb embed.FS

type Server struct {
	cfg    config.Config
	store  *db.Store
	box    *crypto.Box
	runner *engine.Runner

	mu          sync.RWMutex
	subs        map[chan engine.LiveEvent]struct{}
	lastMetrics []engine.MetricSnapshot
	lastSvcs    []engine.ServiceHopMetric
	lastEdges   []engine.EdgeHopMetric
	lastErrors  []engine.ErrorSignature
	anomalies   []engine.AnomalySnapshot
	k8sEvents   []string
	lastRunID   int
	lastStatus  string
	lastReason  string
	healthyTPS  float64
	degradedTPS float64
	breakingTPS float64
	lastReport  *ai.ReportResult
	lastMD      string
	scenario    engine.ScenarioConfig
	layouts     map[string]db.TopologyLayout
	k8sClient   *k8s.Client
	promURL     string
	ollamaURL   string
	ollamaModel string
}

func defaultScenario(sim bool) engine.ScenarioConfig {
	return engine.ScenarioConfig{
		ID:           "core-payment-breakpoint",
		Name:         "Core Payment — Dò trần TPS & Traffic Mix",
		ClusterName:  "staging-core",
		Namespace:    "payment-core",
		BaseURL:      "https://api-gw.stg.internal",
		Mode:         "breakpoint",
		StartTPS:     200,
		StepTPS:      150,
		StepSeconds:  8,
		HardCapTPS:   1600,
		FixedTPS:     600,
		DurationSec:  120,
		DebounceSec:  5,
		SimulateMode: sim,
		StopRules: engine.StopRules{
			P95MaxMS:      2000,
			P99MaxMS:      5000,
			ErrorRateMax:  5,
			StopOnOOMKill: true,
		},
		Flows: []engine.FlowDefinition{
			{
				Name:      "Tra cứu số dư (Inquiry)",
				Service:   "inquiry-svc",
				WeightPct: 70,
				IsWrite:   false,
				Color:     "#3B82F6",
				Dataset:   "accounts_50k.csv",
				Steps: []engine.FlowStep{
					{Name: "Balance", Method: "GET", Path: "/v1/accounts/{{csv.acc_no}}/balance", Assert: []string{"status == 200"}},
				},
			},
			{
				Name:      "Lịch sử giao dịch (History)",
				Service:   "history-svc",
				WeightPct: 20,
				IsWrite:   false,
				Color:     "#2DD4BF",
				Steps: []engine.FlowStep{
					{Name: "Transactions", Method: "GET", Path: "/v1/transactions?page=1&size=20", Assert: []string{"status == 200", "$.code == 0"}},
				},
			},
			{
				Name:      "Chuyển tiền nội bộ (Transfer)",
				Service:   "transfer-svc",
				WeightPct: 10,
				IsWrite:   true,
				Color:     "#F59E0B",
				Steps: []engine.FlowStep{
					{Name: "Validate", Method: "POST", Path: "/v1/transfers/validate", Body: `{"amount":{{randomInt 10000 500000}}}`, Extract: map[string]string{"txRef": "$.data.ref"}},
					{Name: "Execute", Method: "POST", Path: "/v1/transfers", Body: `{"ref":"{{txRef}}","idempotencyKey":"{{uuid}}"}`, Headers: map[string]string{"X-Perf-Test": "true"}},
				},
			},
		},
	}
}

func NewServer(cfg config.Config, store *db.Store) *Server {
	s := &Server{
		cfg:         cfg,
		store:       store,
		box:         crypto.NewBox(cfg.AppSecret),
		runner:      engine.NewRunner(),
		subs:        make(map[chan engine.LiveEvent]struct{}),
		scenario:    defaultScenario(cfg.DefaultSimulate),
		layouts:     make(map[string]db.TopologyLayout),
		promURL:     cfg.PrometheusURL,
		ollamaURL:   cfg.OllamaURL,
		ollamaModel: cfg.OllamaModel,
		lastRunID:   104,
		lastStatus:  "auto_stopped",
		lastReason:  "p95 2,140ms / err 4.82% exceeded guardrail for 15s @ 950 TPS",
		healthyTPS:  720,
		degradedTPS: 868,
		breakingTPS: 950,
	}
	if kc, err := k8s.NewInClusterClient(); err == nil {
		s.k8sClient = kc
		log.Println("K8s in-cluster ServiceAccount connected (read-only)")
	}
	s.seedBaselineState()
	return s
}

func (s *Server) seedBaselineState() {
	now := time.Now().UTC().Add(-6 * time.Minute)
	points := []struct {
		t, a, p50, p90, p95, p99, err float64
	}{
		{200, 199, 32, 85, 118, 180, 0.05}, {200, 200, 34, 88, 124, 192, 0.06},
		{350, 348, 38, 102, 146, 224, 0.08}, {350, 349, 41, 112, 165, 250, 0.09},
		{500, 496, 48, 138, 210, 330, 0.11}, {500, 495, 52, 152, 240, 390, 0.12},
		{650, 646, 62, 195, 315, 520, 0.14}, {720, 718, 72, 240, 412, 740, 0.16},
		{800, 782, 105, 420, 790, 1390, 0.85}, {800, 768, 132, 540, 980, 1690, 1.35},
		{950, 890, 185, 1120, 1790, 2980, 3.10}, {950, 868, 210, 1480, 2140, 3620, 4.82},
		{950, 852, 195, 1390, 2050, 3410, 4.40}, {200, 198, 44, 120, 190, 310, 0.10},
	}
	for i, pt := range points {
		ts := now.Add(time.Duration(i*25) * time.Second)
		s.lastMetrics = append(s.lastMetrics, engine.MetricSnapshot{
			TS:         ts,
			ElapsedSec: i * 25,
			All: engine.FlowMetricBucket{
				FlowName: "__all__", TargetTPS: pt.t, AchievedTPS: pt.a, DroppedTPS: pt.t - pt.a,
				P50MS: pt.p50, P90MS: pt.p90, P95MS: pt.p95, P99MS: pt.p99, AvgMS: (pt.p50 + pt.p90) / 2,
				ErrorRatePct: pt.err,
				StatusCounts: map[string]int{"2xx": 33218, "504": 1284, "500": 312, "timeout": 86},
				HistBuckets:  []int{54, 22, 9, 5, 4, 4, 2},
			},
			ByFlow: map[string]engine.FlowMetricBucket{
				"Tra cứu số dư (Inquiry)":       {FlowName: "Tra cứu số dư (Inquiry)", TargetTPS: 665, AchievedTPS: 662, P50MS: 42, P90MS: 128, P95MS: 185, P99MS: 310, ErrorRatePct: 0.12},
				"Lịch sử giao dịch (History)":   {FlowName: "Lịch sử giao dịch (History)", TargetTPS: 190, AchievedTPS: 168, P50MS: 115, P90MS: 460, P95MS: 680, P99MS: 1240, ErrorRatePct: 2.26},
				"Chuyển tiền nội bộ (Transfer)": {FlowName: "Chuyển tiền nội bộ (Transfer)", TargetTPS: 95, AchievedTPS: 38, P50MS: 890, P90MS: 1980, P95MS: 2940, P99MS: 4810, ErrorRatePct: 16.8},
			},
			SelfCPUPct: 28, SelfMemMB: 412, OpenFDs: 1840,
		})
	}
	s.lastSvcs = []engine.ServiceHopMetric{
		{Service: "api-gateway", CPUPct: 42, MemPct: 34, ReadyReplicas: 4, DesiredReplicas: 4, AvgHopMS: 11, TPS: 868},
		{Service: "inquiry-svc", CPUPct: 38, MemPct: 41, ReadyReplicas: 4, DesiredReplicas: 4, AvgHopMS: 48, ErrorRatePct: 0.12, TPS: 662},
		{Service: "history-svc", CPUPct: 68, CPUThrottlePct: 8, MemPct: 56, ReadyReplicas: 3, DesiredReplicas: 3, AvgHopMS: 184, ErrorRatePct: 2.26, TPS: 168},
		{Service: "transfer-svc", CPUPct: 98, CPUThrottlePct: 41, MemPct: 71, ReadyReplicas: 5, DesiredReplicas: 6, AvgHopMS: 1840, ErrorRatePct: 16.8, TPS: 38},
		{Service: "account-svc", CPUPct: 74, MemPct: 62, ReadyReplicas: 4, DesiredReplicas: 4, AvgHopMS: 412, ErrorRatePct: 11.2, TPS: 38},
		{Service: "postgres-core", CPUPct: 67, MemPct: 76, ReadyReplicas: 1, DesiredReplicas: 1, DBConnsPct: 98, DBWaitQueue: 44, AvgHopMS: 1280, TPS: 38},
	}
	s.lastEdges = []engine.EdgeHopMetric{
		{ID: "load-gw", Source: "perf-app", Target: "api-gateway", AvgMS: 264, P95MS: 2140, P99MS: 3620, TPS: 868, TargetTPS: 950, ErrorPct: 4.82, Status: "healthy", DataSource: "load_engine", Label: "868 TPS"},
		{ID: "gw-inq", Source: "api-gateway", Target: "inquiry-svc", AvgMS: 48, P95MS: 185, P99MS: 310, TPS: 662, TargetTPS: 665, ErrorPct: 0.12, Status: "healthy", DataSource: "mesh", Label: "662 TPS (70%)"},
		{ID: "gw-his", Source: "api-gateway", Target: "history-svc", AvgMS: 184, P95MS: 680, P99MS: 1240, TPS: 168, TargetTPS: 190, ErrorPct: 2.26, Status: "warning", DataSource: "mesh", Label: "168 TPS (20%)"},
		{ID: "gw-trf", Source: "api-gateway", Target: "transfer-svc", AvgMS: 1840, P95MS: 2940, P99MS: 4810, TPS: 38, TargetTPS: 95, ErrorPct: 16.8, Status: "critical", DataSource: "mesh", Label: "38/95 · 16.8% err"},
		{ID: "inq-redis", Source: "inquiry-svc", Target: "redis-balance", AvgMS: 6, P95MS: 11, P99MS: 18, TPS: 582, ErrorPct: 0, Status: "healthy", DataSource: "otel", Label: "hit 88%"},
		{ID: "inq-pgro", Source: "inquiry-svc", Target: "postgres-ro", AvgMS: 14, P95MS: 28, P99MS: 45, TPS: 80, ErrorPct: 0, Status: "healthy", DataSource: "otel", Label: "miss 12%"},
		{ID: "his-pgro", Source: "history-svc", Target: "postgres-ro", AvgMS: 92, P95MS: 210, P99MS: 390, TPS: 168, ErrorPct: 0.4, Status: "warning", DataSource: "otel", Label: "168 q/s"},
		{ID: "trf-acct", Source: "transfer-svc", Target: "account-svc", AvgMS: 412, P95MS: 780, P99MS: 1140, TPS: 38, ErrorPct: 11.2, Status: "warning", DataSource: "mesh", Label: "CPU throttle"},
		{ID: "acct-pgc", Source: "account-svc", Target: "postgres-core", AvgMS: 1280, P95MS: 2410, P99MS: 3890, TPS: 38, ErrorPct: 16.8, Status: "critical", DataSource: "otel", Label: "Pool 98/100"},
		{ID: "trf-kafka", Source: "transfer-svc", Target: "kafka-events", AvgMS: 8, P95MS: 14, P99MS: 22, TPS: 38, ErrorPct: 0, Status: "mocked", DataSource: "simulated", Label: "async/mock"},
	}
	t0 := now.Add(4 * time.Minute)
	s.lastErrors = []engine.ErrorSignature{
		{
			SignatureHash: "sig504a1", FlowName: "Chuyển tiền nội bộ (Transfer)", Method: "POST", Endpoint: "/v1/transfers",
			StatusCode: 504, ErrorType: "HTTP_504", SummaryMsg: "upstream request timeout (pool wait > 5s)",
			HitCount: 1284, FirstSeen: t0, LastSeen: t0.Add(23 * time.Second),
			Samples: []engine.ErrorSample{{
				Timestamp: t0.Add(6 * time.Second), RequestMethod: "POST", RequestURL: "https://api-gw.stg.internal/v1/transfers",
				RequestHeaders:  map[string]string{"Authorization": "Bearer ••••••••8f2a [REDACTED]", "X-Perf-Test": "true"},
				RequestBody:     `{"fromAccount":"1000293847","toAccount":"1000991234","amount":125000}`,
				StatusCode:      504,
				ResponseHeaders: map[string]string{"content-type": "application/json", "x-envoy-upstream-service-time": "5001"},
				ResponseBody:    "{\n  \"code\": \"UPSTREAM_TIMEOUT\",\n  \"message\": \"transfer-service did not respond within 5000ms\",\n  \"upstream_pod\": \"transfer-svc-7d98b6c4f-xk2lm\",\n  \"request_id\": \"req_01JFM89K4E2X71\"\n}",
				TraceID:         "9a4f2c71d80e44b108",
				Timing:          engine.TimingBreakdown{DNSMS: 1, TCPMS: 4, TLSMS: 6, TTFBMS: 4990, DownloadMS: 2, TotalMS: 5003},
			}},
		},
		{
			SignatureHash: "sig500b2", FlowName: "Chuyển tiền nội bộ (Transfer)", Method: "POST", Endpoint: "/v1/transfers",
			StatusCode: 500, ErrorType: "HTTP_500", SummaryMsg: "SQLTransientConnectionException: Connection is not available",
			HitCount: 312, FirstSeen: t0.Add(3 * time.Second), LastSeen: t0.Add(22 * time.Second),
			Samples: []engine.ErrorSample{{
				Timestamp: t0.Add(9 * time.Second), RequestMethod: "POST", RequestURL: "https://api-gw.stg.internal/v1/transfers",
				StatusCode:   500,
				ResponseBody: "{\n  \"code\": \"DB_POOL_EXHAUSTED\",\n  \"message\": \"HikariPool-1 - Connection is not available\"\n}",
				TraceID:      "41ce90a3b71f09ab21",
				Timing:       engine.TimingBreakdown{DNSMS: 1, TCPMS: 3, TLSMS: 5, TTFBMS: 3001, DownloadMS: 1, TotalMS: 3011},
			}},
		},
		{
			SignatureHash: "sigto0c3", FlowName: "Lịch sử giao dịch (History)", Method: "GET", Endpoint: "/v1/transactions",
			StatusCode: 0, ErrorType: "TIMEOUT", SummaryMsg: "context deadline exceeded (client 5000ms)",
			HitCount: 86, FirstSeen: t0.Add(7 * time.Second), LastSeen: t0.Add(21 * time.Second),
			Samples: []engine.ErrorSample{{
				Timestamp: t0.Add(11 * time.Second), RequestMethod: "GET", RequestURL: "https://api-gw.stg.internal/v1/transactions?page=1&size=20",
				StatusCode:   0,
				ResponseBody: "{\n  \"error\": \"context deadline exceeded\"\n}",
				TraceID:      "77aa21f4c1009b2211",
				Timing:       engine.TimingBreakdown{DNSMS: 1, TCPMS: 3, TLSMS: 5, TTFBMS: 4990, TotalMS: 5000},
			}},
		},
	}
	s.k8sEvents = []string{
		"05:19:02 HPA CPU utilization 94% > target 70% → desired transfer-svc 3 → 5",
		"05:22:18 Readiness probe delayed on transfer-svc-xk2lm (timeout)",
		"05:28:44 Pod mới thứ 6 đã Ready (tổng độ trễ scale: 48s)",
	}
	s.anomalies = []engine.AnomalySnapshot{
		{
			Code: "SPK-01", Severity: "warning",
			WindowStart: t0.Add(-90 * time.Second), WindowPeak: t0.Add(-78 * time.Second), WindowEnd: t0.Add(-65 * time.Second),
			TriggerMsg:  "p95 jumped +140% (315ms → 790ms) @ 800 TPS",
			LoadMetrics: map[string]any{"target_tps": 800, "achieved_tps": 782, "p95_ms": 790, "p99_ms": 1390, "error_rate": 0.85},
			K8sDelta:    map[string]any{"transfer-svc": map[string]any{"cpu_pct": 82.0, "throttle_pct": 14.0}},
			K8sEvents:   []string{"03:46:11 HPA evaluating CPU spike on transfer-svc"},
		},
		{
			Code: "SPK-02", Severity: "critical",
			WindowStart: t0, WindowPeak: t0.Add(6 * time.Second), WindowEnd: t0.Add(24 * time.Second),
			TriggerMsg:  "p95 2,140ms (> 2,000ms Stop Guardrail) · Error 4.82%",
			LoadMetrics: map[string]any{"target_tps": 950, "achieved_tps": 868, "dropped_tps": 82, "p50_ms": 210, "p90_ms": 1480, "p95_ms": 2140, "p99_ms": 3620, "error_rate": 4.82},
			K8sDelta: map[string]any{
				"transfer-svc":  map[string]any{"cpu_pct": 98.0, "throttle_pct": 41.4, "mem_pct": 71.0, "ready_replicas": 5, "desired_replicas": 6},
				"inquiry-svc":   map[string]any{"cpu_pct": 38.0, "throttle_pct": 0.0, "mem_pct": 41.0, "ready_replicas": 4},
				"postgres-core": map[string]any{"db_conns_pct": 98.0, "db_wait_queue": 44, "lock_waits_per_sec": 18.6},
			},
			TopErrors: s.lastErrors,
			K8sEvents: s.k8sEvents,
		},
	}
	pack := ai.BuildEvidencePack(s.lastRunID, s.scenario.Name, s.scenario.Namespace, s.lastReason, s.healthyTPS, s.degradedTPS, s.breakingTPS, s.anomalies, s.lastErrors)
	s.lastReport, s.lastMD = ai.Analyze(context.Background(), "", s.ollamaModel, pack)
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/state", s.handleState)
	mux.HandleFunc("GET /api/scenario", s.handleGetScenario)
	mux.HandleFunc("PUT /api/scenario", s.handlePutScenario)
	mux.HandleFunc("POST /api/runs/start", s.handleStartRun)
	mux.HandleFunc("POST /api/runs/stop", s.handleStopRun)
	mux.HandleFunc("GET /api/runs", s.handleListRuns)
	mux.HandleFunc("GET /api/stream", s.handleSSE)
	mux.HandleFunc("GET /api/topology/layout", s.handleGetLayout)
	mux.HandleFunc("PUT /api/topology/layout", s.handlePutLayout)
	mux.HandleFunc("POST /api/ai/analyze", s.handleAIAnalyze)
	mux.HandleFunc("GET /api/datasources", s.handleListDatasources)
	mux.HandleFunc("POST /api/datasources", s.handleSaveDatasource)
	mux.HandleFunc("POST /api/k8s/connect", s.handleConnectK8s)
	mux.HandleFunc("GET /api/k8s/discover", s.handleK8sDiscover)
	mux.HandleFunc("POST /api/prometheus/discover", s.handlePromDiscover)

	// Embedded React SPA static handler
	distFS, err := fs.Sub(embeddedWeb, "webdist")
	if err != nil {
		log.Fatalf("embed sub failed: %v", err)
	}
	fileServer := http.FileServer(http.FS(distFS))
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/api/") {
			http.NotFound(w, r)
			return
		}
		path := strings.TrimPrefix(r.URL.Path, "/")
		if path != "" {
			if _, err := fs.Stat(distFS, path); err == nil {
				fileServer.ServeHTTP(w, r)
				return
			}
		}
		idx, err := fs.ReadFile(distFS, "index.html")
		if err != nil {
			http.Error(w, "UI build not found", http.StatusNotFound)
			return
		}
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		_, _ = w.Write(idx)
	})
	return withCORS(mux)
}

func withCORS(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func (s *Server) broadcast(ev engine.LiveEvent) {
	s.mu.Lock()
	if ev.Metric != nil {
		s.lastMetrics = append(s.lastMetrics, *ev.Metric)
		if len(s.lastMetrics) > 300 {
			s.lastMetrics = s.lastMetrics[len(s.lastMetrics)-300:]
		}
	}
	if len(ev.Services) > 0 {
		s.lastSvcs = ev.Services
	}
	if len(ev.Edges) > 0 {
		s.lastEdges = ev.Edges
	}
	if len(ev.Errors) > 0 {
		s.lastErrors = ev.Errors
	}
	if ev.Anomaly != nil {
		s.anomalies = append(s.anomalies, *ev.Anomaly)
	}
	if ev.K8sEvent != "" {
		s.k8sEvents = append(s.k8sEvents, ev.K8sEvent)
	}
	if ev.Status != "" {
		s.lastStatus = ev.Status
	}
	if ev.StopReason != "" {
		s.lastReason = ev.StopReason
	}
	if ev.HealthyMaxTPS > 0 {
		s.healthyTPS = ev.HealthyMaxTPS
	}
	if ev.DegradedTPS > 0 {
		s.degradedTPS = ev.DegradedTPS
	}
	if ev.BreakingTPS > 0 {
		s.breakingTPS = ev.BreakingTPS
	}
	chans := make([]chan engine.LiveEvent, 0, len(s.subs))
	for ch := range s.subs {
		chans = append(chans, ch)
	}
	s.mu.Unlock()

	for _, ch := range chans {
		select {
		case ch <- ev:
		default:
		}
	}
}

func (s *Server) handleHealth(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), 2*time.Second)
	defer cancel()
	running, runID := s.runner.IsRunning()
	writeJSON(w, http.StatusOK, map[string]any{
		"app":          "ok",
		"timescaledb":  s.store.Healthy(ctx),
		"k8s_connected": s.k8sClient != nil,
		"prometheus":   s.promURL != "",
		"ollama_url":   s.ollamaURL,
		"ollama_model": s.ollamaModel,
		"running":      running,
		"active_run":   runID,
	})
}

func (s *Server) handleState(w http.ResponseWriter, r *http.Request) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	running, activeID := s.runner.IsRunning()
	writeJSON(w, http.StatusOK, map[string]any{
		"run_id":             s.lastRunID,
		"running":            running,
		"active_run_id":      activeID,
		"status":             s.lastStatus,
		"stop_reason":        s.lastReason,
		"healthy_max_tps":    s.healthyTPS,
		"degraded_max_tps":   s.degradedTPS,
		"breaking_point_tps": s.breakingTPS,
		"scenario":           s.scenario,
		"metrics":            s.lastMetrics,
		"services":           s.lastSvcs,
		"edges":              s.lastEdges,
		"errors":             s.lastErrors,
		"anomalies":          s.anomalies,
		"k8s_events":         s.k8sEvents,
		"ai_report":          s.lastReport,
		"ai_markdown":        s.lastMD,
		"allowed_namespaces": s.cfg.AllowedNamespaces,
	})
}

func (s *Server) handleGetScenario(w http.ResponseWriter, r *http.Request) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	writeJSON(w, http.StatusOK, s.scenario)
}

func (s *Server) handlePutScenario(w http.ResponseWriter, r *http.Request) {
	var sc engine.ScenarioConfig
	if err := json.NewDecoder(r.Body).Decode(&sc); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	s.mu.Lock()
	s.scenario = sc
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, sc)
}

func (s *Server) handleStartRun(w http.ResponseWriter, r *http.Request) {
	var sc engine.ScenarioConfig
	if err := json.NewDecoder(r.Body).Decode(&sc); err == nil && sc.Name != "" {
		s.mu.Lock()
		s.scenario = sc
		s.mu.Unlock()
	} else {
		s.mu.RLock()
		sc = s.scenario
		s.mu.RUnlock()
	}

	// Enforce namespace safety allowlist for real target runs
	if !sc.SimulateMode && len(s.cfg.AllowedNamespaces) > 0 {
		allowed := false
		for _, ns := range s.cfg.AllowedNamespaces {
			if strings.EqualFold(strings.TrimSpace(ns), strings.TrimSpace(sc.Namespace)) {
				allowed = true
				break
			}
		}
		if !allowed {
			writeJSON(w, http.StatusForbidden, map[string]string{
				"error": fmt.Sprintf("namespace '%s' is blocked by ALLOWED_NAMESPACES guardrail", sc.Namespace),
			})
			return
		}
	}

	runID, err := s.store.CreateRun(r.Context(), sc)
	if err != nil {
		runID = int(time.Now().Unix() % 10000)
	}

	s.mu.Lock()
	s.lastRunID = runID
	s.lastMetrics = nil
	s.lastErrors = nil
	s.anomalies = nil
	s.k8sEvents = nil
	s.lastStatus = "running"
	s.lastReason = ""
	s.healthyTPS = 0
	s.degradedTPS = 0
	s.breakingTPS = 0
	s.mu.Unlock()

	err = s.runner.Start(runID, sc, engine.RunnerCallbacks{
		OnEvent: func(ev engine.LiveEvent) {
			s.broadcast(ev)
			if ev.Metric != nil {
				go func(id int, m engine.MetricSnapshot, sv []engine.ServiceHopMetric) {
					ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
					defer cancel()
					s.store.InsertMetric(ctx, id, m)
					if len(sv) > 0 {
						s.store.InsertInfraMetrics(ctx, id, m.TS, sv)
					}
				}(runID, *ev.Metric, ev.Services)
			}
		},
		OnFinish: func(status, stopReason string, healthy, degraded, breaking, peakP95, peakP99, peakErr float64, errs []engine.ErrorSignature, anoms []engine.AnomalySnapshot) {
			ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
			defer cancel()
			s.store.FinishRun(ctx, runID, status, stopReason, healthy, degraded, breaking, peakP95, peakP99, peakErr, errs, anoms)
		},
	})
	if err != nil {
		writeJSON(w, http.StatusConflict, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"run_id": runID, "status": "running"})
}

func (s *Server) handleStopRun(w http.ResponseWriter, r *http.Request) {
	ok := s.runner.Stop()
	writeJSON(w, http.StatusOK, map[string]any{"stopped": ok})
}

func (s *Server) handleListRuns(w http.ResponseWriter, r *http.Request) {
	runs, err := s.store.ListRuns(r.Context(), 30)
	if err != nil {
		writeJSON(w, http.StatusOK, []db.RunRecord{})
		return
	}
	writeJSON(w, http.StatusOK, runs)
}

func (s *Server) handleSSE(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")

	ch := make(chan engine.LiveEvent, 64)
	s.mu.Lock()
	s.subs[ch] = struct{}{}
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		delete(s.subs, ch)
		s.mu.Unlock()
	}()

	_, _ = fmt.Fprintf(w, ": connected\n\n")
	flusher.Flush()

	heartbeat := time.NewTicker(15 * time.Second)
	defer heartbeat.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-heartbeat.C:
			_, _ = fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		case ev := <-ch:
			b, _ := json.Marshal(ev)
			_, _ = fmt.Fprintf(w, "data: %s\n\n", b)
			flusher.Flush()
		}
	}
}

func (s *Server) handleGetLayout(w http.ResponseWriter, r *http.Request) {
	key := r.URL.Query().Get("key")
	if key == "" {
		key = "payment-core"
	}
	if l, err := s.store.GetTopologyLayout(r.Context(), key); err == nil && l != nil {
		writeJSON(w, http.StatusOK, l)
		return
	}
	s.mu.RLock()
	l, ok := s.layouts[key]
	s.mu.RUnlock()
	if ok {
		writeJSON(w, http.StatusOK, l)
		return
	}
	writeJSON(w, http.StatusOK, db.TopologyLayout{LayoutKey: key, Nodes: map[string]map[string]float64{}, Zoom: 1.0})
}

func (s *Server) handlePutLayout(w http.ResponseWriter, r *http.Request) {
	var layout db.TopologyLayout
	if err := json.NewDecoder(r.Body).Decode(&layout); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if layout.LayoutKey == "" {
		layout.LayoutKey = "payment-core"
	}
	s.mu.Lock()
	s.layouts[layout.LayoutKey] = layout
	s.mu.Unlock()
	_ = s.store.SaveTopologyLayout(r.Context(), layout)
	writeJSON(w, http.StatusOK, map[string]any{"saved": true, "layout_key": layout.LayoutKey})
}

func (s *Server) handleAIAnalyze(w http.ResponseWriter, r *http.Request) {
	s.mu.RLock()
	pack := ai.BuildEvidencePack(s.lastRunID, s.scenario.Name, s.scenario.Namespace, s.lastReason, s.healthyTPS, s.degradedTPS, s.breakingTPS, s.anomalies, s.lastErrors)
	url := s.ollamaURL
	model := s.ollamaModel
	s.mu.RUnlock()

	ctx, cancel := context.WithTimeout(r.Context(), 50*time.Second)
	defer cancel()
	rep, md := ai.Analyze(ctx, url, model, pack)
	s.mu.Lock()
	s.lastReport = rep
	s.lastMD = md
	runID := s.lastRunID
	s.mu.Unlock()

	s.store.SaveAIReport(r.Context(), runID, pack, rep, md)
	writeJSON(w, http.StatusOK, map[string]any{"report": rep, "markdown": md, "evidence": pack})
}

func (s *Server) handleListDatasources(w http.ResponseWriter, r *http.Request) {
	ds, _ := s.store.ListDatasources(r.Context())
	writeJSON(w, http.StatusOK, ds)
}

func (s *Server) handleSaveDatasource(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kind  string `json:"kind"`
		Name  string `json:"name"`
		URL   string `json:"url"`
		Model string `json:"model"`
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	enc, _ := s.box.Encrypt(req.Token)
	_ = s.store.SaveDatasource(r.Context(), req.Kind, req.Name, req.URL, req.Model, enc)

	s.mu.Lock()
	switch req.Kind {
	case "prometheus":
		s.promURL = req.URL
	case "ollama", "vllm":
		s.ollamaURL = req.URL
		if req.Model != "" {
			s.ollamaModel = req.Model
		}
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"saved": true})
}

func (s *Server) handleConnectK8s(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Kubeconfig string `json:"kubeconfig"`
		InCluster  bool   `json:"in_cluster"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	var kc *k8s.Client
	var err error
	if req.InCluster {
		kc, err = k8s.NewInClusterClient()
	} else {
		kc, err = k8s.NewFromKubeconfig(req.Kubeconfig)
	}
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	nss, err := kc.ListNamespaces(r.Context())
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	s.mu.Lock()
	s.k8sClient = kc
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"connected": true, "namespaces": nss})
}

func (s *Server) handleK8sDiscover(w http.ResponseWriter, r *http.Request) {
	ns := r.URL.Query().Get("namespace")
	if ns == "" {
		ns = "payment-core"
	}
	s.mu.RLock()
	kc := s.k8sClient
	s.mu.RUnlock()
	if kc == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Chưa kết nối K8s cluster"})
		return
	}
	res, err := kc.DiscoverNamespace(r.Context(), ns)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) handlePromDiscover(w http.ResponseWriter, r *http.Request) {
	var req struct {
		URL       string `json:"url"`
		Namespace string `json:"namespace"`
		Token     string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	prov := telemetry.NewPrometheusProvider(req.URL, req.Token)
	res, err := prov.DiscoverNamespace(r.Context(), req.Namespace)
	if err != nil {
		writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
		return
	}
	s.mu.Lock()
	s.promURL = req.URL
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"discovery": res, "templates": telemetry.DefaultPromQLTemplates(req.Namespace)})
}
