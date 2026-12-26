package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/dungtm/kubeperfapp/internal/api"
	"github.com/dungtm/kubeperfapp/internal/config"
	"github.com/dungtm/kubeperfapp/internal/db"
)

func main() {
	cfg := config.Load()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	store, err := db.Connect(ctx, cfg.DatabaseURL)
	cancel()
	if err != nil {
		log.Printf("TimescaleDB unavailable (%v) — running with in-memory fallback", err)
	} else {
		defer store.Close()
		log.Println("Connected to TimescaleDB successfully")
	}

	srv := api.NewServer(cfg, store)
	httpSrv := &http.Server{
		Addr:         ":" + cfg.Port,
		Handler:      srv.Handler(),
		ReadTimeout:  30 * time.Second,
		WriteTimeout: 0, // SSE stream stays open
		IdleTimeout:  120 * time.Second,
	}

	go func() {
		log.Printf("KubePulse Perf listening on http://0.0.0.0:%s", cfg.Port)
		if err := httpSrv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatalf("server failed: %v", err)
		}
	}()

	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	log.Println("Shutting down gracefully...")
	shutCtx, shutCancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer shutCancel()
	_ = httpSrv.Shutdown(shutCtx)
}
