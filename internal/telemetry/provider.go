package telemetry

import (
	"context"
	"time"
)

type Point struct {
	TS    time.Time `json:"ts"`
	Value float64   `json:"value"`
}

type Series struct {
	Metric map[string]string `json:"metric"`
	Points []Point           `json:"points"`
}

type DiscoveryResult struct {
	Namespace      string   `json:"namespace"`
	AvailablePanel []string `json:"available_panels"`
	MetricCount    int      `json:"metric_count"`
}

// Provider defines the pluggable telemetry connector interface.
// Phase 1 implements Prometheus; future adapters can plug in OTel, Loki, or Tempo cleanly.
type Provider interface {
	Kind() string
	HealthCheck(ctx context.Context) error
	DiscoverNamespace(ctx context.Context, namespace string) (*DiscoveryResult, error)
	QueryRange(ctx context.Context, query string, start, end time.Time, step time.Duration) ([]Series, error)
}
