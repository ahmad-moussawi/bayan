package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/url"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"bayan/internal/config"
	"bayan/internal/connections"
	"bayan/internal/db"
	sshtunnel "bayan/internal/db/ssh"
	"bayan/internal/devapi"
	"bayan/internal/secrets"
)

type runningCLIAPI struct {
	info    *devapi.EndpointInfo
	manager *devapi.Manager
	conn    db.Conn
}

func (r *runningCLIAPI) close() {
	if r == nil {
		return
	}
	if r.manager != nil {
		r.manager.CloseAll()
	}
	if r.conn != nil {
		_ = r.conn.Close()
	}
}

func runDevAPICLI(subcmd string, args []string) error {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))

	running, openBrowserFlag, err := startDevAPIFromArgs(ctx, subcmd, args, os.Stdout, logger, secrets.NewDefaultStore(true))
	if err != nil {
		return err
	}
	defer running.close()

	printCLIStartupSummary(os.Stdout, running.info)
	if openBrowserFlag {
		openTarget := running.info.DocsURL
		if openTarget == "" {
			openTarget = running.info.GraphQLURL
		}
		if openTarget != "" {
			if openErr := openBrowser(openTarget); openErr != nil {
				logger.Warn("unable to open browser automatically", "url", openTarget, "error", openErr)
			}
		}
	}

	<-ctx.Done()
	fmt.Fprintln(os.Stdout, "\nShutting down Dev API server...")
	return nil
}

