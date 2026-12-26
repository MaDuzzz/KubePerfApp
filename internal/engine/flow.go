package engine

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	mrand "math/rand/v2"
	"net/http"
	"net/http/httptrace"
	"regexp"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

type FlowStep struct {
	Name    string            `json:"name"`
	Method  string            `json:"method"`
	Path    string            `json:"path"`
	Headers map[string]string `json:"headers"`
	Body    string            `json:"body"`
	Extract map[string]string `json:"extract,omitempty"` // varName -> $.a.b.c
	Assert  []string          `json:"assert,omitempty"`  // e.g. "status == 200", "$.code == 0"
}

type FlowDefinition struct {
	Name      string     `json:"name"`
	Service   string     `json:"service"`
	WeightPct float64    `json:"weight_pct"`
	IsWrite   bool       `json:"is_write"`
	Color     string     `json:"color"`
	Dataset   string     `json:"dataset,omitempty"`
	Steps     []FlowStep `json:"steps"`
}

var (
	reTplVar   = regexp.MustCompile(`\{\{([^}]+)\}\}`)
	seqCounter atomic.Int64
)

type DataRow map[string]string

type FlowExecutor struct {
	client *http.Client
}

func NewFlowExecutor() *FlowExecutor {
	tr := &http.Transport{
		MaxIdleConns:        10000,
		MaxIdleConnsPerHost: 10000,
		MaxConnsPerHost:     0,
		IdleConnTimeout:     90 * time.Second,
		TLSClientConfig:     &tls.Config{InsecureSkipVerify: true},
	}
	return &FlowExecutor{
		client: &http.Client{
			Transport: tr,
			Timeout:   15 * time.Second,
		},
	}
}

func (e *FlowExecutor) ExecuteFlow(ctx context.Context, baseURL string, flow FlowDefinition, csvRow DataRow, errCol *ErrorCollector) RequestSample {
	vars := make(map[string]string)
	for k, v := range csvRow {
		vars["csv."+k] = v
	}

	var totalMS float64
	lastStatus := 200
	failed := false
	startAll := time.Now()

	for _, step := range flow.Steps {
		url := strings.TrimRight(baseURL, "/") + renderTemplate(step.Path, vars)
		bodyStr := renderTemplate(step.Body, vars)
		headers := make(map[string]string, len(step.Headers)+2)
		for k, v := range step.Headers {
			headers[k] = renderTemplate(v, vars)
		}
		if flow.IsWrite {
			if _, ok := headers["X-Perf-Test"]; !ok {
				headers["X-Perf-Test"] = "true"
			}
			if _, ok := headers["X-Idempotency-Key"]; !ok {
				headers["X-Idempotency-Key"] = newUUID()
			}
		}

		req, err := http.NewRequestWithContext(ctx, step.Method, url, bytes.NewBufferString(bodyStr))
		if err != nil {
			failed = true
			lastStatus = 0
			errCol.Record(flow.Name, step.Method, step.Path, 0, "BUILD_ERR", err.Error(), ErrorSample{
				Timestamp: time.Now().UTC(), RequestMethod: step.Method, RequestURL: url, RequestHeaders: headers, RequestBody: bodyStr,
			})
			break
		}
		for k, v := range headers {
			req.Header.Set(k, v)
		}
		if bodyStr != "" && req.Header.Get("Content-Type") == "" {
			req.Header.Set("Content-Type", "application/json")
		}

		var dnsStart, connStart, tlsStart, reqStart time.Time
		var timing TimingBreakdown
		trace := &httptrace.ClientTrace{
			DNSStart:     func(httptrace.DNSStartInfo) { dnsStart = time.Now() },
			DNSDone:      func(httptrace.DNSDoneInfo) { if !dnsStart.IsZero() { timing.DNSMS = float64(time.Since(dnsStart).Microseconds()) / 1000 } },
			ConnectStart: func(string, string) { connStart = time.Now() },
			ConnectDone:  func(string, string, error) { if !connStart.IsZero() { timing.TCPMS = float64(time.Since(connStart).Microseconds()) / 1000 } },
			TLSHandshakeStart: func() { tlsStart = time.Now() },
			TLSHandshakeDone: func(tls.ConnectionState, error) {
				if !tlsStart.IsZero() {
					timing.TLSMS = float64(time.Since(tlsStart).Microseconds()) / 1000
				}
			},
			WroteRequest:         func(httptrace.WroteRequestInfo) { reqStart = time.Now() },
			GotFirstResponseByte: func() { if !reqStart.IsZero() { timing.TTFBMS = float64(time.Since(reqStart).Microseconds()) / 1000 } },
		}
		req = req.WithContext(httptrace.WithClientTrace(ctx, trace))

		stepStart := time.Now()
		resp, err := e.client.Do(req)
		if err != nil {
			dur := float64(time.Since(stepStart).Microseconds()) / 1000
			totalMS += dur
			timing.TotalMS = dur
			failed = true
			lastStatus = 0
			errType := "NETWORK_ERR"
			if strings.Contains(err.Error(), "deadline exceeded") || strings.Contains(err.Error(), "timeout") {
				errType = "TIMEOUT"
			}
			errCol.Record(flow.Name, step.Method, step.Path, 0, errType, err.Error(), ErrorSample{
				Timestamp: time.Now().UTC(), RequestMethod: step.Method, RequestURL: url, RequestHeaders: headers, RequestBody: bodyStr, Timing: timing,
			})
			break
		}
		dlStart := time.Now()
		rawBody, _ := io.ReadAll(io.LimitReader(resp.Body, 16384))
		resp.Body.Close()
		timing.DownloadMS = float64(time.Since(dlStart).Microseconds()) / 1000
		dur := float64(time.Since(stepStart).Microseconds()) / 1000
		timing.TotalMS = dur
		totalMS += dur
		lastStatus = resp.StatusCode

		respHeaders := make(map[string]string)
		for k, vs := range resp.Header {
			respHeaders[k] = strings.Join(vs, ", ")
		}

		if resp.StatusCode >= 400 {
			failed = true
			summary := fmt.Sprintf("HTTP %d %s", resp.StatusCode, http.StatusText(resp.StatusCode))
			if len(rawBody) > 0 {
				var obj map[string]any
				if json.Unmarshal(rawBody, &obj) == nil {
					if m, ok := obj["message"].(string); ok && m != "" {
						summary = m
					}
				}
			}
			errCol.Record(flow.Name, step.Method, step.Path, resp.StatusCode, fmt.Sprintf("HTTP_%d", resp.StatusCode), summary, ErrorSample{
				Timestamp: time.Now().UTC(), RequestMethod: step.Method, RequestURL: url, RequestHeaders: headers, RequestBody: bodyStr,
				StatusCode: resp.StatusCode, ResponseHeaders: respHeaders, ResponseBody: string(rawBody),
				TraceID: resp.Header.Get("X-Request-Id"), Timing: timing,
			})
			break
		}

		// Variable extraction (simple $.a.b.c JSON path)
		if len(step.Extract) > 0 && len(rawBody) > 0 {
			var parsed any
			if json.Unmarshal(rawBody, &parsed) == nil {
				for vName, expr := range step.Extract {
					if val, ok := extractJSONPath(parsed, expr); ok {
						vars[vName] = val
					}
				}
			}
		}

		// Simple assertions (e.g. "$.code == 0")
		if len(step.Assert) > 0 && len(rawBody) > 0 {
			var parsed any
			_ = json.Unmarshal(rawBody, &parsed)
			for _, rule := range step.Assert {
				if !evalAssertion(rule, resp.StatusCode, parsed) {
					failed = true
					errCol.Record(flow.Name, step.Method, step.Path, resp.StatusCode, "ASSERT_FAIL", "Assertion failed: "+rule, ErrorSample{
						Timestamp: time.Now().UTC(), RequestMethod: step.Method, RequestURL: url, RequestHeaders: headers, RequestBody: bodyStr,
						StatusCode: resp.StatusCode, ResponseHeaders: respHeaders, ResponseBody: string(rawBody), Timing: timing,
					})
					break
				}
			}
			if failed {
				break
			}
		}
	}

	if totalMS == 0 {
		totalMS = float64(time.Since(startAll).Microseconds()) / 1000
	}
	return RequestSample{
		FlowName:   flow.Name,
		DurationMS: totalMS,
		StatusCode: lastStatus,
		IsError:    failed,
		Timestamp:  time.Now().UTC(),
	}
}

