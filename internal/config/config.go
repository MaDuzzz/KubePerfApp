package config

import (
	"os"
	"strings"
)

type Config struct {
	Port              string
	AppSecret         string
	DatabaseURL       string
	PrometheusURL     string
	OllamaURL         string
	OllamaModel       string
	AllowedNamespaces []string
	DefaultSimulate   bool
}

func Load() Config {
	nsRaw := getEnv("ALLOWED_NAMESPACES", "payment-core,staging,uat,dev,perf")
	var allowed []string
	for _, part := range strings.Split(nsRaw, ",") {
		if trimmed := strings.TrimSpace(part); trimmed != "" {
			allowed = append(allowed, trimmed)
		}
	}
	return Config{
		Port:              getEnv("PORT", "8080"),
		AppSecret:         getEnv("APP_SECRET", "change-this-to-a-random-32-byte-secret-key"),
		DatabaseURL:       getEnv("DATABASE_URL", ""),
		PrometheusURL:     getEnv("PROMETHEUS_URL", ""),
		OllamaURL:         getEnv("OLLAMA_URL", "http://host.docker.internal:11434"),
		OllamaModel:       getEnv("OLLAMA_MODEL", "qwen2.5:32b-instruct"),
		AllowedNamespaces: allowed,
		DefaultSimulate:   strings.ToLower(getEnv("DEFAULT_SIMULATE", "true")) == "true",
	}
}

func getEnv(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}