func startDevAPIFromArgs(
	ctx context.Context,
	subcmd string,
	args []string,
	out io.Writer,
	logger *slog.Logger,
	sec secrets.Store,
) (*runningCLIAPI, bool, error) {
	if logger == nil {
		logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}
	if sec == nil {
		sec = secrets.DisabledStore{}
	}

	fs := flag.NewFlagSet("bayan "+subcmd, flag.ContinueOnError)
	fs.SetOutput(out)

	var (
		connectionFlag      string
		connectionsFileFlag string
		configFlag          string
		dsnFlag             string
		engineFlag          string
		hostFlag            string
		dbPortFlag          int
		socketFlag          string
		userFlag            string
		passwordFlag        string
		tlsFlag             string
		databaseFlag        string
		schemaFlag          string
		addrFlag            string
		readOnlyFlag        bool
		writableFlag        bool
		restFlag            bool
		graphqlFlag         bool
		apiKeyFlag          string
		corsFlag            string
		tablesFlag          string
		openFlag            bool
	)

	defaultREST := subcmd != "graphql"
	defaultGraphQL := subcmd != "rest"

	fs.StringVar(&connectionFlag, "connection", "", "saved connection ID or name from connections.yaml")
	fs.StringVar(&connectionsFileFlag, "connections-file", "", "path to YAML saved connections file")
	fs.StringVar(&configFlag, "config", "", "path to YAML config file")
	fs.StringVar(&dsnFlag, "dsn", "", "database DSN (postgres://, postgresql://, mysql://, mariadb://, sqlite://)")
	fs.StringVar(&engineFlag, "engine", "", "database engine: mysql, mariadb, postgres, sqlite")
	fs.StringVar(&hostFlag, "host", "127.0.0.1", "database host")
	fs.IntVar(&dbPortFlag, "db-port", 0, "database port (0 = engine default)")
	fs.StringVar(&socketFlag, "socket", "", "unix socket path for MySQL/MariaDB/PostgreSQL")
	fs.StringVar(&userFlag, "user", "", "database username")
	fs.StringVar(&passwordFlag, "password", "", "database password (fallback: BAYAN_DB_PASSWORD)")
	fs.StringVar(&tlsFlag, "tls", "preferred", "TLS mode: disable, preferred, require, skip-verify")
	fs.StringVar(&databaseFlag, "database", "", "database name or SQLite file path")
	fs.StringVar(&schemaFlag, "schema", "", "PostgreSQL schema name (default: public or first non-system schema)")
	fs.StringVar(&addrFlag, "addr", "127.0.0.1:4000", "Dev API listen address")
	fs.BoolVar(&restFlag, "rest", defaultREST, "enable REST API, OpenAPI 3.1, and /docs")
	fs.BoolVar(&graphqlFlag, "graphql", defaultGraphQL, "enable GraphQL API, /graphql playground, and /graphql/schema.sdl")
	fs.BoolVar(&readOnlyFlag, "read-only", true, "run API in read-only mode")
	fs.BoolVar(&writableFlag, "writable", false, "allow write mutations (overrides default read-only)")
	fs.StringVar(&apiKeyFlag, "api-key", "", "optional API key required via Bearer token or X-API-Key (fallback: BAYAN_API_KEY)")
	fs.StringVar(&corsFlag, "cors", "*", "comma-separated CORS origins")
	fs.StringVar(&tablesFlag, "tables", "", "comma-separated allowlist of tables/views to expose")
	fs.BoolVar(&openFlag, "open", false, "open interactive /docs or /graphql playground in default browser on startup")

	fs.Usage = func() {
		fmt.Fprintf(out, "Usage: bayan %s [flags]\n\n", subcmd)
		fmt.Fprintln(out, "Expose a database as a local REST and/or GraphQL API with interactive offline docs.")
		fmt.Fprintln(out, "\nExamples:")
		fmt.Fprintf(out, "  bayan %s --connection \"Local SQLite\"\n", subcmd)
		fmt.Fprintf(out, "  bayan %s --dsn postgres://user:pass@127.0.0.1:5432/mydb --addr 127.0.0.1:4000 --writable\n", subcmd)
		fmt.Fprintf(out, "  bayan %s --engine sqlite --database ./dev.sqlite --tables users,posts\n\n", subcmd)
		fs.PrintDefaults()
	}

	if err := fs.Parse(args); err != nil {
		return nil, false, err
	}

	setFlags := make(map[string]bool)
	fs.Visit(func(f *flag.Flag) {
		setFlags[f.Name] = true
	})

	if !restFlag && !graphqlFlag {
		return nil, false, errors.New("at least one protocol must be enabled (--rest or --graphql)")
	}

	if setFlags["read-only"] && readOnlyFlag && writableFlag {
		return nil, false, errors.New("cannot specify both --read-only=true and --writable")
	}
	if (strings.TrimSpace(connectionFlag) != "" || strings.TrimSpace(dsnFlag) != "") &&
		(setFlags["host"] || setFlags["db-port"] || setFlags["socket"] || setFlags["user"]) {
		fmt.Fprintln(out, "warning: --host, --db-port, --socket, and --user are ignored when --connection or --dsn is specified")
	}

	connCfg, err := resolveCLIConnectionConfig(cliConnOptions{
		connection:      connectionFlag,
		connectionsFile: connectionsFileFlag,
		configPath:      configFlag,
		dsn:             dsnFlag,
		engine:          engineFlag,
		host:            hostFlag,
		dbPort:          dbPortFlag,
		socket:          socketFlag,
		user:            userFlag,
		password:        passwordFlag,
		tls:             tlsFlag,
		database:        databaseFlag,
		setFlags:        setFlags,
	}, sec)
	if err != nil {
		return nil, false, err
	}

	effectiveReadOnly := readOnlyFlag
	if writableFlag {
		effectiveReadOnly = false
	}
	if setFlags["read-only"] && !writableFlag {
		effectiveReadOnly = readOnlyFlag
	}
	if connCfg.ReadOnly {
		if writableFlag {
			fmt.Fprintln(out, "warning: saved connection is read-only; keeping API in read-only mode")
		}
		effectiveReadOnly = true
	}
	connCfg.ReadOnly = effectiveReadOnly

	apiKey := strings.TrimSpace(apiKeyFlag)
	if apiKey == "" {
		apiKey = strings.TrimSpace(os.Getenv("BAYAN_API_KEY"))
	}
	if apiKey == "" && !effectiveReadOnly && !isCLILoopbackAddr(addrFlag) {
		fmt.Fprintf(out, "warning: exposing writable API on non-loopback address %s without --api-key\n", addrFlag)
	}

	drv, err := db.Get(connCfg.Engine)
	if err != nil {
		return nil, false, err
	}

	dialCtx, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()

	conn, err := drv.Open(dialCtx, connCfg)
	if err != nil {
		return nil, false, fmt.Errorf("connect database: %w", err)
	}

	targetDB := strings.TrimSpace(databaseFlag)
	if targetDB == "" {
		targetDB = connCfg.Database
	}
	if connCfg.Engine == db.EngineSQLite {
		targetDB = "main"
	}

	mgr := devapi.NewManager(logger)
	info, err := mgr.Start(dialCtx, "cli", conn, devapi.Config{
		Database:         targetDB,
		Schema:           strings.TrimSpace(schemaFlag),
		Addr:             addrFlag,
		ReadOnly:         effectiveReadOnly,
		APIKey:           apiKey,
		CORSOrigins:      splitCommaArg(corsFlag),
		Tables:           splitCommaArg(tablesFlag),
		EnableREST:       restFlag,
		EnableGraphQL:    graphqlFlag,
		AllowNonLoopback: true,
	})
	if err != nil {
		mgr.CloseAll()
		_ = conn.Close()
		return nil, false, err
	}

	return &runningCLIAPI{
		info:    info,
		manager: mgr,
		conn:    conn,
	}, openFlag, nil
}

