//go:build windows

package secrets

func isPlatformKeyringAvailable() bool {
	return true
}
