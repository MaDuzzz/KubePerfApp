package telemetry

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// DefaultPromQLTemplates returns K8s observability queries scoped to a namespace.
func DefaultPromQLTemplates(namespace string) map[string]string {
	return map[string]string{
		"cpu_usage_pct":     fmt.Sprintf(`sum(rate(container_cpu_usage_seconds_total{namespace="%s",container!=""}[1m])) by (pod) * 100`, namespace),
		"cpu_throttled_pct": fmt.Sprintf(`sum(rate(container_cpu_cfs_throttled_periods_total{namespace="%s"}[1m])) by (pod) / clamp_min(sum(rate(container_cpu_cfs_periods_total{namespace="%s"}[1m])) by (pod), 1) * 100`, namespace, namespace),
		"mem_working_set":   fmt.Sprintf(`sum(container_memory_working_set_bytes{namespace="%s",container!=""}) by (pod)`, namespace),
		"hpa_current":       fmt.Sprintf(`kube_horizontalpodautoscaler_status_current_replicas{namespace="%s"}`, namespace),
		"hpa_desired":       fmt.Sprintf(`kube_horizontalpodautoscaler_status_desired_replicas{namespace="%s"}`, namespace),
		"pod_restarts":      fmt.Sprintf(`sum(increase(kube_pod_container_status_restarts_total{namespace="%s"}[5m])) by (pod)`, namespace),
	}
}

type PrometheusProvider struct {
	baseURL    string
	bearer     string
	httpClient *http.Client
}

func NewPrometheusProvider(baseURL, bearer string) *PrometheusProvider {
	return &PrometheusProvider{
		baseURL:    strings.TrimRight(baseURL, "/"),
		bearer:     bearer,
		httpClient: &http.Client{Timeout: 10 * time.Second},
	}
}

func (p *PrometheusProvider) Kind() string { return "prometheus" }

func (p *PrometheusProvider) HealthCheck(ctx context.Context) error {
	if p.baseURL == "" {
		return fmt.Errorf("prometheus URL is empty")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.baseURL+"/-/healthy", nil)
	if err != nil {
		return err
	}
	if p.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+p.bearer)
	}
	resp, err := p.httpClient.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode >= 300 {
		return fmt.Errorf("prometheus health returned %d", resp.StatusCode)
	}
	return nil
}

func (p *PrometheusProvider) DiscoverNamespace(ctx context.Context, namespace string) (*DiscoveryResult, error) {
	u := p.baseURL + "/api/v1/series?match[]=" + url.QueryEscape(fmt.Sprintf(`{namespace="%s"}`, namespace))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return nil, err
	}
	if p.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+p.bearer)
	}
	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var payload struct {
		Status string              `json:"status"`
		Data   []map[string]string `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	seen := make(map[string]bool)
	for _, m := range payload.Data {
		name := m["__name__"]
		if name != "" {
			seen[name] = true
		}
	}
	panels := []string{"workload_cpu_mem"}
	if seen["container_cpu_cfs_throttled_periods_total"] {
		panels = append(panels, "cpu_throttling")
	}
	if seen["kube_horizontalpodautoscaler_status_current_replicas"] {
		panels = append(panels, "hpa_autoscaling")
	}
	if seen["istio_requests_total"] || seen["envoy_cluster_upstream_rq_time_bucket"] {
		panels = append(panels, "mesh_hop_latency")
	}
	if seen["pg_stat_activity_count"] || seen["hikaricp_connections_active"] {
		panels = append(panels, "db_connection_pool")
	}
	return &DiscoveryResult{Namespace: namespace, AvailablePanel: panels, MetricCount: len(seen)}, nil
}

func (p *PrometheusProvider) QueryRange(ctx context.Context, query string, start, end time.Time, step time.Duration) ([]Series, error) {
	q := url.Values{}
	q.Set("query", query)
	q.Set("start", strconv.FormatFloat(float64(start.UnixNano())/1e9, 'f', 3, 64))
	q.Set("end", strconv.FormatFloat(float64(end.UnixNano())/1e9, 'f', 3, 64))
	q.Set("step", strconv.Itoa(int(step.Seconds())))
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, p.baseURL+"/api/v1/query_range?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	if p.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+p.bearer)
	}
	resp, err := p.httpClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var payload struct {
		Status string `json:"status"`
		Data   struct {
			Result []struct {
				Metric map[string]string `json:"metric"`
				Values [][]any           `json:"values"`
			} `json:"result"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return nil, err
	}
	out := make([]Series, 0, len(payload.Data.Result))
	for _, r := range payload.Data.Result {
		s := Series{Metric: r.Metric, Points: make([]Point, 0, len(r.Values))}
		for _, pair := range r.Values {
			if len(pair) != 2 {
				continue
			}
			tsFloat, _ := pair[0].(float64)
			valStr, _ := pair[1].(string)
			val, _ := strconv.ParseFloat(valStr, 64)
			s.Points = append(s.Points, Point{
				TS:    time.Unix(int64(tsFloat), 0).UTC(),
				Value: val,
			})
		}
		out = append(out, s)
	}
	return out, nil
}

// QueryInstant executes a Prometheus /api/v1/query instant lookup and returns label->value map.
func (p *PrometheusProvider) QueryInstant(ctx context.Context, query, groupLabel string) map[string]float64 {
	res := make(map[string]float64)
	if p.baseURL == "" {
		return res
	}
	u := p.baseURL + "/api/v1/query?query=" + url.QueryEscape(query)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return res
	}
	if p.bearer != "" {
		req.Header.Set("Authorization", "Bearer "+p.bearer)
	}
	resp, err := p.httpClient.Do(req)
	if err != nil {
		return res
	}
	defer resp.Body.Close()
	var payload struct {
		Status string `json:"status"`
		Data   struct {
			Result []struct {
				Metric map[string]string `json:"metric"`
				Value  []any             `json:"value"`
			} `json:"result"`
		} `json:"data"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&payload); err != nil {
		return res
	}
	for _, r := range payload.Data.Result {
		if len(r.Value) != 2 {
			continue
		}
		key := r.Metric[groupLabel]
		if key == "" {
			key = r.Metric["pod"]
		}
		if key == "" {
			continue
		}
		if valStr, ok := r.Value[1].(string); ok {
			if val, err := strconv.ParseFloat(valStr, 64); err == nil {
				res[key] = val
			}
		}
	}
	return res
}