type cliConnOptions struct {
	connection      string
	connectionsFile string
	configPath      string
	dsn             string
	engine          string
	host            string
	dbPort          int
	socket          string
	user            string
	password        string
	tls             string
	database        string
	setFlags        map[string]bool
}

func resolveCLIConnectionConfig(opts cliConnOptions, sec secrets.Store) (db.ConnectionConfig, error) {
	if ref := strings.TrimSpace(opts.connection); ref != "" {
		connFile := strings.TrimSpace(opts.connectionsFile)
		if connFile == "" {
			localMode := config.ModeLocal
			cfg, err := config.Load(opts.configPath, config.Overrides{Mode: &localMode})
			if err != nil {
				return db.ConnectionConfig{}, err
			}
			connFile = cfg.EffectiveConnectionsFile()
		}
		if connFile == "" {
			return db.ConnectionConfig{}, errors.New("unable to locate connections.yaml; pass --connections-file")
		}
		store := connections.NewStoreWithSecrets(connFile, sec)
		saved, err := findSavedConnection(store, ref)
		if err != nil {
			return db.ConnectionConfig{}, err
		}
		cfg := savedConnectionToDBConfig(saved, sec)
		if opts.setFlags["database"] && strings.TrimSpace(opts.database) != "" {
			cfg.Database = strings.TrimSpace(opts.database)
		}
		if opts.setFlags["password"] && opts.password != "" {
			cfg.Password = opts.password
		} else if cfg.Password == "" {
			cfg.Password = os.Getenv("BAYAN_DB_PASSWORD")
		}
		return cfg, nil
	}

	if dsn := strings.TrimSpace(opts.dsn); dsn != "" {
		cfg, err := parseDatabaseDSN(dsn)
		if err != nil {
			return db.ConnectionConfig{}, err
		}
		if opts.setFlags["database"] && strings.TrimSpace(opts.database) != "" {
			cfg.Database = strings.TrimSpace(opts.database)
		}
		if opts.setFlags["password"] && opts.password != "" {
			cfg.Password = opts.password
		} else if cfg.Password == "" {
			cfg.Password = os.Getenv("BAYAN_DB_PASSWORD")
		}
		if opts.setFlags["tls"] && strings.TrimSpace(opts.tls) != "" {
			cfg.TLS = strings.TrimSpace(opts.tls)
		}
		return cfg, nil
	}

	engine := strings.ToLower(strings.TrimSpace(opts.engine))
	if engine == "" {
		return db.ConnectionConfig{}, errors.New("specify --connection, --dsn, or --engine")
	}
	password := opts.password
	if password == "" {
		password = os.Getenv("BAYAN_DB_PASSWORD")
	}
	cfg := db.ConnectionConfig{
		Engine:   engine,
		Host:     strings.TrimSpace(opts.host),
		Port:     opts.dbPort,
		Socket:   strings.TrimSpace(opts.socket),
		Username: strings.TrimSpace(opts.user),
		Password: password,
		Database: strings.TrimSpace(opts.database),
		TLS:      strings.TrimSpace(opts.tls),
	}
	if engine == db.EngineSQLite && cfg.Database == "" {
		return db.ConnectionConfig{}, errors.New("--database file path is required for sqlite")
	}
	return cfg, nil
}

