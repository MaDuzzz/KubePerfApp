package engine

import (
	"crypto/sha1"
	"encoding/hex"
	"encoding/json"
	"regexp"
	"strings"
	"sync"
	"time"
)

const maxSamplesPerSignature = 3

var (
	reDigits    = regexp.MustCompile(`\b\d{4,}\b`)
	reUUID      = regexp.MustCompile(`[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}`)
	reBearer    = regexp.MustCompile(`(?i)(Bearer\s+)[A-Za-z0-9\-._~+/]+=*`)
	reSecretKey = regexp.MustCompile(`(?i)(authorization|cookie|set-cookie|x-api-key|password|token|secret)`)
)

type TimingBreakdown struct {
	DNSMS      float64 `json:"dns_ms"`
	TCPMS      float64 `json:"tcp_ms"`
	TLSMS      float64 `json:"tls_ms"`
	TTFBMS     float64 `json:"ttfb_ms"`
	DownloadMS float64 `json:"download_ms"`
	TotalMS    float64 `json:"total_ms"`
}

type ErrorSample struct {
	Timestamp       time.Time         `json:"timestamp"`
	RequestMethod   string            `json:"request_method"`
	RequestURL      string            `json:"request_url"`
	RequestHeaders  map[string]string `json:"request_headers"`
	RequestBody     string            `json:"request_body"`
	StatusCode      int               `json:"status_code"`
	ResponseHeaders map[string]string `json:"response_headers"`
	ResponseBody    string            `json:"response_body"`
	TraceID         string            `json:"trace_id"`
	Timing          TimingBreakdown   `json:"timing"`
}

type ErrorSignature struct {
	SignatureHash string        `json:"signature_hash"`
	FlowName      string        `json:"flow_name"`
	Method        string        `json:"method"`
	Endpoint      string        `json:"endpoint"`
	StatusCode    int           `json:"status_code"`
	ErrorType     string        `json:"error_type"`
	SummaryMsg    string        `json:"summary_msg"`
	HitCount      int           `json:"hit_count"`
	FirstSeen     time.Time     `json:"first_seen"`
	LastSeen      time.Time     `json:"last_seen"`
	Samples       []ErrorSample `json:"samples"`
}

// RedactHeaders masks sensitive headers before persistence.
func RedactHeaders(h map[string]string) map[string]string {
	out := make(map[string]string, len(h))
	for k, v := range h {
		if reSecretKey.MatchString(k) {
			if len(v) > 10 {
				out[k] = v[:7] + "••••" + v[len(v)-4:] + " [REDACTED]"
			} else {
				out[k] = "•••• [REDACTED]"
			}
			continue
		}
		out[k] = v
	}
	return out
}

// RedactBody masks bearer tokens and sensitive JSON keys.
func RedactBody(body string) string {
	if len(body) > 2048 {
		body = body[:2048] + "...[truncated]"
	}
	body = reBearer.ReplaceAllString(body, "${1}•••••••• [REDACTED]")
	var obj map[string]any
	if err := json.Unmarshal([]byte(body), &obj); err == nil {
		for k := range obj {
			if reSecretKey.MatchString(k) {
				obj[k] = "•••••••• [REDACTED]"
			}
		}
		if b, err := json.MarshalIndent(obj, "", "  "); err == nil {
			return string(b)
		}
	}
	return body
}

// ErrorCollector deduplicates errors by normalized signature so high RPS never blows up storage.
type ErrorCollector struct {
	mu   sync.Mutex
	sigs map[string]*ErrorSignature
}

func NewErrorCollector() *ErrorCollector {
	return &ErrorCollector{sigs: make(map[string]*ErrorSignature)}
}

func (c *ErrorCollector) Record(flowName, method, endpoint string, status int, errType, summary string, sample ErrorSample) {
	norm := reUUID.ReplaceAllString(summary, "<uuid>")
	norm = reDigits.ReplaceAllString(norm, "<id>")
	norm = strings.TrimSpace(norm)
	if len(norm) > 160 {
		norm = norm[:160]
	}
	rawKey := flowName + "|" + method + "|" + endpoint + "|" + statusKey(status) + "|" + errType + "|" + norm
	sum := sha1.Sum([]byte(rawKey))
	hash := hex.EncodeToString(sum[:8])

	sample.RequestHeaders = RedactHeaders(sample.RequestHeaders)
	sample.ResponseHeaders = RedactHeaders(sample.ResponseHeaders)
	sample.RequestBody = RedactBody(sample.RequestBody)
	sample.ResponseBody = RedactBody(sample.ResponseBody)

	c.mu.Lock()
	defer c.mu.Unlock()
	now := sample.Timestamp
	if now.IsZero() {
		now = time.Now().UTC()
	}
	sig, ok := c.sigs[hash]
	if !ok {
		sig = &ErrorSignature{
			SignatureHash: hash,
			FlowName:      flowName,
			Method:        method,
			Endpoint:      endpoint,
			StatusCode:    status,
			ErrorType:     errType,
			SummaryMsg:    summary,
			HitCount:      1,
			FirstSeen:     now,
			LastSeen:      now,
			Samples:       []ErrorSample{sample},
		}
		c.sigs[hash] = sig
		return
	}
	sig.HitCount++
	sig.LastSeen = now
	if len(sig.Samples) < maxSamplesPerSignature {
		sig.Samples = append(sig.Samples, sample)
	}
}

func (c *ErrorCollector) List() []ErrorSignature {
	c.mu.Lock()
	defer c.mu.Unlock()
	out := make([]ErrorSignature, 0, len(c.sigs))
	for _, s := range c.sigs {
		cp := *s
		cp.Samples = append([]ErrorSample(nil), s.Samples...)
		out = append(out, cp)
	}
	return out
}
