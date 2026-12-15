//go:build darwin

package secrets

import "os"

func isPlatformKeyringAvailable() bool {
	info, err := os.Stat("/usr/bin/security")
	return err == nil && !info.IsDir()
}
