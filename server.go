package main

import (
	"archive/zip"
	"bytes"
	"cmp"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"math"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"

	"golang.org/x/crypto/bcrypt"
	_ "modernc.org/sqlite"
)

const (
	sessionTTL         = 30 * 24 * time.Hour
	sessionRenewWindow = 29 * 24 * time.Hour
	loginRateLimit     = 5
	loginRateWindow    = 30 * time.Minute
	defaultRateWindow  = 15 * time.Minute
	maxLayoutRegions   = 12
	maxLayoutDepth     = 6
	minSplitSize       = 5.0
	maxSplitSize       = 100.0
	invalidURLMessage  = "请输入不含账号密码的 HTTP/HTTPS 网址"
	notFoundHTML       = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><title>页面不存在 · 收藏</title><style>:root{font-family:"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;color:#202630;background:#f7f8fa;--card:#fff;--muted:#606b7a;--line:#dce1e8;--accent:#285fde}@media(prefers-color-scheme:dark){:root{color:#e6ebf3;background:#14181f;--card:#1c222c;--muted:#a0adbf;--line:#364151;--accent:#88b1ff}}body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;box-sizing:border-box}main{max-width:380px;width:100%;padding:32px;border:1px solid var(--line);border-radius:16px;background:var(--card);text-align:center}h1{margin:0 0 10px;font-size:22px}p{margin:0 0 24px;color:var(--muted);font-size:14px;line-height:1.7}a{display:inline-block;padding:10px 18px;border-radius:8px;background:var(--accent);color:#fff;text-decoration:none;font-size:14px}@media(prefers-color-scheme:dark){a{color:#101e35}}</style></head><body><main><h1>页面不存在</h1><p>你访问的地址不存在，可能已被移动或输入有误。</p><a href="/">返回首页</a></main></body></html>`
)

var (
	usernamePattern        = regexp.MustCompile(`^[a-zA-Z0-9_.-]{3,32}$`)
	extensionOriginPattern = regexp.MustCompile(`^chrome-extension://[a-p]{32}$`)
)

type Bookmark struct {
	ID       string   `json:"id"`
	URL      string   `json:"url"`
	Title    string   `json:"title"`
	Icon     string   `json:"icon"`
	Tags     []string `json:"tags"`
	RegionID string   `json:"regionId,omitempty"`
}
type Grid struct {
	Columns int `json:"columns"`
	Rows    int `json:"rows"`
}
type LayoutNode struct {
	Type      string       `json:"type"`
	ID        string       `json:"id"`
	Title     string       `json:"title,omitempty"`
	Columns   int          `json:"columns,omitzero"`
	Rows      int          `json:"rows,omitzero"`
	Direction string       `json:"direction,omitempty"`
	Sizes     []float64    `json:"sizes,omitempty"`
	Children  []LayoutNode `json:"children,omitempty"`
}
type Settings struct {
	Desktop    Grid                `json:"desktop"`
	Mobile     Grid                `json:"mobile"`
	Layout     *LayoutNode         `json:"layout,omitzero"`
	Background *BackgroundSettings `json:"background,omitzero"`
}
type Library struct {
	Version   int64      `json:"version"`
	Bookmarks []Bookmark `json:"bookmarks"`
	Settings  Settings   `json:"settings"`
}
type User struct {
	ID       int64  `json:"id"`
	Username string `json:"username"`
	Admin    bool   `json:"admin"`
}
type SessionBootstrap struct {
	User
	Library            Library `json:"library"`
	Token              string  `json:"token,omitempty"`
	ExtensionAvailable bool    `json:"extensionAvailable,omitzero"`
}
type attempt struct {
	Count int
	Until time.Time
}

type App struct {
	db                *sql.DB
	dataDir           string
	secure            bool
	origin            string
	extDir            string
	trustedProxies    []netip.Prefix
	extensionOrigins  []string
	allowAnyExtension bool
	mu                sync.Mutex
	attempts          map[string]attempt
	metadataSlots     chan struct{}
	dummyHash         []byte
}

func defaultTrustedProxies() []netip.Prefix {
	return []netip.Prefix{
		netip.MustParsePrefix("127.0.0.1/8"),
		netip.MustParsePrefix("::1/128"),
		netip.MustParsePrefix("10.0.0.0/8"),
		netip.MustParsePrefix("172.16.0.0/12"),
		netip.MustParsePrefix("192.168.0.0/16"),
		netip.MustParsePrefix("fc00::/7"),
	}
}

func parseTrustedProxies(raw string) ([]netip.Prefix, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultTrustedProxies(), nil
	}
	if strings.EqualFold(trimmed, "none") || strings.EqualFold(trimmed, "off") {
		return nil, nil
	}
	var prefixes []netip.Prefix
	for part := range strings.SplitSeq(trimmed, ",") {
		item := strings.TrimSpace(part)
		if item == "" {
			continue
		}
		if strings.Contains(item, "/") {
			p, err := netip.ParsePrefix(item)
			if err != nil {
				return nil, fmt.Errorf("无效的 TRUSTED_PROXIES 网段 %q: %w", item, err)
			}
			prefixes = append(prefixes, p.Masked())
		} else {
			addr, err := netip.ParseAddr(item)
			if err != nil {
				return nil, fmt.Errorf("无效的 TRUSTED_PROXIES 地址 %q: %w", item, err)
			}
			addr = addr.Unmap()
			prefixes = append(prefixes, netip.PrefixFrom(addr, addr.BitLen()))
		}
	}
	return prefixes, nil
}

