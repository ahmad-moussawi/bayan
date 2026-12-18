//go:build !windows

package main

import (
	"log/slog"

	"bayan/internal/config"
)

func maybeRunAsService(_ *config.Config, _ *slog.Logger) (bool, error) {
	return false, nil
}
