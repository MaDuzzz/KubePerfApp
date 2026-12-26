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
	cfg      config.Config
	store    *db.Store
	box      *crypto.Box
	runner   *engine.Runner
	datasets *engine.DatasetRegistry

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
	promToken   string
	ollamaURL   string
	ollamaModel string
}

func defaultScenario(sim bool) engine.ScenarioConfig {
	return engine.ScenarioConfig{
		ID:           "core-payment-breakpoint",
		Name:         "Core Payment — Capacity Test",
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
				Name:      "Balance Inquiry",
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
				Name:      "Transaction History",
				Service:   "history-svc",
				WeightPct: 20,
				IsWrite:   false,
				Color:     "#2DD4BF",
				Steps: []engine.FlowStep{
					{Name: "Transactions", Method: "GET", Path: "/v1/transactions?page=1&size=20", Assert: []string{"status == 200", "$.code == 0"}},
				},
			},
			{
				Name:      "Fund Transfer",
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
	sc := defaultScenario(cfg.DefaultSimulate)
	s := &Server{
		cfg:         cfg,
		store:       store,
		box:         crypto.NewBox(cfg.AppSecret),
		runner:      engine.NewRunner(),
		datasets:    engine.NewDatasetRegistry(),
		subs:        make(map[chan engine.LiveEvent]struct{}),
		scenario:    sc,
		layouts:     make(map[string]db.TopologyLayout),
		promURL:     cfg.PrometheusURL,
		ollamaURL:   cfg.OllamaURL,
		ollamaModel: cfg.OllamaModel,
		lastRunID:   0,
		lastStatus:  "idle",
		lastMetrics: []engine.MetricSnapshot{},
		lastErrors:  []engine.ErrorSignature{},
		anomalies:   []engine.AnomalySnapshot{},
		k8sEvents:   []string{},
	}
	s.lastSvcs, s.lastEdges = buildIdleTopology(sc)
	if kc, err := k8s.NewInClusterClient(); err == nil {
		s.k8sClient = kc
		log.Println("K8s in-cluster ServiceAccount connected (read-only)")
	}
	return s
}

func buildIdleTopology(sc engine.ScenarioConfig) ([]engine.ServiceHopMetric, []engine.EdgeHopMetric) {
	svcs := []engine.ServiceHopMetric{
		{Service: "api-gateway", ReadyReplicas: 4, DesiredReplicas: 4},
		{Service: "inquiry-svc", ReadyReplicas: 4, DesiredReplicas: 4},
		{Service: "history-svc", ReadyReplicas: 3, DesiredReplicas: 3},
		{Service: "transfer-svc", ReadyReplicas: 3, DesiredReplicas: 3},
		{Service: "account-svc", ReadyReplicas: 4, DesiredReplicas: 4},
		{Service: "postgres-core", ReadyReplicas: 1, DesiredReplicas: 1},
	}
	wOf := func(svc string) float64 {
		for _, f := range sc.Flows {
			if f.Service == svc {
				return f.WeightPct
			}
		}
		return 0
	}
	edges := []engine.EdgeHopMetric{
		{ID: "load-gw", Source: "perf-app", Target: "api-gateway", Status: "healthy", DataSource: "idle", Label: "idle"},
		{ID: "gw-inq", Source: "api-gateway", Target: "inquiry-svc", Status: "healthy", DataSource: "idle", Label: fmt.Sprintf("%.0f%% mix", wOf("inquiry-svc"))},
		{ID: "gw-his", Source: "api-gateway", Target: "history-svc", Status: "healthy", DataSource: "idle", Label: fmt.Sprintf("%.0f%% mix", wOf("history-svc"))},
		{ID: "gw-trf", Source: "api-gateway", Target: "transfer-svc", Status: "healthy", DataSource: "idle", Label: fmt.Sprintf("%.0f%% mix", wOf("transfer-svc"))},
		{ID: "inq-redis", Source: "inquiry-svc", Target: "redis-balance", Status: "healthy", DataSource: "idle", Label: "idle"},
		{ID: "inq-pgro", Source: "inquiry-svc", Target: "postgres-ro", Status: "healthy", DataSource: "idle", Label: "idle"},
		{ID: "his-pgro", Source: "history-svc", Target: "postgres-ro", Status: "healthy", DataSource: "idle", Label: "idle"},
		{ID: "trf-acct", Source: "transfer-svc", Target: "account-svc", Status: "healthy", DataSource: "idle", Label: "idle"},
		{ID: "acct-pgc", Source: "account-svc", Target: "postgres-core", Status: "healthy", DataSource: "idle", Label: "idle"},
		{ID: "trf-kafka", Source: "transfer-svc", Target: "kafka-events", Status: "mocked", DataSource: "idle", Label: "async"},
	}
	return svcs, edges
}

func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", s.handleHealth)
	mux.HandleFunc("GET /api/state", s.handleState)
	mux.HandleFunc("GET /api/scenario", s.handleGetScenario)
	mux.HandleFunc("PUT /api/scenario", s.handlePutScenario)
	mux.HandleFunc("POST /api/runs/start", s.handleStartRun)
	mux.HandleFunc("POST /api/runs/stop", s.handleStopRun)
	mux.HandleFunc("POST /api/runs/clear", s.handleClearRun)
	mux.HandleFunc("GET /api/runs", s.handleListRuns)
	mux.HandleFunc("GET /api/stream", s.handleSSE)
	mux.HandleFunc("GET /api/topology/layout", s.handleGetLayout)
	mux.HandleFunc("PUT /api/topology/layout", s.handlePutLayout)
	mux.HandleFunc("POST /api/ai/analyze", s.handleAIAnalyze)
	mux.HandleFunc("GET /api/datasets", s.handleListDatasets)
	mux.HandleFunc("POST /api/datasets", s.handleUploadDataset)
	mux.HandleFunc("DELETE /api/datasets/{name}", s.handleDeleteDataset)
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
	if ev.Type == "finished" {
		for i := range s.lastEdges {
			s.lastEdges[i].TPS = 0
			s.lastEdges[i].Label = "idle"
		}
		for i := range s.lastSvcs {
			s.lastSvcs[i].TPS = 0
		}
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
		"datasets":           s.datasets.List(),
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
	if running, _ := s.runner.IsRunning(); !running && s.lastRunID == 0 {
		s.lastSvcs, s.lastEdges = buildIdleTopology(sc)
	}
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
	s.lastMetrics = []engine.MetricSnapshot{}
	s.lastErrors = []engine.ErrorSignature{}
	s.anomalies = []engine.AnomalySnapshot{}
	s.k8sEvents = []string{}
	s.lastReport = nil
	s.lastMD = ""
	s.lastStatus = "running"
	s.lastReason = ""
	s.healthyTPS = 0
	s.degradedTPS = 0
	s.breakingTPS = 0
	s.mu.Unlock()

	err = s.runner.Start(runID, sc, engine.RunnerCallbacks{
		Datasets: s.datasets,
		SampleInfra: func(ctx context.Context, ns string) []engine.ServiceHopMetric {
			s.mu.RLock()
			pURL, pTok := s.promURL, s.promToken
			s.mu.RUnlock()
			if pURL == "" {
				return nil
			}
			prov := telemetry.NewPrometheusProvider(pURL, pTok)
			qCtx, cancel := context.WithTimeout(ctx, 2*time.Second)
			defer cancel()
			tpl := telemetry.DefaultPromQLTemplates(ns)
			cpuMap := prov.QueryInstant(qCtx, tpl["cpu_usage_pct"], "pod")
			throtMap := prov.QueryInstant(qCtx, tpl["cpu_throttled_pct"], "pod")
			out := make([]engine.ServiceHopMetric, 0, len(cpuMap))
			for pod, cpu := range cpuMap {
				out = append(out, engine.ServiceHopMetric{
					Service:        pod,
					CPUPct:         cpu,
					CPUThrottlePct: throtMap[pod],
					ReadyReplicas:  1,
					DesiredReplicas: 1,
				})
			}
			return out
		},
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

func (s *Server) handleClearRun(w http.ResponseWriter, r *http.Request) {
	if running, _ := s.runner.IsRunning(); running {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "Stop active run before clearing"})
		return
	}
	s.mu.Lock()
	s.lastRunID = 0
	s.lastStatus = "idle"
	s.lastReason = ""
	s.lastMetrics = []engine.MetricSnapshot{}
	s.lastErrors = []engine.ErrorSignature{}
	s.anomalies = []engine.AnomalySnapshot{}
	s.k8sEvents = []string{}
	s.healthyTPS = 0
	s.degradedTPS = 0
	s.breakingTPS = 0
	s.lastReport = nil
	s.lastMD = ""
	s.lastSvcs, s.lastEdges = buildIdleTopology(s.scenario)
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"cleared": true})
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
	if s.lastRunID == 0 || len(s.lastMetrics) == 0 {
		s.mu.RUnlock()
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "No run data available. Start a test run in Builder first."})
		return
	}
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
		s.promToken = req.Token
	case "ollama", "vllm":
		s.ollamaURL = req.URL
		if req.Model != "" {
			s.ollamaModel = req.Model
		}
	}
	s.mu.Unlock()
	writeJSON(w, http.StatusOK, map[string]any{"saved": true})
}

func (s *Server) handleListDatasets(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, s.datasets.List())
}

func (s *Server) handleUploadDataset(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name string `json:"name"`
		Mode string `json:"mode"`
		CSV  string `json:"csv"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	info, err := s.datasets.PutCSV(req.Name, req.Mode, req.CSV)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	_ = s.store.SaveDataset(r.Context(), info)
	writeJSON(w, http.StatusOK, info)
}

func (s *Server) handleDeleteDataset(w http.ResponseWriter, r *http.Request) {
	name := r.PathValue("name")
	s.datasets.Delete(name)
	_ = s.store.DeleteDataset(r.Context(), name)
	writeJSON(w, http.StatusOK, map[string]any{"deleted": name})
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
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Kubernetes cluster not connected"})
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