func parseExtensionOrigins(raw string) ([]string, bool, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return nil, true, nil
	}
	if strings.EqualFold(trimmed, "none") || strings.EqualFold(trimmed, "off") {
		return nil, false, nil
	}
	var origins []string
	var allowAny bool
	for part := range strings.SplitSeq(trimmed, ",") {
		item := strings.TrimRight(strings.TrimSpace(part), "/")
		if item == "" {
			continue
		}
		if item == "chrome-extension://*" || strings.EqualFold(item, "any-extension") {
			allowAny = true
			continue
		}
		if !extensionOriginPattern.MatchString(item) {
			return nil, false, fmt.Errorf("无效的 ALLOWED_EXTENSION_ORIGINS 项 %q（需为 chrome-extension://<32位扩展ID>、chrome-extension://* 或 none）", item)
		}
		if !slices.Contains(origins, item) {
			origins = append(origins, item)
		}
	}
	return origins, allowAny, nil
}

func (a *App) extensionDir() string {
	return cmp.Or(a.extDir, "extension")
}

func (a *App) extensionsEnabled() bool {
	return a.allowAnyExtension || len(a.extensionOrigins) > 0
}

func (a *App) frameAncestorsDirective() string {
	if !a.extensionsEnabled() {
		return "frame-ancestors 'none'"
	}
	if a.allowAnyExtension {
		return "frame-ancestors chrome-extension:"
	}
	return "frame-ancestors " + strings.Join(a.extensionOrigins, " ")
}

func (a *App) hasExtensionBundle() bool {
	info, err := os.Stat(filepath.Join(a.extensionDir(), "manifest.json"))
	return err == nil && !info.IsDir()
}

func (a *App) effectiveOrigin(r *http.Request) string {
	if a.origin != "" {
		return a.origin
	}
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	} else if remote, _ := parseRemoteAddr(r.RemoteAddr); remote.IsValid() && a.isTrustedProxy(remote) {
		if strings.EqualFold(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")), "https") {
			scheme = "https"
		}
	}
	return scheme + "://" + r.Host
}

