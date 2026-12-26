# KubePulse Perf (`KubePerfApp`)

Webapp kiểm thử hiệu năng microservice trên Kubernetes, đóng gói gọn chỉ **2 containers**:
1. **`perf-app`** — Go backend (HTTP API, SSE live stream, Load Engine Open-Model, K8s Read-only client, Prometheus adapter, Anomaly MAD+SLO detector, Local LLM client) + **React SPA embedded** (`//go:embed`).
2. **`timescaledb`** — PostgreSQL 16 + TimescaleDB (hypertables cho metrics 1s + relational/JSONB cho kịch bản, error signatures, anomaly snapshots, AI reports và tọa độ topology).

---

## Tính năng nổi bật

- **2 chế độ đẩy tải Open-Model (Arrival Rate):** Fixed TPS & **Adaptive Breakpoint** (tự tăng dần từng nấc tới khi chạm *Stop Guardrails* như `p95 > 2,000ms`, `p99 > 5,000ms`, `error_rate > 5%`).
- **Traffic Mix theo tỷ trọng thực tế:** Ví dụ *70% Inquiry / 20% History / 10% Transfer* (multi-step flow có extract JSONPath, `{{uuid}}`, `{{randomInt}}`, CSV feeder, tự gắn `X-Perf-Test: true` cho API ghi).
- **Live War Room đa dạng biểu đồ:** Arc Gauge (TPS & p95 SLA), Donut (HTTP Status), Histogram Bar, Synchronized Multi-Line/Area (có highlight spike), Grouped Bar (CPU/RAM/Throttle/DB Pool), Sparkline Table và Heatmap namespace.
- **Live Packet Topology tương tác:** Zoom in/out/pan/fit/reset layout, **kéo thả từng component node** (lưu tọa độ `(x, y)` vào TimescaleDB), **đường nối khóa Read-only** tự bám theo node, và **tần suất/tốc độ chấm trắng tỉ lệ theo hàm logarit của TPS thực tế**.
- **Spikes & Error Response Inspector:** Deduplicate chữ ký lỗi (`signature_hash`), tự động **che Token/PII** trước khi lưu, phân rã DNS/TCP/TLS/TTFB, xuất Snapshot JSON.
- **Tích hợp Local LLM (Ollama / vLLM):** Gửi *Evidence Pack* nén gọn (air-gapped 100% nội bộ) để sinh kết luận capacity, giả thuyết nguyên nhân gốc, bảng Sizing/HPA và YAML Diff (kèm rule-engine fallback khi chưa bật LLM).
- **Dual Theme:** Chuyển đổi tức thì giữa **Dark Mode** và **Soft Light Mode** (`#DDE3EC` / `#E8EDF4`, không nền trắng chói).

---

## Chạy nhanh bằng Docker Compose (2 containers)

```bash
cp .env.example .env
docker compose up --build -d
```

Mở trình duyệt tại: **http://localhost:8080**

> Ở lần mở đầu tiên, ứng dụng có sẵn dữ liệu mẫu *Core Payment (`70% Inquiry / 20% History / 10% Transfer`)* và chế độ **Simulation Mode** tích hợp để bạn nhấn **▶ Bắt đầu đổ tải** kiểm thử ngay toàn bộ biểu đồ, topology packet và AI report trước khi nối vào cụm K8s thật.

---

## Deploy lên Kubernetes (1 file YAML)

```bash
# Build & push image lên registry nội bộ hoặc nạp vào kind/k3s/minikube:
docker build -t kubepulse-perf-app:latest .

# Chỉnh secret/PROMETHEUS_URL/OLLAMA_URL trong k8s/deploy.yaml rồi apply:
kubectl apply -f k8s/deploy.yaml
kubectl -n kubepulse-perf port-forward svc/kubepulse-perf-app 8080:8080
```

---

## Cấu trúc thư mục

```text
KubePerfApp/
├── docker-compose.yml       # 2 containers: perf-app + timescaledb
├── Dockerfile               # Multi-stage: Node build React -> Go embed -> Alpine (~25MB)
├── db/migrations/001_init.sql
├── k8s/deploy.yaml          # Deployment + StatefulSet + Read-only RBAC
├── cmd/server/main.go
├── internal/
│   ├── config/              # Env config & namespace allowlist
│   ├── crypto/              # AES-256-GCM encryption for kubeconfig/tokens
│   ├── db/                  # pgxpool + TimescaleDB hypertable CRUD
│   ├── engine/              # Open-model runner, Flow executor, Metrics, Error dedup, Anomaly MAD
│   ├── k8s/                 # Minimal read-only K8s REST client (SA / kubeconfig)
│   ├── telemetry/           # Pluggable Provider interface + Prometheus adapter
│   ├── ai/                  # Evidence Pack + Ollama/vLLM client + Rule fallback
│   └── api/                 # REST API + SSE live stream + embedded SPA
└── web/                     # React 18 + TypeScript + Vite (Dark & Soft Light themes)
```

---

## Lưu ý bảo mật & vận hành
- Luôn cấu hình `ALLOWED_NAMESPACES` để chặn bắn tải nhầm vào Production.
- Đặt `APP_SECRET` ngẫu nhiên ≥ 32 ký tự để mã hóa kubeconfig/token lưu trong TimescaleDB.
- Trong `k8s/deploy.yaml`, app chỉ xin quyền **Read-only** (`get/list/watch`), không tự động `kubectl apply` lên cluster.
- Để đo chính xác **latency nội bộ từng hop** trên Live Packet Topology, cụm K8s cần có metric mesh (**Istio/Envoy/Linkerd**) trong Prometheus hoặc **OpenTelemetry**.
