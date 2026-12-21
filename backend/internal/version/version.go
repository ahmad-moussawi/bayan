package version

import "runtime/debug"

// Build-time metadata populated via -ldflags.
var (
	Version   = "0.1.0-dev"
	Commit    = "none"
	BuildDate = "unknown"
)

func init() {
	if Commit == "" || Commit == "none" {
		if info, ok := debug.ReadBuildInfo(); ok {
			Commit = resolveCommit(Commit, info)
		}
	}
}

func resolveCommit(current string, info *debug.BuildInfo) string {
	if current != "" && current != "none" {
		return current
	}
	if info != nil {
		for _, setting := range info.Settings {
			if setting.Key == "vcs.revision" && setting.Value != "" {
				rev := setting.Value
				if len(rev) > 7 {
					rev = rev[:7]
				}
				return rev
			}
		}
	}
	if current != "" {
		return current
	}
	return "none"
}