func (a *App) downloadExtension(w http.ResponseWriter, r *http.Request, _ User) {
	if !a.hasExtensionBundle() {
		fail(w, 404, "服务端未包含扩展目录")
		return
	}
	dir := a.extensionDir()
	rootFS := os.DirFS(dir)
	var buf bytes.Buffer
	zw := zip.NewWriter(&buf)
	err := fs.WalkDir(rootFS, ".", func(p string, d fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		if d.IsDir() || p == "config.json" {
			return nil
		}
		info, err := d.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() {
			return nil
		}
		hdr, err := zip.FileInfoHeader(info)
		if err != nil {
			return err
		}
		hdr.Name = p
		hdr.Method = zip.Deflate
		dst, err := zw.CreateHeader(hdr)
		if err != nil {
			return err
		}
		src, err := rootFS.Open(p)
		if err != nil {
			return err
		}
		defer src.Close()
		_, err = io.Copy(dst, src)
		return err
	})
	if err != nil {
		log.Print(err)
		fail(w, 500, "打包扩展失败，请重试")
		return
	}
	cfg, err := json.MarshalIndent(struct {
		DefaultServerURL string `json:"defaultServerUrl"`
	}{DefaultServerURL: a.effectiveOrigin(r)}, "", "  ")
	if err != nil {
		fail(w, 500, "生成扩展配置失败")
		return
	}
	cfg = append(cfg, '\n')
	cfgWriter, err := zw.CreateHeader(&zip.FileHeader{
		Name:     "config.json",
		Method:   zip.Deflate,
		Modified: time.Now().UTC(),
	})
	if err != nil {
		fail(w, 500, "写入扩展配置失败")
		return
	}
	if _, err = cfgWriter.Write(cfg); err != nil {
		fail(w, 500, "写入扩展配置失败")
		return
	}
	if err = zw.Close(); err != nil {
		log.Print(err)
		fail(w, 500, "封装扩展压缩包失败")
		return
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="homepage-newtab-extension.zip"`)
	w.Header().Set("Content-Length", strconv.Itoa(buf.Len()))
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write(buf.Bytes())
}

func (a *App) isAllowedExtensionOrigin(origin string) bool {
	if !extensionOriginPattern.MatchString(origin) {
		return false
	}
	return a.allowAnyExtension || slices.Contains(a.extensionOrigins, origin)
}

func requestSessionToken(r *http.Request) (string, bool) {
	if raw, ok := strings.CutPrefix(r.Header.Get("Authorization"), "Bearer "); ok {
		if token := strings.TrimSpace(raw); token != "" {
			return token, true
		}
	}
	if c, err := r.Cookie("session"); err == nil && c.Value != "" {
		return c.Value, false
	}
	return "", false
}

func (a *App) isTrustedProxy(addr netip.Addr) bool {
	addr = addr.Unmap()
	for _, prefix := range a.trustedProxies {
		if prefix.Contains(addr) {
			return true
		}
	}
	return false
}

func parseRemoteAddr(remoteAddr string) (netip.Addr, string) {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	host = strings.TrimSpace(host)
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return netip.Addr{}, host
	}
	addr = addr.Unmap()
	return addr, addr.String()
}

func (a *App) clientIP(r *http.Request) string {
	remote, fallback := parseRemoteAddr(r.RemoteAddr)
	if !remote.IsValid() || !a.isTrustedProxy(remote) {
		return fallback
	}
	var forwarded []string
	for _, header := range r.Header.Values("X-Forwarded-For") {
		for part := range strings.SplitSeq(header, ",") {
			if item := strings.TrimSpace(part); item != "" {
				forwarded = append(forwarded, item)
			}
		}
	}
	for i := len(forwarded) - 1; i >= 0; i-- {
		addr, err := netip.ParseAddr(forwarded[i])
		if err != nil {
			return fallback
		}
		addr = addr.Unmap()
		if !a.isTrustedProxy(addr) {
			return addr.String()
		}
	}
	if len(forwarded) == 0 {
		if realIP := strings.TrimSpace(r.Header.Get("X-Real-IP")); realIP != "" {
			if addr, err := netip.ParseAddr(realIP); err == nil {
				return addr.Unmap().String()
			}
		}
	}
	return fallback
}

func initialLibrary() Library {
	return Library{Bookmarks: []Bookmark{}, Settings: Settings{Desktop: Grid{8, 4}, Mobile: Grid{4, 5}}}
}
func openDB(path string) (*sql.DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0700); err != nil {
		return nil, err
	}
	db, err := sql.Open("sqlite", path)
	if err != nil {
		return nil, err
	}
	db.SetMaxOpenConns(1)
	_, err = db.Exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
	CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY, username TEXT NOT NULL UNIQUE, password BLOB NOT NULL, admin INTEGER NOT NULL DEFAULT 0, library TEXT NOT NULL, version INTEGER NOT NULL DEFAULT 0);
	CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires INTEGER NOT NULL);
	CREATE TABLE IF NOT EXISTS backgrounds (
		id TEXT PRIMARY KEY,
		user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
		filename TEXT NOT NULL,
		storage_name TEXT NOT NULL,
		mime_type TEXT NOT NULL,
		size INTEGER NOT NULL,
		width INTEGER NOT NULL DEFAULT 0,
		height INTEGER NOT NULL DEFAULT 0,
		selected INTEGER NOT NULL DEFAULT 1,
		fit TEXT NOT NULL DEFAULT '',
		pos_x REAL NOT NULL DEFAULT 50,
		pos_y REAL NOT NULL DEFAULT 50,
		zoom REAL NOT NULL DEFAULT 1,
		created_at INTEGER NOT NULL
	);
	CREATE INDEX IF NOT EXISTS idx_backgrounds_user_created ON backgrounds(user_id, created_at DESC);`)
	if err != nil {
		db.Close()
		return nil, err
	}
	return db, nil
}

