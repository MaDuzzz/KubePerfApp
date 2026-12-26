export type NavPage = 'builder' | 'warroom' | 'topology' | 'spikes' | 'ai' | 'settings';
export type ThemeMode = 'dark' | 'light';

export interface FlowStep {
  name: string;
  method: string;
  path: string;
  headers?: Record<string, string>;
  body?: string;
  extract?: Record<string, string>;
  assert?: string[];
}

export interface FlowDefinition {
  name: string;
  service: string;
  weight_pct: number;
  is_write: boolean;
  color: string;
  dataset?: string;
  steps: FlowStep[];
}

export interface ScenarioConfig {
  id: string;
  name: string;
  cluster_name: string;
  namespace: string;
  base_url: string;
  mode: 'fixed' | 'breakpoint';
  start_tps: number;
  step_tps: number;
  step_seconds: number;
  hard_cap_tps: number;
  fixed_tps: number;
  duration_sec: number;
  debounce_sec: number;
  simulate_mode: boolean;
  stop_rules: {
    p95_max_ms: number;
    p99_max_ms: number;
    error_rate_max: number;
    stop_on_oom_kill: boolean;
  };
  flows: FlowDefinition[];
}

export interface FlowMetricBucket {
  flow_name: string;
  target_tps: number;
  achieved_tps: number;
  dropped_tps: number;
  p50_ms: number;
  p90_ms: number;
  p95_ms: number;
  p99_ms: number;
  avg_ms: number;
  error_rate_pct: number;
  status_counts?: Record<string, number>;
  hist_buckets?: number[];
}

export interface MetricSnapshot {
  ts: string;
  elapsed_sec: number;
  all: FlowMetricBucket;
  by_flow: Record<string, FlowMetricBucket>;
  self_cpu_pct: number;
  self_mem_mb: number;
  open_fds: number;
}

export interface ServiceHopMetric {
  service: string;
  cpu_pct: number;
  cpu_throttle_pct: number;
  mem_pct: number;
  ready_replicas: number;
  desired_replicas: number;
  db_conns_pct: number;
  db_wait_queue: number;
  avg_hop_ms: number;
  error_rate_pct: number;
  tps: number;
}

export interface EdgeHopMetric {
  id: string;
  source: string;
  target: string;
  avg_ms: number;
  p95_ms: number;
  p99_ms: number;
  tps: number;
  target_tps: number;
  error_rate_pct: number;
  status: 'healthy' | 'warning' | 'critical' | 'mocked';
  data_source: string;
  label: string;
}

export interface ErrorSample {
  timestamp: string;
  request_method: string;
  request_url: string;
  request_headers?: Record<string, string>;
  request_body?: string;
  status_code: number;
  response_headers?: Record<string, string>;
  response_body: string;
  trace_id: string;
  timing: {
    dns_ms: number;
    tcp_ms: number;
    tls_ms: number;
    ttfb_ms: number;
    download_ms: number;
    total_ms: number;
  };
}

export interface ErrorSignature {
  signature_hash: string;
  flow_name: string;
  method: string;
  endpoint: string;
  status_code: number;
  error_type: string;
  summary_msg: string;
  hit_count: number;
  first_seen: string;
  last_seen: string;
  samples: ErrorSample[];
}

export interface AnomalySnapshot {
  anomaly_code: string;
  severity: 'warning' | 'critical' | 'recovery';
  window_start: string;
  window_peak: string;
  window_end: string;
  trigger_msg: string;
  load_metrics: Record<string, unknown>;
  k8s_metrics_delta: Record<string, Record<string, number>>;
  top_errors?: ErrorSignature[];
  k8s_events?: string[];
}

export interface AIReport {
  executive_summary: string;
  root_causes: { title: string; confidence: number; severity: string; detail: string; evidence: string[] }[];
  sizing: { resource: string; current: string; proposed: string; impact: string }[];
  app_tips: { priority: string; title: string; detail: string }[];
  yaml_diff: string;
  provider: string;
  model: string;
  duration_ms: number;
}

export interface DatasetInfo {
  name: string;
  mode: 'random' | 'round_robin';
  columns: string[];
  row_count: number;
  sample_rows: Record<string, string>[];
}

export interface AppState {
  run_id: number;
  running: boolean;
  status: string;
  stop_reason: string;
  healthy_max_tps: number;
  degraded_max_tps: number;
  breaking_point_tps: number;
  scenario: ScenarioConfig;
  metrics: MetricSnapshot[];
  services: ServiceHopMetric[];
  edges: EdgeHopMetric[];
  errors: ErrorSignature[];
  anomalies: AnomalySnapshot[];
  k8s_events: string[];
  ai_report?: AIReport;
  ai_markdown?: string;
  datasets?: DatasetInfo[];
  allowed_namespaces: string[];
}

export interface HealthInfo {
  app: string;
  timescaledb: boolean;
  k8s_connected: boolean;
  prometheus: boolean;
  ollama_url: string;
  ollama_model: string;
  running: boolean;
}
