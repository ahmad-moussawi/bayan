package api

import (
	"net/http"
	"strconv"
	"strings"

	"woodb/internal/db"
)

func handleServerStatus() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		status, err := sess.Conn.ServerStatus(r.Context())
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, status)
	}
}

func handleListProcesses() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		procs, err := sess.Conn.ListProcesses(r.Context())
		if err != nil {
			writeDBError(w, err)
			return
		}
		if procs == nil {
			procs = []db.ProcessInfo{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"processes": procs})
	}
}

func handleKillProcess() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		if !requireWritable(w, sess) {
			return
		}
		id, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
		if err != nil || id == 0 {
			writeJSONError(w, http.StatusBadRequest, "invalid_input", "valid numeric process id is required")
			return
		}

		var body struct {
			QueryOnly bool `json:"queryOnly"`
		}
		if r.Body != nil {
			_ = decodeJSON(w, r, &body)
		}

		if err := sess.Conn.KillProcess(r.Context(), id, body.QueryOnly); err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"killed": true})
	}
}

func handleListVariables() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		vars, err := sess.Conn.ListVariables(r.Context(), r.URL.Query().Get("filter"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		if vars == nil {
			vars = []db.ServerVariable{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"variables": vars})
	}
}

func handleSetGlobalVariable() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req struct {
			Value   string `json:"value"`
			Preview bool   `json:"preview"`
		}
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.SetGlobalVariable(r.Context(), r.PathValue("name"), req.Value, req.Preview)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleListUsers() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		users, err := sess.Conn.ListUsers(r.Context())
		if err != nil {
			writeDBError(w, err)
			return
		}
		if users == nil {
			users = []db.UserAccount{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"users": users})
	}
}

func handleShowUserGrants() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		q := r.URL.Query()
		ctx := db.WithDatabase(r.Context(), strings.TrimSpace(q.Get("database")))
		grants, err := sess.Conn.ShowUserGrants(ctx, q.Get("user"), q.Get("host"))
		if err != nil {
			writeDBError(w, err)
			return
		}
		if grants == nil {
			grants = []string{}
		}
		writeJSON(w, http.StatusOK, map[string]any{"grants": grants})
	}
}

func handleCreateUser() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var body struct {
			User       string `json:"user"`
			Host       string `json:"host"`
			Password   string `json:"password"`
			Superuser  bool   `json:"superuser"`
			CreateDB   bool   `json:"createDb"`
			CreateRole bool   `json:"createRole"`
			Login      *bool  `json:"login"`
			Preview    bool   `json:"preview"`
		}
		if err := decodeJSON(w, r, &body); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if !body.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.CreateUser(r.Context(), db.CreateUserRequest{
			User:       body.User,
			Host:       body.Host,
			Password:   body.Password,
			Superuser:  body.Superuser,
			CreateDB:   body.CreateDB,
			CreateRole: body.CreateRole,
			Login:      body.Login,
			Preview:    body.Preview,
		})
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleDropUser() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var body struct {
			User    string `json:"user"`
			Host    string `json:"host"`
			Preview bool   `json:"preview"`
		}
		if err := decodeJSON(w, r, &body); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if !body.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.DropUser(r.Context(), body.User, body.Host, body.Preview)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}

func handleChangePrivileges() http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		sess := sessionFromContext(r.Context())
		var req db.PrivilegeChangeRequest
		if err := decodeJSON(w, r, &req); err != nil {
			writeJSONError(w, http.StatusBadRequest, "invalid_json", err.Error())
			return
		}
		if !req.Preview && !requireWritable(w, sess) {
			return
		}
		res, err := sess.Conn.ChangePrivileges(r.Context(), req)
		if err != nil {
			writeDBError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, res)
	}
}
