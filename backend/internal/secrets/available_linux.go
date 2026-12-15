//go:build linux

package secrets

import (
	"errors"
	"os"
	"strings"

	"github.com/zalando/go-keyring"
)

func isPlatformKeyringAvailable() bool {
	if strings.TrimSpace(os.Getenv("DBUS_SESSION_BUS_ADDRESS")) == "" {
		return false
	}
	_, err := keyring.Get(ServiceName, "__woodb_probe__")
	return err == nil || errors.Is(err, keyring.ErrNotFound)
}
