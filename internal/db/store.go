package db

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/dungtm/kubeperfapp/internal/ai"
	"github.com/dungtm/kubeperfapp/internal/engine"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Store struct {
	pool *pgxpool.Pool
}

type RunRecord struct {
	ID               int                    `json:"id"`
	ScenarioID       string                 `json:"scenario_id"`
	ScenarioName     string                 `json:"scenario_name"`
	ClusterName      string                 `json:"cluster_name"`
	Namespace        string                 `json:"namespace"`
	Status           string                 `json:"status"`
	StopReason       string                 `json:"stop_reason"`
	HealthyMaxTPS    float64                `json:"healthy_max_tps"`
	DegradedTPS      float64                `json:"degraded_max_tps"`
	BreakingTPS      float64                `json:"breaking_point_tps"`
	PeakP95MS        float64                `json:"peak_p95_ms"`
	PeakP99MS        float64                `json:"peak_p99_ms"`
	PeakErrorRate    float64                `json:"peak_error_rate"`
	StartedAt        time.Time              `json:"started_at"`
	EndedAt          *time.Time             `json:"ended_at,omitempty"`
}

type TopologyLayout struct {
	LayoutKey string                       `json:"layout_key"`
	Nodes     map[string]map[string]float64 `json:"nodes"`
	Zoom      float64                      `json:"zoom"`
}

type DatasourceRecord struct {
	ID      string `json:"id"`
	Kind    string `json:"kind"`
	Name    string `json:"name"`
	URL     string `json:"url"`
	Model   string `json:"model"`
	Enabled bool   `json:"enabled"`
}

func Connect(ctx context.Context, dsn string) (*Store, error) {
	if dsn == "" {
		return nil, fmt.Errorf("DATABASE_URL is empty")
	}
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	s := &Store{pool: pool}
	if err := s.runMigrations(ctx); err != nil {
		log.Printf("migration warning: %v", err)
	}
	return s, nil
}

func (s *Store) Close() {
	if s != nil && s.pool != nil {
		s.pool.Close()
	}
}

func (s *Store) Healthy(ctx context.Context) bool {
	if s == nil || s.pool == nil {
		return false
	}
	return s.pool.Ping(ctx) == nil
}

func (s *Store) runMigrations(ctx context.Context) error {
	for _, path := range []string{"/app/migrations/001_init.sql", "db/migrations/001_init.sql"} {
		data, err := os.ReadFile(path)
		if err == nil {
			_, err = s.pool.Exec(ctx, string(data))
			return err
		}
	}
	return nil
}

func (s *Store) CreateRun(ctx context.Context, cfg engine.ScenarioConfig) (int, error) {
	if s == nil || s.pool == nil {
		return int(time.Now().Unix() % 10000), nil
	}
	cfgJSON, _ := json.Marshal(cfg)
	var id int
	err := s.pool.QueryRow(ctx, `
		INSERT INTO test_runs (scenario_name, cluster_name, namespace, status, config_snapshot)
		VALUES ($1, $2, $3, 'running', $4) RETURNING id
	`, cfg.Name, cfg.ClusterName, cfg.Namespace, cfgJSON).Scan(&id)
	return id, err
}