func credentialsOK(username, password string) bool {
	return usernamePattern.MatchString(username) && len(password) >= 10 && len(password) <= 72
}
func (a *App) createUser(username, password string, admin bool) error {
	if !credentialsOK(username, password) {
		return errors.New("用户名需为 3–32 位字母、数字、点、下划线或横线，密码需为 10–72 字节")
	}
	hash, err := bcrypt.GenerateFromPassword([]byte(password), bcrypt.DefaultCost)
	if err != nil {
		return err
	}
	data, err := json.Marshal(initialLibrary())
	if err != nil {
		return err
	}
	_, err = a.db.Exec("INSERT INTO users(username,password,admin,library) VALUES(?,?,?,?)", username, hash, admin, string(data))
	return err
}
func tokenHash(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}
func send(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}
func fail(w http.ResponseWriter, status int, message string) {
	send(w, status, map[string]string{"error": message})
}
func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 2<<20)
	d := json.NewDecoder(r.Body)
	d.DisallowUnknownFields()
	if err := d.Decode(v); err != nil {
		fail(w, 400, "请求内容无效或过大")
		return false
	}
	if err := d.Decode(new(any)); !errors.Is(err, io.EOF) {
		fail(w, 400, "请求只能包含一个 JSON 对象")
		return false
	}
	return true
}
func (a *App) setSessionCookie(w http.ResponseWriter, token string, expires time.Time) {
	maxAge := max(int(time.Until(expires).Seconds()), 1)
	http.SetCookie(w, &http.Cookie{Name: "session", Value: token, Path: "/", HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteStrictMode, MaxAge: maxAge, Expires: expires})
}
func (a *App) sessionUser(r *http.Request) (User, string, time.Time, bool, error) {
	var u User
	token, isBearer := requestSessionToken(r)
	if token == "" {
		return u, "", time.Time{}, false, http.ErrNoCookie
	}
	var expiresUnix int64
	err := a.db.QueryRowContext(r.Context(), `SELECT u.id,u.username,u.admin,s.expires FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token=? AND s.expires>?`, tokenHash(token), time.Now().Unix()).Scan(&u.ID, &u.Username, &u.Admin, &expiresUnix)
	return u, token, time.Unix(expiresUnix, 0), isBearer, err
}
func (a *App) auth(next func(http.ResponseWriter, *http.Request, User)) http.HandlerFunc {
	return a.authSession(true, next)
}
func (a *App) authSession(renew bool, next func(http.ResponseWriter, *http.Request, User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, token, expires, isBearer, err := a.sessionUser(r)
		if errors.Is(err, sql.ErrNoRows) || errors.Is(err, http.ErrNoCookie) {
			fail(w, 401, "请先登录")
			return
		}
		if err != nil {
			log.Print(err)
			fail(w, 500, "暂时无法读取账号")
			return
		}
		if renew && time.Until(expires) < sessionRenewWindow {
			nextExpires := time.Now().Add(sessionTTL)
			if _, err := a.db.ExecContext(r.Context(), "UPDATE sessions SET expires=? WHERE token=?", nextExpires.Unix(), tokenHash(token)); err != nil {
				log.Print(err)
			} else if !isBearer {
				a.setSessionCookie(w, token, nextExpires)
			}
		}
		next(w, r, u)
	}
}
func (a *App) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		if err := a.db.PingContext(r.Context()); err != nil {
			fail(w, 503, "数据库不可用")
			return
		}
		send(w, 200, map[string]bool{"ok": true})
	})
	mux.HandleFunc("POST /api/login", a.login)
	mux.HandleFunc("POST /api/logout", a.authSession(false, func(w http.ResponseWriter, r *http.Request, u User) {
		token, isBearer := requestSessionToken(r)
		if _, err := a.db.ExecContext(r.Context(), "DELETE FROM sessions WHERE token=?", tokenHash(token)); err != nil {
			fail(w, 500, "退出失败，请重试")
			return
		}
		if !isBearer {
			http.SetCookie(w, &http.Cookie{Name: "session", Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: a.secure, SameSite: http.SameSiteStrictMode})
		}
		send(w, 200, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("GET /api/me", a.auth(func(w http.ResponseWriter, r *http.Request, u User) { send(w, 200, u) }))
	mux.HandleFunc("GET /api/bootstrap", a.auth(func(w http.ResponseWriter, r *http.Request, u User) {
		lib, ok := a.readLibrary(w, r, u.ID)
		if !ok {
			return
		}
		send(w, 200, SessionBootstrap{User: u, Library: lib, ExtensionAvailable: a.hasExtensionBundle()})
	}))
	mux.HandleFunc("GET /api/extension.zip", a.auth(a.downloadExtension))
	mux.HandleFunc("GET /api/library", a.auth(a.getLibrary))
	mux.HandleFunc("PUT /api/library", a.auth(a.putLibrary))
	mux.HandleFunc("GET /api/backgrounds", a.auth(a.listBackgrounds))
	mux.HandleFunc("POST /api/backgrounds", a.auth(a.uploadBackgrounds))
	mux.HandleFunc("GET /api/backgrounds/random", a.auth(a.randomBackground))
	mux.HandleFunc("PUT /api/backgrounds/preferences", a.auth(a.updateBackgroundPreferences))
	mux.HandleFunc("DELETE /api/backgrounds/{id}", a.auth(a.deleteBackground))
	mux.HandleFunc("GET /api/backgrounds/{id}/file", a.auth(a.serveBackgroundFile))
	mux.HandleFunc("POST /api/metadata", a.auth(a.metadata))
	mux.HandleFunc("POST /api/users", a.auth(func(w http.ResponseWriter, r *http.Request, u User) {
		if !u.Admin {
			fail(w, 403, "仅管理员可以创建账号")
			return
		}
		var in struct {
			Username string `json:"username"`
			Password string `json:"password"`
		}
		if !decode(w, r, &in) {
			return
		}
		if !credentialsOK(in.Username, in.Password) {
			fail(w, 400, "用户名需为 3–32 位英文、数字、点、横线或下划线，密码需为 10–72 字节")
			return
		}
		if err := a.createUser(in.Username, in.Password, false); err != nil {
			if strings.Contains(err.Error(), "UNIQUE") {
				fail(w, 409, "用户名已存在")
			} else {
				log.Print(err)
				fail(w, 500, "创建失败，请重试")
			}
			return
		}
		send(w, 201, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("POST /api/password", a.authSession(false, func(w http.ResponseWriter, r *http.Request, u User) {
		var in struct {
			Current  string `json:"current"`
			Password string `json:"password"`
		}
		if !decode(w, r, &in) {
			return
		}
		if !a.allow("password:"+fmt.Sprint(u.ID), 10, defaultRateWindow) {
			fail(w, 429, "尝试过多，请 15 分钟后重试")
			return
		}
		var old []byte
		if err := a.db.QueryRowContext(r.Context(), "SELECT password FROM users WHERE id=?", u.ID).Scan(&old); err != nil {
			fail(w, 500, "暂时无法读取账号")
			return
		}
		if bcrypt.CompareHashAndPassword(old, []byte(in.Current)) != nil {
			fail(w, 400, "当前密码不正确")
			return
		}
		if !credentialsOK(u.Username, in.Password) {
			fail(w, 400, "新密码需为 10–72 字节")
			return
		}
		hash, err := bcrypt.GenerateFromPassword([]byte(in.Password), bcrypt.DefaultCost)
		if err != nil {
			fail(w, 500, "更新密码失败")
			return
		}
		tx, err := a.db.BeginTx(r.Context(), nil)
		if err != nil {
			fail(w, 500, "更新失败")
			return
		}
		defer tx.Rollback()
		if _, err = tx.Exec("UPDATE users SET password=? WHERE id=?", hash, u.ID); err == nil {
			_, err = tx.Exec("DELETE FROM sessions WHERE user_id=?", u.ID)
		}
		if err != nil {
			fail(w, 500, "更新失败，原密码保持不变")
			return
		}
		if err = tx.Commit(); err != nil {
			fail(w, 500, "更新失败，请重新登录确认")
			return
		}
		send(w, 200, map[string]bool{"ok": true})
	}))
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) { fail(w, 404, "接口不存在") })
	mux.Handle("/", serveStatic("dist"))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "no-referrer")
		if !a.extensionsEnabled() {
			w.Header().Set("X-Frame-Options", "DENY")
		}
		w.Header().Set(
			"Content-Security-Policy",
			"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http: data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; "+a.frameAncestorsDirective()+"; form-action 'self'",
		)
		isAPI := strings.HasPrefix(r.URL.Path, "/api/")
		origin := r.Header.Get("Origin")
		extOriginAllowed := isAPI && a.isAllowedExtensionOrigin(origin)
		if isAPI {
			w.Header().Set("Cache-Control", "no-store")
			if extOriginAllowed {
				w.Header().Set("Vary", "Origin")
				w.Header().Set("Access-Control-Allow-Origin", origin)
				w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
				w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
				w.Header().Set("Access-Control-Max-Age", "600")
				if r.Method == http.MethodOptions {
					w.WriteHeader(http.StatusNoContent)
					return
				}
			}
		}
		if r.Method != "GET" && r.Method != "HEAD" {
			scheme := "http"
			if r.TLS != nil {
				scheme = "https"
			}
			expected := scheme + "://" + r.Host
			if a.origin != "" {
				expected = a.origin
			}
			originOK := origin == expected || extOriginAllowed
			ct := r.Header.Get("Content-Type")
			contentTypeOK := strings.HasPrefix(ct, "application/json") ||
				(r.Method == http.MethodPost && r.URL.Path == "/api/backgrounds" && strings.HasPrefix(ct, "multipart/form-data;"))
			if !originOK || !contentTypeOK {
				fail(w, 403, "请求来源不匹配，请从配置的站点地址访问")
				return
			}
		}
		mux.ServeHTTP(w, r)
	})
}
func serveStatic(dir string) http.Handler {
	fs := http.Dir(dir)
	fileServer := http.FileServer(fs)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := path.Clean("/" + r.URL.Path)
		f, err := fs.Open(clean)
		if err != nil {
			writeNotFound(w, r)
			return
		}
		info, statErr := f.Stat()
		_ = f.Close()
		if statErr != nil {
			writeNotFound(w, r)
			return
		}
		if info.IsDir() {
			indexFile, indexErr := fs.Open(path.Join(clean, "index.html"))
			if indexErr != nil {
				writeNotFound(w, r)
				return
			}
			_ = indexFile.Close()
		}
		if strings.HasPrefix(clean, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
		} else if clean == "/" || clean == "/index.html" {
			w.Header().Set("Cache-Control", "no-cache")
		}
		fileServer.ServeHTTP(w, r)
	})
}