func renderTemplate(tpl string, vars map[string]string) string {
	return reTplVar.ReplaceAllStringFunc(tpl, func(match string) string {
		key := strings.TrimSpace(match[2 : len(match)-2])
		switch {
		case key == "uuid":
			return newUUID()
		case key == "timestamp":
			return strconv.FormatInt(time.Now().UnixMilli(), 10)
		case key == "seq":
			return strconv.FormatInt(seqCounter.Add(1), 10)
		case strings.HasPrefix(key, "randomInt "):
			parts := strings.Fields(key)
			if len(parts) == 3 {
				lo, e1 := strconv.Atoi(parts[1])
				hi, e2 := strconv.Atoi(parts[2])
				if e1 == nil && e2 == nil && hi >= lo {
					return strconv.Itoa(lo + mrand.IntN(hi-lo+1))
				}
			}
		}
		if v, ok := vars[key]; ok {
			return v
		}
		return match
	})
}

func extractJSONPath(doc any, expr string) (string, bool) {
	path := strings.TrimPrefix(strings.TrimSpace(expr), "$.")
	curr := doc
	for _, part := range strings.Split(path, ".") {
		switch node := curr.(type) {
		case map[string]any:
			val, ok := node[part]
			if !ok {
				return "", false
			}
			curr = val
		case []any:
			idx, err := strconv.Atoi(part)
			if err != nil || idx < 0 || idx >= len(node) {
				return "", false
			}
			curr = node[idx]
		default:
			return "", false
		}
	}
	return fmt.Sprintf("%v", curr), true
}

func evalAssertion(rule string, status int, doc any) bool {
	parts := strings.Split(rule, "==")
	if len(parts) != 2 {
		return true
	}
	lhs := strings.TrimSpace(parts[0])
	rhs := strings.Trim(strings.TrimSpace(parts[1]), "'\"")
	if lhs == "status" {
		return strconv.Itoa(status) == rhs
	}
	if strings.HasPrefix(lhs, "$.") {
		if val, ok := extractJSONPath(doc, lhs); ok {
			return val == rhs
		}
		return false
	}
	return true
}

func newUUID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return hex.EncodeToString(b[:4]) + "-" + hex.EncodeToString(b[4:6]) + "-" + hex.EncodeToString(b[6:8]) + "-" + hex.EncodeToString(b[8:10]) + "-" + hex.EncodeToString(b[10:])
}
