package version

import (
	"runtime/debug"
	"testing"
)

func TestResolveCommit(t *testing.T) {
	fullRev := "687860430bf0e003d42859bfbe30c1d30ab9d48a"
	infoWithVCS := &debug.BuildInfo{
		Settings: []debug.BuildSetting{
			{Key: "vcs", Value: "git"},
			{Key: "vcs.revision", Value: fullRev},
		},
	}

	t.Run("preserves explicit ldflags commit", func(t *testing.T) {
		if got := resolveCommit("abc1234", infoWithVCS); got != "abc1234" {
			t.Fatalf("resolveCommit() = %q, want %q", got, "abc1234")
		}
	})

	t.Run("falls back to truncated vcs.revision when none", func(t *testing.T) {
		if got := resolveCommit("none", infoWithVCS); got != "6878604" {
			t.Fatalf("resolveCommit() = %q, want %q", got, "6878604")
		}
	})

	t.Run("falls back to truncated vcs.revision when empty", func(t *testing.T) {
		if got := resolveCommit("", infoWithVCS); got != "6878604" {
			t.Fatalf("resolveCommit() = %q, want %q", got, "6878604")
		}
	})

	t.Run("keeps none when BuildInfo is nil", func(t *testing.T) {
		if got := resolveCommit("none", nil); got != "none" {
			t.Fatalf("resolveCommit() = %q, want %q", got, "none")
		}
	})

	t.Run("keeps none when vcs.revision is missing", func(t *testing.T) {
		info := &debug.BuildInfo{
			Settings: []debug.BuildSetting{{Key: "vcs", Value: "git"}},
		}
		if got := resolveCommit("", info); got != "none" {
			t.Fatalf("resolveCommit() = %q, want %q", got, "none")
		}
	})
}