func findSavedConnection(store *connections.Store, ref string) (connections.SavedConnection, error) {
	list, err := store.List()
	if err != nil {
		return connections.SavedConnection{}, err
	}
	for _, c := range list {
		if c.ID == ref {
			return c, nil
		}
	}
	for _, c := range list {
		if strings.EqualFold(c.Name, ref) {
			return c, nil
		}
	}
	return connections.SavedConnection{}, fmt.Errorf("saved connection %q not found in %s", ref, store.Path())
}

func savedConnectionToDBConfig(saved connections.SavedConnection, sec secrets.Store) db.ConnectionConfig {
	cfg := db.ConnectionConfig{
		Engine:          saved.Engine,
		Host:            saved.Host,
		Port:            saved.Port,
		Socket:          saved.Socket,
		Username:        saved.Username,
		Database:        saved.Database,
		CreateIfMissing: saved.CreateIfMissing,
		TLS:             saved.TLS,
		ReadOnly:        saved.ReadOnly,
	}
	if sec != nil && sec.Available() {
		if pw, err := sec.Get(secrets.DBPasswordKey(saved.ID)); err == nil {
			cfg.Password = pw
		}
	}
	if saved.SSH != nil && saved.SSH.Enabled {
		sshCfg := &sshtunnel.Config{
			Enabled:            true,
			Host:               saved.SSH.Host,
			Port:               saved.SSH.Port,
			User:               saved.SSH.User,
			PrivateKeyPath:     saved.SSH.PrivateKeyPath,
			UseAgent:           saved.SSH.AuthMethod == "agent",
			HostKeyFingerprint: saved.SSH.HostKeyFingerprint,
		}
		if sec != nil && sec.Available() && !sshCfg.UseAgent {
			if val, err := sec.Get(secrets.SSHSecretKey(saved.ID)); err == nil {
				if strings.TrimSpace(sshCfg.PrivateKeyPath) != "" {
					sshCfg.Passphrase = val
				} else {
					sshCfg.Password = val
				}
			}
		}
		cfg.SSH = sshCfg
	}
	return cfg
}

