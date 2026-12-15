package ssh

import (
	"bufio"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

// LocalKeyInfo describes a discovered private key file inside the local ~/.ssh directory.
type LocalKeyInfo struct {
	Name        string `json:"name"`
	Path        string `json:"path"`
	DisplayPath string `json:"displayPath"`
}

// LocalConfigHost describes a Host entry parsed from ~/.ssh/config.
type LocalConfigHost struct {
	Alias        string `json:"alias"`
	HostName     string `json:"hostName,omitempty"`
	Port         int    `json:"port,omitempty"`
	User         string `json:"user,omitempty"`
	IdentityFile string `json:"identityFile,omitempty"`
}

// LocalSSHInfo reports local ~/.ssh keys, hosts from ~/.ssh/config, and SSH agent availability.
type LocalSSHInfo struct {
	SSHDir         string            `json:"sshDir"`
	AgentAvailable bool              `json:"agentAvailable"`
	Keys           []LocalKeyInfo    `json:"keys"`
	Hosts          []LocalConfigHost `json:"hosts"`
}

// DiscoverLocalSSH inspects <homeDir>/.ssh for private key files and config Host entries.
func DiscoverLocalSSH(homeDir string) LocalSSHInfo {
	sshDir := ""
	if strings.TrimSpace(homeDir) != "" {
		sshDir = filepath.Join(homeDir, ".ssh")
	}

	out := LocalSSHInfo{
		SSHDir:         sshDir,
		AgentAvailable: strings.TrimSpace(os.Getenv("SSH_AUTH_SOCK")) != "",
		Keys:           []LocalKeyInfo{},
		Hosts:          []LocalConfigHost{},
	}
	if sshDir == "" {
		return out
	}

	entries, err := os.ReadDir(sshDir)
	if err == nil {
		for _, entry := range entries {
			if entry.IsDir() {
				continue
			}
			name := entry.Name()
			if shouldSkipSSHFile(name) {
				continue
			}
			fullPath := filepath.Join(sshDir, name)
			info, statErr := entry.Info()
			if statErr != nil || !info.Mode().IsRegular() {
				continue
			}
			if !looksLikePEMPrivateKey(fullPath) {
				continue
			}
			out.Keys = append(out.Keys, LocalKeyInfo{
				Name:        name,
				Path:        fullPath,
				DisplayPath: "~/.ssh/" + name,
			})
		}
		sort.Slice(out.Keys, func(i, j int) bool {
			return out.Keys[i].Name < out.Keys[j].Name
		})
	}

	if configBytes, readErr := os.ReadFile(filepath.Join(sshDir, "config")); readErr == nil {
		out.Hosts = ParseSSHConfig(string(configBytes))
	}
	return out
}

func shouldSkipSSHFile(name string) bool {
	if name == "" || strings.HasPrefix(name, ".") {
		return true
	}
	lower := strings.ToLower(name)
	if strings.HasSuffix(lower, ".pub") || strings.HasSuffix(lower, ".ppk") {
		return true
	}
	if lower == "config" ||
		strings.HasPrefix(lower, "known_hosts") ||
		strings.HasPrefix(lower, "authorized_keys") {
		return true
	}
	return false
}

func looksLikePEMPrivateKey(path string) bool {
	f, err := os.Open(path)
	if err != nil {
		return false
	}
	defer f.Close()

	var buf [256]byte
	n, err := io.ReadFull(f, buf[:])
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		return false
	}
	head := strings.TrimSpace(string(buf[:n]))
	return strings.HasPrefix(head, "-----BEGIN ")
}

// ParseSSHConfig parses non-wildcard Host blocks from an OpenSSH client config string.
func ParseSSHConfig(content string) []LocalConfigHost {
	hosts := []LocalConfigHost{}
	scanner := bufio.NewScanner(strings.NewReader(content))

	var current []*LocalConfigHost
	skipBlock := false

	for scanner.Scan() {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if idx := strings.Index(line, "#"); idx >= 0 {
			line = strings.TrimSpace(line[:idx])
			if line == "" {
				continue
			}
		}

		key, value, ok := splitSSHDirective(line)
		if !ok {
			continue
		}

		switch strings.ToLower(key) {
		case "host":
			current = nil
			patterns := strings.Fields(value)
			for _, p := range patterns {
				p = trimSSHQuotes(p)
				if p == "" || strings.ContainsAny(p, "*?!") {
					continue
				}
				hosts = append(hosts, LocalConfigHost{Alias: p})
				current = append(current, &hosts[len(hosts)-1])
			}
			skipBlock = len(current) == 0
		case "match":
			current = nil
			skipBlock = true
		case "hostname":
			if !skipBlock {
				val := trimSSHQuotes(value)
				for _, item := range current {
					if item.HostName == "" {
						item.HostName = val
					}
				}
			}
		case "user":
			if !skipBlock {
				val := trimSSHQuotes(value)
				for _, item := range current {
					if item.User == "" {
						item.User = val
					}
				}
			}
		case "port":
			if !skipBlock {
				if portNum, err := strconv.Atoi(trimSSHQuotes(value)); err == nil && portNum > 0 {
					for _, item := range current {
						if item.Port == 0 {
							item.Port = portNum
						}
					}
				}
			}
		case "identityfile":
			if !skipBlock {
				val := trimSSHQuotes(value)
				for _, item := range current {
					if item.IdentityFile == "" {
						item.IdentityFile = val
					}
				}
			}
		}
	}

	return hosts
}

func splitSSHDirective(line string) (key, value string, ok bool) {
	// OpenSSH accepts "Key Value" or "Key=Value" (or "Key = Value").
	spaceIdx := strings.IndexAny(line, " \t")
	eqIdx := strings.IndexRune(line, '=')

	switch {
	case eqIdx >= 0 && (spaceIdx == -1 || eqIdx < spaceIdx):
		key = strings.TrimSpace(line[:eqIdx])
		value = strings.TrimSpace(line[eqIdx+1:])
	case spaceIdx >= 0:
		key = strings.TrimSpace(line[:spaceIdx])
		value = strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line[spaceIdx+1:]), "="))
	default:
		return "", "", false
	}

	return key, value, key != "" && value != ""
}

func trimSSHQuotes(s string) string {
	s = strings.TrimSpace(s)
	if len(s) >= 2 && ((s[0] == '"' && s[len(s)-1] == '"') || (s[0] == '\'' && s[len(s)-1] == '\'')) {
		return s[1 : len(s)-1]
	}
	return s
}
