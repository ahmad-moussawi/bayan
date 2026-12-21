package main

import (
	"context"
	_ "embed"
	"flag"
	"fmt"
	"log/slog"
	"os"
	"runtime"
	"sync"

	"github.com/wailsapp/wails/v2"
	"github.com/wailsapp/wails/v2/pkg/menu"
	"github.com/wailsapp/wails/v2/pkg/options"
	"github.com/wailsapp/wails/v2/pkg/options/assetserver"
	"github.com/wailsapp/wails/v2/pkg/options/linux"
	"github.com/wailsapp/wails/v2/pkg/options/mac"
	"github.com/wailsapp/wails/v2/pkg/options/windows"
	wailsruntime "github.com/wailsapp/wails/v2/pkg/runtime"

	"bayan/pkg/bayanapp"
)

//go:embed build/appicon.png
var appIcon []byte

func main() {
	configPath := flag.String("config", "", "path to YAML config file")
	flag.Parse()

	logger := slog.New(slog.NewTextHandler(os.Stderr, &slog.HandlerOptions{
		Level: slog.LevelInfo,
	}))

	var (
		ctxMu      sync.RWMutex
		runtimeCtx context.Context
	)
	getCtx := func() context.Context {
		ctxMu.RLock()
		defer ctxMu.RUnlock()
		return runtimeCtx
	}

	desktopApp, err := bayanapp.NewDesktop(*configPath, bayanapp.DesktopHooks{
		SaveFile: func(defaultFilename string) (string, error) {
			ctx := getCtx()
			if ctx == nil {
				return "", fmt.Errorf("desktop window is not ready")
			}
			return wailsruntime.SaveFileDialog(ctx, wailsruntime.SaveDialogOptions{
				Title:           "Save Export",
				DefaultFilename: defaultFilename,
			})
		},
		OpenFile: func(title string) (string, error) {
			ctx := getCtx()
			if ctx == nil {
				return "", fmt.Errorf("desktop window is not ready")
			}
			return wailsruntime.OpenFileDialog(ctx, wailsruntime.OpenDialogOptions{
				Title: title,
				Filters: []wailsruntime.FileFilter{
					{DisplayName: "SQL & CSV Files (*.sql, *.gz, *.csv)", Pattern: "*.sql;*.gz;*.csv;*.txt"},
					{DisplayName: "All Files (*.*)", Pattern: "*"},
				},
			})
		},
		OpenDatabaseFile: func(title string) (string, error) {
			ctx := getCtx()
			if ctx == nil {
				return "", fmt.Errorf("desktop window is not ready")
			}
			return wailsruntime.OpenFileDialog(ctx, wailsruntime.OpenDialogOptions{
				Title: title,
				Filters: []wailsruntime.FileFilter{
					{DisplayName: "SQLite Databases (*.sqlite, *.sqlite3, *.db)", Pattern: "*.sqlite;*.sqlite3;*.db"},
					{DisplayName: "All Files (*.*)", Pattern: "*"},
				},
			})
		},
		OpenURL: func(targetURL string) error {
			ctx := getCtx()
			if ctx == nil {
				return fmt.Errorf("desktop window is not ready")
			}
			wailsruntime.BrowserOpenURL(ctx, targetURL)
			return nil
		},
	}, logger)
	if err != nil {
		logger.Error("failed to initialize Bayan desktop", "error", err)
		os.Exit(1)
	}

	var appMenu *menu.Menu
	if runtime.GOOS == "darwin" {
		appMenu = menu.NewMenu()
		appMenu.Append(menu.AppMenu())
		appMenu.Append(menu.EditMenu())
		appMenu.Append(menu.WindowMenu())
	}

	aboutVersion := desktopApp.Version()
	if commit := desktopApp.Commit(); commit != "" && commit != "none" {
		aboutVersion = fmt.Sprintf("%s (%s)", aboutVersion, commit)
	}

	err = wails.Run(&options.App{
		Title:     "Bayan",
		Width:     1320,
		Height:    840,
		MinWidth:  960,
		MinHeight: 620,
		Menu:      appMenu,
		AssetServer: &assetserver.Options{
			Assets:  desktopApp.FrontendFS(),
			Handler: desktopApp.Handler(),
		},
		OnStartup: func(ctx context.Context) {
			ctxMu.Lock()
			runtimeCtx = ctx
			ctxMu.Unlock()
		},
		OnShutdown: func(_ context.Context) {
			desktopApp.Close()
		},
		Mac: &mac.Options{
			TitleBar:                     mac.TitleBarDefault(),
			DisableEscapeExitsFullscreen: true,
			About: &mac.AboutInfo{
				Title:   "Bayan",
				Message: fmt.Sprintf("Modern MySQL, MariaDB, PostgreSQL & SQLite IDE\nVersion %s", aboutVersion),
				Icon:    appIcon,
			},
		},
		Windows: &windows.Options{
			Theme: windows.SystemDefault,
		},
		Linux: &linux.Options{
			Icon:        appIcon,
			ProgramName: "Bayan",
		},
	})
	if err != nil {
		desktopApp.Close()
		logger.Error("wails desktop runtime exited with error", "error", err)
		os.Exit(1)
	}
}
