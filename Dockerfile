# Stage 1: Build React SPA
FROM node:22-alpine AS web-builder
WORKDIR /src/web
COPY web/package.json web/package-lock.json* ./
RUN npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

# Stage 2: Build Go single static binary embedding web/dist
FROM golang:1.23-alpine AS go-builder
WORKDIR /src
RUN apk add --no-cache git ca-certificates
COPY go.mod ./
COPY cmd/ ./cmd/
COPY internal/ ./internal/
COPY db/ ./db/
COPY --from=web-builder /src/web/dist ./internal/api/webdist
RUN go mod tidy && CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/perf-app ./cmd/server

# Stage 3: Minimal runtime image (~25 MB)
FROM alpine:3.20
RUN apk add --no-cache ca-certificates tzdata && adduser -D -u 10001 appuser
WORKDIR /app
COPY --from=go-builder /out/perf-app /app/perf-app
COPY --from=go-builder /src/db/migrations /app/migrations
USER appuser
EXPOSE 8080
ENTRYPOINT ["/app/perf-app"]