func parseDatabaseDSN(raw string) (db.ConnectionConfig, error) {
	u, err := url.Parse(strings.TrimSpace(raw))
	if err != nil {
		return db.ConnectionConfig{}, fmt.Errorf("invalid DSN: %w", err)
	}
	scheme := strings.ToLower(u.Scheme)
	switch scheme {
	case "postgres", "postgresql":
		port := 5432
		if p := u.Port(); p != "" {
			if parsed, convErr := strconv.Atoi(p); convErr == nil {
				port = parsed
			} else {
				return db.ConnectionConfig{}, fmt.Errorf("invalid port %q in DSN", p)
			}
		}
		pw, _ := u.User.Password()
		tlsMode := "preferred"
		if ssl := strings.TrimSpace(u.Query().Get("sslmode")); ssl != "" {
			tlsMode = ssl
		}
		return db.ConnectionConfig{
			Engine:   db.EnginePostgres,
			Host:     u.Hostname(),
			Port:     port,
			Username: u.User.Username(),
			Password: pw,
			Database: strings.TrimPrefix(u.Path, "/"),
			TLS:      tlsMode,
		}, nil
	case "mysql", "mariadb":
		port := 3306
		if p := u.Port(); p != "" {
			if parsed, convErr := strconv.Atoi(p); convErr == nil {
				port = parsed
			} else {
				return db.ConnectionConfig{}, fmt.Errorf("invalid port %q in DSN", p)
			}
		}
		pw, _ := u.User.Password()
		eng := db.EngineMySQL
		if scheme == "mariadb" {
			eng = db.EngineMariaDB
		}
		tlsMode := "preferred"
		if t := strings.TrimSpace(u.Query().Get("tls")); t != "" {
			tlsMode = t
		}
		return db.ConnectionConfig{
			Engine:   eng,
			Host:     u.Hostname(),
			Port:     port,
			Username: u.User.Username(),
			Password: pw,
			Database: strings.TrimPrefix(u.Path, "/"),
			TLS:      tlsMode,
		}, nil
	case "sqlite", "sqlite3":
		dbPath := u.Path
		if u.Opaque != "" {
			dbPath = u.Opaque
		} else if u.Host != "" && !strings.EqualFold(u.Host, "localhost") {
			dbPath = u.Host + dbPath
		}
		if strings.TrimSpace(dbPath) == "" {
			return db.ConnectionConfig{}, errors.New("sqlite DSN must include a file path (e.g. sqlite:///path/to/dev.sqlite)")
		}
		return db.ConnectionConfig{
			Engine:   db.EngineSQLite,
			Database: dbPath,
		}, nil
	default:
		return db.ConnectionConfig{}, fmt.Errorf("unsupported DSN scheme %q (expected postgres, postgresql, mysql, mariadb, or sqlite)", scheme)
	}
}

func splitCommaArg(raw string) []string {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	parts := strings.Split(raw, ",")
	out := make([]string, 0, len(parts))
	for _, p := range parts {
		if t := strings.TrimSpace(p); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func isCLILoopbackAddr(addr string) bool {
	host, _, err := net.SplitHostPort(strings.TrimSpace(addr))
	if err != nil {
		return false
	}
	h := strings.ToLower(strings.TrimSpace(host))
	return h == "127.0.0.1" || h == "localhost" || h == "::1"
}

func printCLIStartupSummary(w io.Writer, info *devapi.EndpointInfo) {
	mode := "read-only"
	if !info.ReadOnly {
		mode = "read-write"
	}
	auth := "none"
	if info.HasAPIKey {
		auth = "API key (Bearer / X-API-Key)"
	}
	target := info.Database
	if info.Schema != "" {
		target += "." + info.Schema
	}
	heading := "Bayan Dev API"
	if info.EnableREST && !info.EnableGraphQL {
		heading = "Bayan Dev REST API"
	} else if !info.EnableREST && info.EnableGraphQL {
		heading = "Bayan Dev GraphQL API"
	} else if info.EnableREST && info.EnableGraphQL {
		heading = "Bayan Dev REST & GraphQL API"
	}
	fmt.Fprintf(w, "%s listening for %s (%s)\n", heading, target, info.Engine)
	if info.EnableREST {
		fmt.Fprintf(w, "  REST Base:       %s\n", info.RestBaseURL)
		fmt.Fprintf(w, "  REST Playground: %s\n", info.DocsURL)
		fmt.Fprintf(w, "  OpenAPI:         %s\n", info.OpenAPIURL)
	}
	if info.EnableGraphQL {
		fmt.Fprintf(w, "  GraphQL:         %s\n", info.GraphQLURL)
		fmt.Fprintf(w, "  GraphQL SDL:     %s\n", info.GraphQLSDLURL)
	}
	fmt.Fprintf(w, "  Mode:            %s\n", mode)
	fmt.Fprintf(w, "  Auth:            %s\n", auth)
	fmt.Fprintf(w, "  Resources:       %d exposed\n", len(info.Tables))
	for _, t := range info.Tables {
		if info.EnableREST {
			fmt.Fprintf(w, "    - %-20s %s (%s)\n", t.Name, t.RowPath, t.Type)
		} else {
			fmt.Fprintf(w, "    - %-20s (%s)\n", t.Name, t.Type)
		}
	}
	fmt.Fprintln(w, "Press Ctrl+C to stop.")
}
