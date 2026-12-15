package api

import (
	"errors"
	"net/http"
	"os"
	"strings"

	"woodb/internal/config"
	"woodb/internal/connections"
	sshtunnel "woodb/internal/db/ssh"
	"woodb/internal/secrets"
)

func handleListConnections(store *connections.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if store == nil {
			writeJSON(w, http.StatusOK, map[string]any{
				"storage":     "browser",
				"connections": []connections.SavedConnection{},
			})
			return
		}
		list, err := store.List()
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "connections_read_failed", err.Error())
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{
			"storage":     "file",
			"path":        store.Path(),
			"connections": list,
		})
	}
}

func handleSaveConnection(store *connections.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if store == nil {
			writeJSONError(w, http.StatusForbidden, "forbidden_storage_mode", "file-backed connection store is disabled")
			return
		}
		var req connections.SavedConnection
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if pathID := strings.TrimSpace(r.PathValue("id")); pathID != "" {
			req.ID = pathID
		}
		saved, err := store.Upsert(req)
		if err != nil {
			writeConnectionStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, saved)
	}
}

func handleDuplicateConnection(store *connections.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if store == nil {
			writeJSONError(w, http.StatusForbidden, "forbidden_storage_mode", "file-backed connection store is disabled")
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		if id == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "connection id is required")
			return
		}
		copyConn, err := store.Duplicate(id)
		if err != nil {
			writeConnectionStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, copyConn)
	}
}

func handleMarkConnectionUsed(store *connections.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if store == nil {
			writeJSONError(w, http.StatusForbidden, "forbidden_storage_mode", "file-backed connection store is disabled")
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		if id == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "connection id is required")
			return
		}
		updated, err := store.MarkUsed(id)
		if err != nil {
			writeConnectionStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, updated)
	}
}

func handleDeleteConnection(store *connections.Store) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if store == nil {
			writeJSONError(w, http.StatusForbidden, "forbidden_storage_mode", "file-backed connection store is disabled")
			return
		}
		id := strings.TrimSpace(r.PathValue("id"))
		if id == "" {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "connection id is required")
			return
		}
		if err := store.Delete(id); err != nil {
			writeConnectionStoreError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
	}
}

func writeConnectionStoreError(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, connections.ErrNotFound):
		writeJSONError(w, http.StatusNotFound, "not_found", err.Error())
	case errors.Is(err, secrets.ErrUnavailable):
		writeJSONError(w, http.StatusBadRequest, "keychain_unavailable", err.Error())
	default:
		writeJSONError(w, http.StatusInternalServerError, "connections_write_failed", err.Error())
	}
}

func handleLocalSSHInfo(cfg *config.Config) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if cfg.Mode != config.ModeLocal {
			writeJSONError(w, http.StatusForbidden, "forbidden_local_feature", "local SSH discovery is only available in local mode")
			return
		}
		homeDir, _ := os.UserHomeDir()
		writeJSON(w, http.StatusOK, sshtunnel.DiscoverLocalSSH(homeDir))
	}
}