func writeNotFound(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusNotFound)
	if r.Method != http.MethodHead {
		_, _ = io.WriteString(w, notFoundHTML)
	}
}

func (a *App) allow(key string, limit int, window time.Duration) bool {
	a.mu.Lock()
	defer a.mu.Unlock()
	now := time.Now()
	for k, v := range a.attempts {
		if now.After(v.Until) {
			delete(a.attempts, k)
		}
	}
	v := a.attempts[key]
	if v.Count == 0 {
		v.Until = now.Add(window)
	}
	if v.Count >= limit {
		return false
	}
	if len(a.attempts) >= 10000 && v.Count == 0 {
		return false
	}
	v.Count++
	a.attempts[key] = v
	return true
}

func (a *App) clearAttempt(key string) {
	a.mu.Lock()
	defer a.mu.Unlock()
	delete(a.attempts, key)
}

func (a *App) login(w http.ResponseWriter, r *http.Request) {
	ip := a.clientIP(r)
	if !a.allow("login:"+ip, loginRateLimit, loginRateWindow) {
		log.Printf("login rate limited: ip=%s", ip)
		fail(w, 429, "登录尝试过多，请 30 分钟后重试")
		return
	}
	var in struct {
		Username  string `json:"username"`
		Password  string `json:"password"`
		TokenAuth bool   `json:"tokenAuth"`
	}
	if !decode(w, r, &in) {
		return
	}
	in.Username = strings.TrimSpace(in.Username)
	if in.Username == "" || in.Password == "" {
		fail(w, 400, "请输入用户名和密码")
		return
	}
	var u User
	var hash []byte
	err := a.db.QueryRowContext(r.Context(), "SELECT id,username,admin,password FROM users WHERE username=?", in.Username).Scan(&u.ID, &u.Username, &u.Admin, &hash)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		log.Print(err)
		fail(w, 500, "暂时无法登录")
		return
	}
	if err != nil {
		hash = a.dummyHash
	}
	if bcrypt.CompareHashAndPassword(hash, []byte(in.Password)) != nil || err != nil {
		log.Printf("login failed: ip=%s username=%q", ip, in.Username)
		fail(w, 401, "用户名或密码不正确")
		return
	}
	token := rand.Text() + rand.Text()
	expires := time.Now().Add(sessionTTL)
	if _, err := a.db.ExecContext(r.Context(), "DELETE FROM sessions WHERE expires<=?", time.Now().Unix()); err != nil {
		log.Print(err)
	}
	if _, err := a.db.ExecContext(r.Context(), "INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)", tokenHash(token), u.ID, expires.Unix()); err != nil {
		fail(w, 500, "登录失败，请重试")
		return
	}
	lib, ok := a.readLibrary(w, r, u.ID)
	if !ok {
		return
	}
	a.clearAttempt("login:" + ip)
	wantToken := a.isAllowedExtensionOrigin(r.Header.Get("Origin")) || (in.TokenAuth && a.extensionsEnabled())
	resp := SessionBootstrap{User: u, Library: lib, ExtensionAvailable: a.hasExtensionBundle()}
	if wantToken {
		resp.Token = token
	} else {
		a.setSessionCookie(w, token, expires)
	}
	log.Printf("login succeeded: ip=%s username=%q", ip, u.Username)
	send(w, 200, resp)
}
func validURL(raw string) bool {
	if len(raw) > 4096 || strings.TrimSpace(raw) != raw {
		return false
	}
	u, err := url.Parse(raw)
	return err == nil && (u.Scheme == "http" || u.Scheme == "https") && u.Hostname() != "" && u.User == nil
}
func validateLayoutNode(node LayoutNode, depth int, nodeIDs, regionIDs map[string]bool) error {
	if depth > maxLayoutDepth {
		return errors.New("布局嵌套层级过深")
	}
	if strings.TrimSpace(node.ID) != node.ID || node.ID == "" || len(node.ID) > 80 || nodeIDs[node.ID] {
		return errors.New("布局区域标识重复或无效")
	}
	nodeIDs[node.ID] = true
	switch node.Type {
	case "pane":
		if len(node.Title) > 120 {
			return errors.New("区域名称不能超过 120 字节")
		}
		if node.Columns != 0 && (node.Columns < 2 || node.Columns > 12) {
			return errors.New("区域列数支持自动或 2–12 列")
		}
		if node.Rows != 0 && (node.Rows < 1 || node.Rows > 12) {
			return errors.New("区域行数支持自动或 1–12 行")
		}
		if node.Direction != "" || len(node.Sizes) != 0 || len(node.Children) != 0 {
			return errors.New("区域节点配置无效")
		}
		if len(regionIDs) >= maxLayoutRegions {
			return errors.New("最多支持 12 个区域")
		}
		regionIDs[node.ID] = true
		return nil
	case "split":
		if node.Direction != "horizontal" && node.Direction != "vertical" {
			return errors.New("布局分割方向无效")
		}
		if node.Title != "" || node.Columns != 0 || node.Rows != 0 {
			return errors.New("分割节点不能包含区域属性")
		}
		if len(node.Children) < 2 || len(node.Children) > maxLayoutRegions || len(node.Sizes) != len(node.Children) {
			return errors.New("分割区域数量或比例无效")
		}
		var sum float64
		for _, size := range node.Sizes {
			if math.IsNaN(size) || math.IsInf(size, 0) || size < minSplitSize || size > maxSplitSize {
				return errors.New("单个区域比例需在 5%–100% 之间")
			}
			sum += size
		}
		if math.Abs(sum-100) > 1.0 {
			return errors.New("分割比例总和必须为 100%")
		}
		for _, child := range node.Children {
			if err := validateLayoutNode(child, depth+1, nodeIDs, regionIDs); err != nil {
				return err
			}
		}
		return nil
	default:
		return errors.New("布局节点类型无效")
	}
}
func validateLibrary(lib Library) error {
	if lib.Version < 0 || len(lib.Bookmarks) > 5000 {
		return errors.New("最多支持 5000 条书签")
	}
	if lib.Settings.Desktop.Columns < 2 || lib.Settings.Desktop.Columns > 12 || lib.Settings.Desktop.Rows < 1 || lib.Settings.Desktop.Rows > 8 {
		return errors.New("电脑布局支持 2–12 列、1–8 行")
	}
	if lib.Settings.Mobile.Columns < 2 || lib.Settings.Mobile.Columns > 6 || lib.Settings.Mobile.Rows < 1 || lib.Settings.Mobile.Rows > 8 {
		return errors.New("手机布局支持 2–6 列、1–8 行")
	}
	if err := validateBackgroundSettings(lib.Settings.Background); err != nil {
		return err
	}
	var regionIDs map[string]bool
	if lib.Settings.Layout != nil {
		nodeIDs := map[string]bool{}
		regionIDs = map[string]bool{}
		if err := validateLayoutNode(*lib.Settings.Layout, 1, nodeIDs, regionIDs); err != nil {
			return err
		}
		if len(regionIDs) == 0 {
			return errors.New("至少保留一个区域")
		}
	}
	ids := map[string]bool{}
	urls := map[string]bool{}
	for _, b := range lib.Bookmarks {
		if len(b.ID) < 8 || len(b.ID) > 80 || ids[b.ID] {
			return errors.New("书签标识重复或无效")
		}
		ids[b.ID] = true
		if b.RegionID != "" {
			if strings.TrimSpace(b.RegionID) != b.RegionID || len(b.RegionID) > 80 || (regionIDs != nil && !regionIDs[b.RegionID]) {
				return errors.New("书签所属区域无效")
			}
		}
		if !validURL(b.URL) || (b.Icon != "" && !validURL(b.Icon)) {
			return errors.New(invalidURLMessage)
		}
		if urls[b.URL] {
			return errors.New("这个完整网址已经收藏")
		}
		urls[b.URL] = true
		if strings.TrimSpace(b.Title) == "" || len(b.Title) > 600 || len(b.Tags) > 30 {
			return errors.New("标题不可为空或超过 600 字节，每条书签最多 30 个标签")
		}
		seen := map[string]bool{}
		for _, tag := range b.Tags {
			if strings.TrimSpace(tag) != tag || tag == "" || len(tag) > 80 || seen[tag] {
				return errors.New("标签不可为空、重复或超过 80 字节")
			}
			seen[tag] = true
		}
	}
	return nil
}
func (a *App) readLibrary(w http.ResponseWriter, r *http.Request, userID int64) (Library, bool) {
	var data string
	var version int64
	if err := a.db.QueryRowContext(r.Context(), "SELECT library,version FROM users WHERE id=?", userID).Scan(&data, &version); err != nil {
		fail(w, 500, "读取收藏失败")
		return Library{}, false
	}
	var lib Library
	if err := json.Unmarshal([]byte(data), &lib); err != nil {
		log.Print(err)
		fail(w, 500, "收藏数据损坏，请联系管理员恢复备份")
		return Library{}, false
	}
	lib.Version = version
	return lib, true
}
func (a *App) getLibrary(w http.ResponseWriter, r *http.Request, u User) {
	lib, ok := a.readLibrary(w, r, u.ID)
	if !ok {
		return
	}
	send(w, 200, lib)
}
func (a *App) putLibrary(w http.ResponseWriter, r *http.Request, u User) {
	var lib Library
	if !decode(w, r, &lib) {
		return
	}
	if err := validateLibrary(lib); err != nil {
		fail(w, 400, err.Error())
		return
	}
	// ponytail: one bounded JSON document per user; use row-level bookmark storage if collections exceed 5000 entries.
	data, err := json.Marshal(lib)
	if err != nil {
		fail(w, 500, "保存失败")
		return
	}
	res, err := a.db.ExecContext(r.Context(), "UPDATE users SET library=?,version=version+1 WHERE id=? AND version=?", string(data), u.ID, lib.Version)
	if err != nil {
		log.Print(err)
		fail(w, 500, "保存失败，未覆盖原数据")
		return
	}
	n, err := res.RowsAffected()
	if err != nil {
		fail(w, 500, "无法确认保存结果，请刷新")
		return
	}
	if n == 0 {
		fail(w, 409, "收藏已在其他设备更新，请刷新后重试；当前修改尚未保存")
		return
	}
	lib.Version++
	send(w, 200, lib)
}
func main() {
	path := cmp.Or(os.Getenv("DB_PATH"), "data/homepage.db")
	db, err := openDB(path)
	if err != nil {
		log.Fatal(err)
	}
	defer db.Close()
	trustedProxies, err := parseTrustedProxies(os.Getenv("TRUSTED_PROXIES"))
	if err != nil {
		log.Fatal(err)
	}
	extOrigins, allowAnyExt, err := parseExtensionOrigins(os.Getenv("ALLOWED_EXTENSION_ORIGINS"))
	if err != nil {
		log.Fatal(err)
	}
	dummy, err := bcrypt.GenerateFromPassword([]byte(rand.Text()), bcrypt.DefaultCost)
	if err != nil {
		log.Fatal(err)
	}
	a := &App{db: db, dataDir: filepath.Dir(path), secure: os.Getenv("COOKIE_SECURE") == "true", origin: strings.TrimRight(os.Getenv("APP_ORIGIN"), "/"), trustedProxies: trustedProxies, extensionOrigins: extOrigins, allowAnyExtension: allowAnyExt, attempts: map[string]attempt{}, metadataSlots: make(chan struct{}, 4), dummyHash: dummy}
	var count int
	if err = db.QueryRow("SELECT COUNT(*) FROM users").Scan(&count); err != nil {
		log.Fatal(err)
	}
	if count == 0 {
		if err = a.createUser(os.Getenv("ADMIN_USERNAME"), os.Getenv("ADMIN_PASSWORD"), true); err != nil {
			log.Fatalf("首次运行必须设置 ADMIN_USERNAME 和 ADMIN_PASSWORD: %v", err)
		}
		log.Print("Initial administrator created")
	}
	addr := cmp.Or(os.Getenv("LISTEN_ADDR"), "127.0.0.1:8080")
	srv := &http.Server{Addr: addr, Handler: a.routes(), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 60 * time.Second, WriteTimeout: 60 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 << 10}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	go func() {
		<-ctx.Done()
		log.Print("Shutting down...")
		shutdown, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		defer cancel()
		_ = srv.Shutdown(shutdown)
	}()
	log.Printf("Homepage listening on %s", addr)
	if err = srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}
