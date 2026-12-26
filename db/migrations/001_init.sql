-- KubePulse Perf — PostgreSQL 16 + TimescaleDB Schema
CREATE EXTENSION IF NOT EXISTS timescaledb;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Connected Kubernetes Clusters
CREATE TABLE IF NOT EXISTS clusters (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    in_cluster      BOOLEAN NOT NULL DEFAULT FALSE,
    kubeconfig_enc  BYTEA,
    api_server      TEXT NOT NULL DEFAULT '',
    allowed_ns      TEXT[] NOT NULL DEFAULT ARRAY['payment-core', 'staging', 'uat', 'dev', 'perf'],
    status          TEXT NOT NULL DEFAULT 'disconnected',
    last_checked_at TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. External Datasources (Prometheus, OTel/Tempo, Loki, Local LLM Ollama/vLLM)
CREATE TABLE IF NOT EXISTS datasources (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    kind            TEXT NOT NULL CHECK (kind IN ('prometheus', 'otel', 'loki', 'tempo', 'ollama', 'vllm')),
    name            TEXT NOT NULL,
    url             TEXT NOT NULL,
    model           TEXT NOT NULL DEFAULT '',
    token_enc       BYTEA,
    config_json     JSONB NOT NULL DEFAULT '{}'::jsonb,
    enabled         BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. API Catalog (Imported from OpenAPI/Swagger, Postman v2.1, cURL, HAR)
CREATE TABLE IF NOT EXISTS api_endpoints (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    service_name    TEXT NOT NULL DEFAULT '',
    method          TEXT NOT NULL,
    path            TEXT NOT NULL,
    headers_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
    body_template   TEXT NOT NULL DEFAULT '',
    is_write        BOOLEAN NOT NULL DEFAULT FALSE,
    tags            TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    source          TEXT NOT NULL DEFAULT 'manual',
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 4. Test Data Sets (CSV / JSON feeders to prevent DB cache bias)
CREATE TABLE IF NOT EXISTS datasets (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL UNIQUE,
    mode            TEXT NOT NULL DEFAULT 'random' CHECK (mode IN ('random', 'round_robin')),
    columns_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
    row_count       INTEGER NOT NULL DEFAULT 0,
    sample_rows     JSONB NOT NULL DEFAULT '[]'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. Scenarios (Load Mode + Stop Guardrails + Weighted Traffic Mix)
CREATE TABLE IF NOT EXISTS scenarios (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            TEXT NOT NULL,
    description     TEXT NOT NULL DEFAULT '',
    cluster_name    TEXT NOT NULL DEFAULT 'staging-core',
    namespace       TEXT NOT NULL DEFAULT 'payment-core',
    base_url        TEXT NOT NULL DEFAULT 'https://api-gw.stg.internal',
    mode            TEXT NOT NULL DEFAULT 'breakpoint' CHECK (mode IN ('fixed', 'breakpoint')),
    start_tps       INTEGER NOT NULL DEFAULT 100,
    step_tps        INTEGER NOT NULL DEFAULT 100,
    step_seconds    INTEGER NOT NULL DEFAULT 30,
    hard_cap_tps    INTEGER NOT NULL DEFAULT 2000,
    fixed_tps       INTEGER NOT NULL DEFAULT 500,
    duration_sec    INTEGER NOT NULL DEFAULT 300,
    debounce_sec    INTEGER NOT NULL DEFAULT 15,
    stop_rules_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    flows_json      JSONB NOT NULL DEFAULT '[]'::jsonb,
    simulate_mode   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Saved Node Positions for Live Packet Topology (edges remain strictly read-only)
CREATE TABLE IF NOT EXISTS topology_layouts (
    layout_key      TEXT PRIMARY KEY,
    nodes_json      JSONB NOT NULL DEFAULT '{}'::jsonb,
    zoom            DOUBLE PRECISION NOT NULL DEFAULT 1.0,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Test Runs
CREATE TABLE IF NOT EXISTS test_runs (
    id                  SERIAL PRIMARY KEY,
    scenario_id         UUID REFERENCES scenarios(id) ON DELETE SET NULL,
    scenario_name       TEXT NOT NULL,
    cluster_name        TEXT NOT NULL DEFAULT 'staging-core',
    namespace           TEXT NOT NULL DEFAULT 'payment-core',
    status              TEXT NOT NULL CHECK (status IN ('running', 'completed', 'auto_stopped', 'aborted', 'failed')),
    stop_reason         TEXT NOT NULL DEFAULT '',
    config_snapshot     JSONB NOT NULL DEFAULT '{}'::jsonb,
    k8s_spec_snapshot   JSONB NOT NULL DEFAULT '{}'::jsonb,
    healthy_max_tps     DOUBLE PRECISION NOT NULL DEFAULT 0,
    degraded_max_tps    DOUBLE PRECISION NOT NULL DEFAULT 0,
    breaking_point_tps  DOUBLE PRECISION NOT NULL DEFAULT 0,
    peak_p95_ms         DOUBLE PRECISION NOT NULL DEFAULT 0,
    peak_p99_ms         DOUBLE PRECISION NOT NULL DEFAULT 0,
    peak_error_rate     DOUBLE PRECISION NOT NULL DEFAULT 0,
    started_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    ended_at            TIMESTAMPTZ
);

-- 8. High-Frequency Load Generator Metrics (TimescaleDB Hypertable, 1s buckets)
CREATE TABLE IF NOT EXISTS run_metrics (
    ts              TIMESTAMPTZ NOT NULL,
    run_id          INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    flow_name       TEXT NOT NULL DEFAULT '__all__',
    target_tps      DOUBLE PRECISION NOT NULL DEFAULT 0,
    achieved_tps    DOUBLE PRECISION NOT NULL DEFAULT 0,
    dropped_tps     DOUBLE PRECISION NOT NULL DEFAULT 0,
    p50_ms          DOUBLE PRECISION NOT NULL DEFAULT 0,
    p90_ms          DOUBLE PRECISION NOT NULL DEFAULT 0,
    p95_ms          DOUBLE PRECISION NOT NULL DEFAULT 0,
    p99_ms          DOUBLE PRECISION NOT NULL DEFAULT 0,
    avg_ms          DOUBLE PRECISION NOT NULL DEFAULT 0,
    error_rate_pct  DOUBLE PRECISION NOT NULL DEFAULT 0,
    status_counts   JSONB NOT NULL DEFAULT '{}'::jsonb,
    hist_buckets    JSONB NOT NULL DEFAULT '[]'::jsonb,
    self_cpu_pct    DOUBLE PRECISION NOT NULL DEFAULT 0,
    self_mem_mb     DOUBLE PRECISION NOT NULL DEFAULT 0,
    open_fds        INTEGER NOT NULL DEFAULT 0
);
SELECT create_hypertable('run_metrics', 'ts', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS idx_run_metrics_run_ts ON run_metrics (run_id, ts DESC);

-- 9. Cached Prometheus / K8s Telemetry Metrics (Hypertable — survives Prometheus retention!)
CREATE TABLE IF NOT EXISTS infra_metrics (
    ts              TIMESTAMPTZ NOT NULL,
    run_id          INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    service_name    TEXT NOT NULL,
    cpu_pct         DOUBLE PRECISION NOT NULL DEFAULT 0,
    cpu_throttle_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
    mem_pct         DOUBLE PRECISION NOT NULL DEFAULT 0,
    ready_replicas  INTEGER NOT NULL DEFAULT 0,
    desired_replicas INTEGER NOT NULL DEFAULT 0,
    db_conns_pct    DOUBLE PRECISION NOT NULL DEFAULT 0,
    db_wait_queue   INTEGER NOT NULL DEFAULT 0,
    avg_hop_ms      DOUBLE PRECISION NOT NULL DEFAULT 0,
    error_rate_pct  DOUBLE PRECISION NOT NULL DEFAULT 0
);
SELECT create_hypertable('infra_metrics', 'ts', if_not_exists => TRUE);
CREATE INDEX IF NOT EXISTS idx_infra_metrics_run_ts ON infra_metrics (run_id, ts DESC);

-- 10. Deduplicated Error Signatures + Redacted Samples
CREATE TABLE IF NOT EXISTS error_signatures (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id          INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    signature_hash  TEXT NOT NULL,
    flow_name       TEXT NOT NULL,
    method          TEXT NOT NULL,
    endpoint        TEXT NOT NULL,
    status_code     INTEGER NOT NULL DEFAULT 0,
    error_type      TEXT NOT NULL,
    summary_msg     TEXT NOT NULL,
    hit_count       INTEGER NOT NULL DEFAULT 1,
    first_seen      TIMESTAMPTZ NOT NULL,
    last_seen       TIMESTAMPTZ NOT NULL,
    samples_json    JSONB NOT NULL DEFAULT '[]'::jsonb,
    UNIQUE (run_id, signature_hash)
);

-- 11. K8s Scaling & Warning Events during run
CREATE TABLE IF NOT EXISTS k8s_events (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id          INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    event_ts        TIMESTAMPTZ NOT NULL,
    event_kind      TEXT NOT NULL,
    object_name     TEXT NOT NULL,
    message         TEXT NOT NULL
);

-- 12. Frozen Anomaly Snapshots (Before / Peak / After across all layers)
CREATE TABLE IF NOT EXISTS anomaly_snapshots (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id          INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    anomaly_code    TEXT NOT NULL,
    severity        TEXT NOT NULL CHECK (severity IN ('warning', 'critical', 'recovery')),
    window_start    TIMESTAMPTZ NOT NULL,
    window_peak     TIMESTAMPTZ NOT NULL,
    window_end      TIMESTAMPTZ NOT NULL,
    trigger_msg     TEXT NOT NULL,
    snapshot_json   JSONB NOT NULL
);

-- 13. Local LLM Analysis Reports
CREATE TABLE IF NOT EXISTS ai_reports (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    run_id          INTEGER NOT NULL REFERENCES test_runs(id) ON DELETE CASCADE,
    provider        TEXT NOT NULL,
    model           TEXT NOT NULL,
    evidence_json   JSONB NOT NULL,
    report_json     JSONB NOT NULL,
    markdown        TEXT NOT NULL,
    duration_ms     INTEGER NOT NULL DEFAULT 0,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Retention & Compression hints (enable on larger deployments)
-- SELECT add_compression_policy('run_metrics', INTERVAL '7 days', if_not_exists => TRUE);
-- SELECT add_retention_policy('run_metrics', INTERVAL '90 days', if_not_exists => TRUE);