func (s *Store) InsertMetric(ctx context.Context, runID int, snap engine.MetricSnapshot) {
	if s == nil || s.pool == nil {
		return
	}
	sc, _ := json.Marshal(snap.All.StatusCounts)
	hb, _ := json.Marshal(snap.All.HistBuckets)
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO run_metrics (ts, run_id, flow_name, target_tps, achieved_tps, dropped_tps, p50_ms, p90_ms, p95_ms, p99_ms, avg_ms, error_rate_pct, status_counts, hist_buckets, self_cpu_pct, self_mem_mb, open_fds)
		VALUES ($1,$2,'__all__',$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
	`, snap.TS, runID, snap.All.TargetTPS, snap.All.AchievedTPS, snap.All.DroppedTPS,
		snap.All.P50MS, snap.All.P90MS, snap.All.P95MS, snap.All.P99MS, snap.All.AvgMS, snap.All.ErrorRatePct,
		sc, hb, snap.SelfCPUPct, snap.SelfMemMB, snap.OpenFDs)
}

func (s *Store) InsertInfraMetrics(ctx context.Context, runID int, ts time.Time, svcs []engine.ServiceHopMetric) {
	if s == nil || s.pool == nil {
		return
	}
	for _, sv := range svcs {
		_, _ = s.pool.Exec(ctx, `
			INSERT INTO infra_metrics (ts, run_id, service_name, cpu_pct, cpu_throttle_pct, mem_pct, ready_replicas, desired_replicas, db_conns_pct, db_wait_queue, avg_hop_ms, error_rate_pct)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
		`, ts, runID, sv.Service, sv.CPUPct, sv.CPUThrottlePct, sv.MemPct, sv.ReadyReplicas, sv.DesiredReplicas, sv.DBConnsPct, sv.DBWaitQueue, sv.AvgHopMS, sv.ErrorRatePct)
	}
}

func (s *Store) FinishRun(ctx context.Context, runID int, status, stopReason string, healthy, degraded, breaking, peakP95, peakP99, peakErr float64, errs []engine.ErrorSignature, anoms []engine.AnomalySnapshot) {
	if s == nil || s.pool == nil {
		return
	}
	_, _ = s.pool.Exec(ctx, `
		UPDATE test_runs
		SET status=$2, stop_reason=$3, healthy_max_tps=$4, degraded_max_tps=$5, breaking_point_tps=$6,
		    peak_p95_ms=$7, peak_p99_ms=$8, peak_error_rate=$9, ended_at=NOW()
		WHERE id=$1
	`, runID, status, stopReason, healthy, degraded, breaking, peakP95, peakP99, peakErr)

	for _, e := range errs {
		samples, _ := json.Marshal(e.Samples)
		_, _ = s.pool.Exec(ctx, `
			INSERT INTO error_signatures (run_id, signature_hash, flow_name, method, endpoint, status_code, error_type, summary_msg, hit_count, first_seen, last_seen, samples_json)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
			ON CONFLICT (run_id, signature_hash) DO UPDATE SET hit_count=EXCLUDED.hit_count, last_seen=EXCLUDED.last_seen, samples_json=EXCLUDED.samples_json
		`, runID, e.SignatureHash, e.FlowName, e.Method, e.Endpoint, e.StatusCode, e.ErrorType, e.SummaryMsg, e.HitCount, e.FirstSeen, e.LastSeen, samples)
	}
	for _, a := range anoms {
		b, _ := json.Marshal(a)
		_, _ = s.pool.Exec(ctx, `
			INSERT INTO anomaly_snapshots (run_id, anomaly_code, severity, window_start, window_peak, window_end, trigger_msg, snapshot_json)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
		`, runID, a.Code, a.Severity, a.WindowStart, a.WindowPeak, a.WindowEnd, a.TriggerMsg, b)
	}
}

func (s *Store) SaveAIReport(ctx context.Context, runID int, pack ai.EvidencePack, rep *ai.ReportResult, md string) {
	if s == nil || s.pool == nil {
		return
	}
	evB, _ := json.Marshal(pack)
	rpB, _ := json.Marshal(rep)
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO ai_reports (run_id, provider, model, evidence_json, report_json, markdown, duration_ms)
		VALUES ($1,$2,$3,$4,$5,$6,$7)
	`, runID, rep.Provider, rep.Model, evB, rpB, md, rep.DurationMS)
}

