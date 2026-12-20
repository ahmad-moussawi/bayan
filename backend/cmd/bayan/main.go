package main

import (
	"context"
	"crypto/tls"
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

	"bayan/internal/api"
	"bayan/internal/config"
	_ "bayan/internal/db/mysql"
	_ "bayan/internal/db/postgres"
	_ "bayan/internal/db/sqlite"
	"bayan/internal/devapi"
	"bayan/internal/secrets"
	"bayan/internal/session"
	"bayan/internal/version"
)

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "api" || os.Args[1] == "rest" || os.Args[1] == "graphql") {
		if err := runDevAPICLI(os.Args[1], os.Args[2:]); err != nil {
			if errors.Is(err, flag.ErrHelp) {
				return
			}
			fmt.Fprintf(os.Stderr, "error: %v\n", err)
			os.Exit(1)
		}
		return
	}
	var (
		modeFlag            string
		addrFlag            string
		configFlag          string
		connectionsFileFlag string
		tlsCertFlag         string
		tlsKeyFlag          string
		readOnlyFlag        bool
		openFlag            bool
		enableDevAPIFlag    bool
		versionFlag         bool
	)

	flag.StringVar(&modeFlag, "mode", "", "hosting mode: local or server")
	flag.StringVar(&addrFlag, "addr", "", "listen address (e.g. 127.0.0.1:8080)")
	flag.StringVar(&configFlag, "config", "", "path to YAML config file")
	flag.StringVar(&connectionsFileFlag, "connections-file", "", "path to YAML saved connections file (default: OS user config dir in local mode)")
	flag.StringVar(&tlsCertFlag, "tls-cert", "", "path to TLS certificate PEM file to enable native HTTPS")
	flag.StringVar(&tlsKeyFlag, "tls-key", "", "path to TLS private key PEM file to enable native HTTPS")
	flag.BoolVar(&readOnlyFlag, "read-only", false, "enforce read-only mode")
	flag.BoolVar(&openFlag, "open", false, "open browser on startup (local mode)")
	flag.BoolVar(&enableDevAPIFlag, "enable-dev-api", false, "allow UI-managed REST API endpoints in server mode (always enabled in local mode)")
	flag.BoolVar(&versionFlag, "version", false, "print version information and exit")
	flag.Parse()

	if versionFlag {
		fmt.Printf("bayan %s (commit %s, built %s)\n", version.Version, version.Commit, version.BuildDate)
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
	if setFlags["enable-dev-api"] {
		overrides.EnableDevAPI = &enableDevAPIFlag
	}
	if setFlags["connections-file"] {
		overrides.ConnectionsFile = &connectionsFileFlag
	}
	if setFlags["tls-cert"] {
		overrides.TLSCert = &tlsCertFlag
	}
	if setFlags["tls-key"] {
		overrides.TLSKey = &tlsKeyFlag
	}

	logger := slog.New(slog.NewTextHandler(os.Stdout, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))

	cfg, err := config.Load(configFlag, overrides)
	if err != nil {
		logger.Error("failed to load configuration", "error", err)
		os.Exit(1)
	}

	if handled, svcErr := maybeRunAsService(cfg, logger); handled {
		if svcErr != nil {
			logger.Error("windows service failed", "error", svcErr)
			os.Exit(1)
		}
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	if err := runServer(ctx, cfg, logger); err != nil {
		logger.Error("server exited with error", "error", err)
		os.Exit(1)
	}
}

func runServer(ctx context.Context, cfg *config.Config, logger *slog.Logger) error {
	sessions := session.NewManager(cfg.SessionTTL, time.Minute)
	defer sessions.CloseAll()

	devAPIs := devapi.NewManager(logger)
	defer devAPIs.CloseAll()

	ln, err := net.Listen("tcp", cfg.Addr)
	if err != nil {
		return fmt.Errorf("bind %s: %w", cfg.Addr, err)
	}

	srv := &http.Server{
		Handler: api.NewHandlerWithOptions(cfg, sessions, api.HandlerOptions{
			Secrets: secrets.NewDefaultStore(cfg.Mode == config.ModeLocal),
			DevAPI:  devAPIs,
		}, logger),
		ReadHeaderTimeout: 10 * time.Second,
		IdleTimeout:       60 * time.Second,
	}
	if cfg.TLSEnabled() {
		srv.TLSConfig = &tls.Config{MinVersion: tls.VersionTLS12}
	}

	serveErrCh := make(chan error, 1)
	go func() {
		logger.Info("bayan listening",
			"addr", ln.Addr().String(),
			"mode", cfg.Mode,
			"readOnly", cfg.ReadOnly,
			"tls", cfg.TLSEnabled(),
			"version", version.Version,
		)
		if cfg.Mode == config.ModeLocal && cfg.OpenBrowser {
			scheme := "http"
			if cfg.TLSEnabled() {
				scheme = "https"
			}
			url := fmt.Sprintf("%s://%s", scheme, ln.Addr().String())
			if openErr := openBrowser(url); openErr != nil {
				logger.Warn("unable to open browser automatically", "url", url, "error", openErr)
			}
		}
		var serveErr error
		if cfg.TLSEnabled() {
			serveErr = srv.ServeTLS(ln, cfg.TLSCert, cfg.TLSKey)
		} else {
			serveErr = srv.Serve(ln)
		}
		if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
			serveErrCh <- serveErr
			return
		}
		serveErrCh <- nil
	}()

	select {
	case <-ctx.Done():
		logger.Info("shutting down gracefully")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		if err := srv.Shutdown(shutdownCtx); err != nil {
			return fmt.Errorf("graceful shutdown: %w", err)
		}
		return <-serveErrCh
	case err := <-serveErrCh:
		return err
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
