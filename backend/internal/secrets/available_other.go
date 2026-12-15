//go:build !darwin && !windows && !linux

package secrets

func isPlatformKeyringAvailable() bool {
	return false
}