func (s *Store) ListRuns(ctx context.Context, limit int) ([]RunRecord, error) {
	if s == nil || s.pool == nil {
		return []RunRecord{}, nil
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, scenario_name, cluster_name, namespace, status, stop_reason,
		       healthy_max_tps, degraded_max_tps, breaking_point_tps, peak_p95_ms, peak_p99_ms, peak_error_rate,
		       started_at, ended_at
		FROM test_runs ORDER BY id DESC LIMIT $1
	`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]RunRecord, 0)
	for rows.Next() {
		var r RunRecord
		if err := rows.Scan(&r.ID, &r.ScenarioName, &r.ClusterName, &r.Namespace, &r.Status, &r.StopReason,
			&r.HealthyMaxTPS, &r.DegradedTPS, &r.BreakingTPS, &r.PeakP95MS, &r.PeakP99MS, &r.PeakErrorRate,
			&r.StartedAt, &r.EndedAt); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}

func (s *Store) SaveTopologyLayout(ctx context.Context, layout TopologyLayout) error {
	if s == nil || s.pool == nil {
		return nil
	}
	nb, _ := json.Marshal(layout.Nodes)
	_, err := s.pool.Exec(ctx, `
		INSERT INTO topology_layouts (layout_key, nodes_json, zoom, updated_at)
		VALUES ($1,$2,$3,NOW())
		ON CONFLICT (layout_key) DO UPDATE SET nodes_json=EXCLUDED.nodes_json, zoom=EXCLUDED.zoom, updated_at=NOW()
	`, layout.LayoutKey, nb, layout.Zoom)
	return err
}

func (s *Store) GetTopologyLayout(ctx context.Context, key string) (*TopologyLayout, error) {
	if s == nil || s.pool == nil {
		return nil, nil
	}
	var raw []byte
	var zoom float64
	err := s.pool.QueryRow(ctx, `SELECT nodes_json, zoom FROM topology_layouts WHERE layout_key=$1`, key).Scan(&raw, &zoom)
	if err != nil {
		return nil, err
	}
	var nodes map[string]map[string]float64
	_ = json.Unmarshal(raw, &nodes)
	return &TopologyLayout{LayoutKey: key, Nodes: nodes, Zoom: zoom}, nil
}

func (s *Store) SaveDatasource(ctx context.Context, kind, name, url, model string, tokenEnc []byte) error {
	if s == nil || s.pool == nil {
		return nil
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO datasources (kind, name, url, model, token_enc)
		VALUES ($1,$2,$3,$4,$5)
	`, kind, name, url, model, tokenEnc)
	return err
}

func (s *Store) SaveDataset(ctx context.Context, info engine.DatasetInfo) error {
	if s == nil || s.pool == nil {
		return nil
	}
	cols, _ := json.Marshal(info.Columns)
	samples, _ := json.Marshal(info.SampleRows)
	_, err := s.pool.Exec(ctx, `
		INSERT INTO datasets (name, mode, columns_json, row_count, sample_rows)
		VALUES ($1,$2,$3,$4,$5)
		ON CONFLICT (name) DO UPDATE SET mode=EXCLUDED.mode, columns_json=EXCLUDED.columns_json, row_count=EXCLUDED.row_count, sample_rows=EXCLUDED.sample_rows
	`, info.Name, info.Mode, cols, info.RowCount, samples)
	return err
}

func (s *Store) DeleteDataset(ctx context.Context, name string) error {
	if s == nil || s.pool == nil {
		return nil
	}
	_, err := s.pool.Exec(ctx, `DELETE FROM datasets WHERE name=$1`, name)
	return err
}

func (s *Store) ListDatasources(ctx context.Context) ([]DatasourceRecord, error) {
	if s == nil || s.pool == nil {
		return []DatasourceRecord{}, nil
	}
	rows, err := s.pool.Query(ctx, `SELECT id::text, kind, name, url, model, enabled FROM datasources ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]DatasourceRecord, 0)
	for rows.Next() {
		var r DatasourceRecord
		if err := rows.Scan(&r.ID, &r.Kind, &r.Name, &r.URL, &r.Model, &r.Enabled); err == nil {
			out = append(out, r)
		}
	}
	return out, nil
}
