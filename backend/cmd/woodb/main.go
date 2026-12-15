package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/exec"
	"os/signal"
	"runtime"
	"syscall"
	"time"

	"woodb/internal/api"
	"woodb/internal/config"
	_ "woodb/internal/db/mysql"
	"woodb/internal/session"
	"woodb/internal/version"
)

func main() {
	var (
		modeFlag            string
		addrFlag            string
		configFlag          string
		connectionsFileFlag string
		readOnlyFlag        bool
		openFlag            bool
		versionFlag         bool
	)

	flag.StringVar(&modeFlag, "mode", "", "hosting mode: local or server")
	flag.StringVar(&addrFlag, "addr", "", "listen address (e.g. 127.0.0.1:8080)")
	flag.StringVar(&configFlag, "config", "", "path to YAML config file")
	flag.StringVar(&connectionsFileFlag, "connections-file", "", "path to YAML saved connections file (default: OS user config dir in local mode)")
	flag.BoolVar(&readOnlyFlag, "read-only", false, "enforce read-only mode")
	flag.BoolVar(&openFlag, "open", false, "open browser on startup (local mode)")
	flag.BoolVar(&versionFlag, "version", false, "print version information and exit")
	flag.Parse()

	if versionFlag {
		fmt.Printf("woodb %s (commit %s, built %s)\n", version.Version, version.Commit, version.BuildDate)
		return
	}

	setFlags := make(map[string]bool)
	flag.Visit(func(f *flag.Flag) {
		setFlags[f.Name] = true
	})

	var overrides config.Overrides
	if setFlags["mode"] {
		overrides.Mode = &modeFlag
	}
	if setFlags["addr"] {
		overrides.Addr = &addrFlag
	}
	if setFlags["read-only"] {
		overrides.ReadOnly = &readOnlyFlag
	}
	if setFlags["open"] {
		overrides.OpenBrowser = &openFlag
	}
	if setFlags["connections-file"] {
		overrides.ConnectionsFile = &connectionsFileFlag
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))

	cfg, err := config.Load(configFlag, overrides)
	if err != nil {
		logger.Error("failed to load configuration", "error", err)
		os.Exit(1)
	}

	sessions := session.NewManager(cfg.SessionTTL, time.Minute)
	defer sessions.CloseAll()

	ln, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		logger.Error("failed to bind address", "addr", cfg.Addr, "error", err)
		os.Exit(1)
	}

	srv := &http.Server{
		Handler:           api.NewHandler(cfg, sessions, logger),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		logger.Info("woodb listening",
			"addr", ln.Addr().String(),
			"mode", cfg.Mode,
			"readOnly", cfg.ReadOnly,
			"version", version.Version,
		)
		if cfg.Mode == config.ModeLocal && cfg.OpenBrowser {
			url := fmt.Sprintf("http://%s", ln.Addr().String())
			if openErr := openBrowser(url); openErr != nil {
				logger.Warn("unable to open browser automatically", "url", url, "error", openErr)
			}
		}
		if serveErr := srv.Serve(ln); serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			logger.Error("http server error", "error", serveErr)
			stop()
		}
	}()

	<-ctx.Done()
	logger.Info("shutting down gracefully")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		logger.Error("graceful shutdown failed", "error", err)
		os.Exit(1)
	}
}

func openBrowser(url string) error {
	var cmd *exec.Cmd
	switch runtime.GOOS {
	case "darwin":
		cmd = exec.Command("open", url)
	case "linux":
		cmd = exec.Command("xdg-open", url)
	case "windows":
		cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", url)
	default:
		return fmt.Errorf("unsupported OS %s", runtime.GOOS)
	}
	return cmd.Start()
}
