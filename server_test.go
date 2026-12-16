package main

import (
	"archive/zip"
	"bytes"
	"encoding/binary"
	"encoding/json"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"
)

func TestIsolationConflictValidationAndSecurity(t *testing.T) {
	db, err := openDB(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	dummy, _ := bcrypt.GenerateFromPassword([]byte("dummy-password"), bcrypt.MinCost)
	a := &App{db: db, origin: "http://localhost", attempts: map[string]attempt{}, dummyHash: dummy, metadataSlots: make(chan struct{}, 4)}
	if err = a.createUser("admin", "test-password-123", true); err != nil {
		t.Fatal(err)
	}
	if err = a.createUser("other", "test-password-456", false); err != nil {
		t.Fatal(err)
	}
	handler := a.routes()
	request := func(method, path string, body any, cookie *http.Cookie, origin string) *httptest.ResponseRecorder {
		data, _ := json.Marshal(body)
		req := httptest.NewRequest(method, "http://localhost"+path, bytes.NewReader(data))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", origin)
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	login := func(name, password string) *http.Cookie {
		t.Helper()
		rec := request("POST", "/api/login", map[string]string{"username": name, "password": password}, nil, "http://localhost")
		if rec.Code != 200 {
			t.Fatalf("login: %d %s", rec.Code, rec.Body.String())
		}
		return rec.Result().Cookies()[0]
	}
	admin := login("admin", "test-password-123")
	other := login("other", "test-password-456")
	if !admin.HttpOnly || admin.SameSite != http.SameSiteStrictMode {
		t.Fatal("unsafe session cookie")
	}
	if rec := request("GET", "/api/library", nil, nil, ""); rec.Code != 401 {
		t.Fatal("anonymous read accepted")
	}
	lib := initialLibrary()
	lib.Bookmarks = append(lib.Bookmarks, Bookmark{ID: "bookmark-one", URL: "https://example.com/a?x=1#one", Title: "Example", Tags: []string{"工具"}})
	if rec := request("PUT", "/api/library", lib, admin, "https://evil.example"); rec.Code != 403 {
		t.Fatal("CSRF accepted")
	}
	if rec := request("PUT", "/api/library", lib, admin, "http://localhost"); rec.Code != 200 {
		t.Fatalf("save: %s", rec.Body.String())
	}
	if rec := request("PUT", "/api/library", lib, admin, "http://localhost"); rec.Code != 409 {
		t.Fatal("stale update overwrote data")
	}
	var isolated Library
	rec := request("GET", "/api/library", nil, other, "")
	if err = json.Unmarshal(rec.Body.Bytes(), &isolated); err != nil {
		t.Fatal(err)
	}
	if len(isolated.Bookmarks) != 0 {
		t.Fatal("cross-user leak")
	}
	if rec := request("POST", "/api/users", map[string]string{"username": "third", "password": "test-password-789"}, other, "http://localhost"); rec.Code != 403 {
		t.Fatal("non-admin created user")
	}
	if rec := request("POST", "/api/users", map[string]string{"username": "third", "password": "test-password-789"}, admin, "http://localhost"); rec.Code != 201 {
		t.Fatalf("admin create: %s", rec.Body.String())
	}
	lib.Version = 1
	lib.Bookmarks = append(lib.Bookmarks, Bookmark{ID: "bookmark-two", URL: lib.Bookmarks[0].URL, Title: "duplicate", Tags: []string{}})
	if rec := request("PUT", "/api/library", lib, admin, "http://localhost"); rec.Code != 400 {
		t.Fatal("duplicate accepted")
	}
	lib.Bookmarks[1].URL = "javascript:alert(1)"
	if err = validateLibrary(lib); err == nil {
		t.Fatal("unsafe URL accepted")
	}
	lib.Bookmarks[1].URL = "https://example.com/a?x=2#one"
	if err = validateLibrary(lib); err != nil {
		t.Fatal("query distinction lost", err)
	}
	lib.Settings.Mobile.Columns = 0
	if err = validateLibrary(lib); err == nil {
		t.Fatal("invalid grid accepted")
	}
	for _, ip := range []string{"127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "::ffff:127.0.0.1", "fc00::1", "100.64.0.1", "192.0.2.4", "64:ff9b::a00:1"} {
		if publicIP(netip.MustParseAddr(ip)) {
			t.Fatal("SSRF address allowed:", ip)
		}
	}
	if !publicIP(netip.MustParseAddr("8.8.8.8")) {
		t.Fatal("public IP blocked")
	}
	base, _ := url.Parse("https://example.com/docs/a")
	title, icon := parseMetadata(strings.NewReader(`<html><head><title> A &amp; B </title><link rel="shortcut icon" href="../icon.png"></head></html>`), base)
	if title != "A & B" || icon != "https://example.com/icon.png" {
		t.Fatal(title, icon)
	}
	if rec := request("POST", "/api/login", map[string]string{"username": "   ", "password": ""}, nil, "http://localhost"); rec.Code != 400 {
		t.Fatalf("empty login should return 400, got %d", rec.Code)
	}
	var boot SessionBootstrap
	if rec := request("GET", "/api/bootstrap", nil, admin, ""); rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &boot) != nil || boot.Username != "admin" || len(boot.Library.Bookmarks) != 1 {
		t.Fatalf("bootstrap mismatch: %d %s", rec.Code, rec.Body.String())
	}
	if rec := request("GET", "/does-not-exist", nil, nil, ""); rec.Code != 404 || !strings.Contains(rec.Header().Get("Content-Type"), "text/html") || !strings.Contains(rec.Body.String(), "页面不存在") {
		t.Fatalf("custom 404 mismatch: %d %s %s", rec.Code, rec.Header().Get("Content-Type"), rec.Body.String())
	}
	if rec := request("POST", "/api/logout", map[string]any{}, admin, "http://localhost"); rec.Code != 200 {
		t.Fatal("logout failed")
	}
	if rec := request("GET", "/api/me", nil, admin, ""); rec.Code != 401 {
		t.Fatal("revoked session accepted")
	}
}

func TestTrustedProxyClientIPAndLoginRateLimit(t *testing.T) {
	if prefixes, err := parseTrustedProxies(""); err != nil || len(prefixes) == 0 {
		t.Fatalf("default trusted proxies failed: %v %v", prefixes, err)
	}
	if prefixes, err := parseTrustedProxies("none"); err != nil || len(prefixes) != 0 {
		t.Fatalf("none trusted proxies failed: %v %v", prefixes, err)
	}
	if prefixes, err := parseTrustedProxies("127.0.0.1, 172.16.0.0/12"); err != nil || len(prefixes) != 2 {
		t.Fatalf("custom trusted proxies failed: %v %v", prefixes, err)
	}
	if _, err := parseTrustedProxies("not-an-ip"); err == nil {
		t.Fatal("invalid TRUSTED_PROXIES accepted")
	}

	db, err := openDB(filepath.Join(t.TempDir(), "proxy.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	dummy, _ := bcrypt.GenerateFromPassword([]byte("dummy-password"), bcrypt.MinCost)
	a := &App{db: db, origin: "https://bookmarks.example.com", trustedProxies: defaultTrustedProxies(), attempts: map[string]attempt{}, dummyHash: dummy, metadataSlots: make(chan struct{}, 4)}
	if err = a.createUser("owner", "owner-password-123", true); err != nil {
		t.Fatal(err)
	}

	reqDirect := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", nil)
	reqDirect.RemoteAddr = "203.0.113.9:54321"
	reqDirect.Header.Set("X-Forwarded-For", "1.1.1.1")
	if got := a.clientIP(reqDirect); got != "203.0.113.9" {
		t.Fatalf("direct client spoofed XFF: got %s", got)
	}

	reqProxy := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", nil)
	reqProxy.RemoteAddr = "172.18.0.1:54321"
	reqProxy.Header.Set("X-Forwarded-For", "1.1.1.1, 203.0.113.9")
	if got := a.clientIP(reqProxy); got != "203.0.113.9" {
		t.Fatalf("proxied rightmost client IP mismatch: got %s", got)
	}

	reqRealIP := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", nil)
	reqRealIP.RemoteAddr = "[::ffff:127.0.0.1]:54321"
	reqRealIP.Header.Set("X-Real-IP", "198.51.100.7")
	if got := a.clientIP(reqRealIP); got != "198.51.100.7" {
		t.Fatalf("X-Real-IP fallback mismatch: got %s", got)
	}

	handler := a.routes()
	postLogin := func(remoteAddr, xff, user, pass string) *httptest.ResponseRecorder {
		body, _ := json.Marshal(map[string]string{"username": user, "password": pass})
		req := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", bytes.NewReader(body))
		req.RemoteAddr = remoteAddr
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Origin", "https://bookmarks.example.com")
		if xff != "" {
			req.Header.Set("X-Forwarded-For", xff)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}

	for range loginRateLimit {
		if rec := postLogin("172.18.0.1:40000", "9.9.9.9, 203.0.113.9", "owner", "wrong-password-123"); rec.Code != 401 {
			t.Fatalf("expected 401 before limit, got %d", rec.Code)
		}
	}
	if rec := postLogin("172.18.0.1:40001", "8.8.8.8, 203.0.113.9", "owner", "wrong-password-123"); rec.Code != 429 || !strings.Contains(rec.Body.String(), "30 分钟") {
		t.Fatalf("expected attacker IP to be rate limited with 429, got %d %s", rec.Code, rec.Body.String())
	}
	if rec := postLogin("172.18.0.1:40002", "198.51.100.7", "owner", "owner-password-123"); rec.Code != 200 {
		t.Fatalf("owner IP behind same proxy should not be blocked, got %d %s", rec.Code, rec.Body.String())
	}
	// Successful login clears prior failed count for that IP.
	for range 3 {
		if rec := postLogin("172.18.0.1:40003", "198.51.100.8", "owner", "wrong-password-123"); rec.Code != 401 {
			t.Fatalf("expected 401, got %d", rec.Code)
		}
	}
	if rec := postLogin("172.18.0.1:40004", "198.51.100.8", "owner", "owner-password-123"); rec.Code != 200 {
		t.Fatalf("valid login before limit should succeed, got %d", rec.Code)
	}
	if rec := postLogin("172.18.0.1:40005", "198.51.100.8", "owner", "owner-password-123"); rec.Code != 200 {
		t.Fatalf("subsequent valid login should not be blocked after reset, got %d", rec.Code)
	}
}

func TestSlidingSessionRenewal(t *testing.T) {
	db, err := openDB(filepath.Join(t.TempDir(), "session.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	dummy, _ := bcrypt.GenerateFromPassword([]byte("dummy-password"), bcrypt.MinCost)
	a := &App{db: db, origin: "http://localhost", trustedProxies: defaultTrustedProxies(), attempts: map[string]attempt{}, dummyHash: dummy, metadataSlots: make(chan struct{}, 4)}
	if err = a.createUser("owner", "owner-password-123", true); err != nil {
		t.Fatal(err)
	}
	handler := a.routes()

	body, _ := json.Marshal(map[string]string{"username": "owner", "password": "owner-password-123"})
	loginReq := httptest.NewRequest("POST", "http://localhost/api/login", bytes.NewReader(body))
	loginReq.Header.Set("Content-Type", "application/json")
	loginReq.Header.Set("Origin", "http://localhost")
	loginRec := httptest.NewRecorder()
	handler.ServeHTTP(loginRec, loginReq)
	if loginRec.Code != 200 {
		t.Fatalf("login failed: %d", loginRec.Code)
	}
	sessionCookie := loginRec.Result().Cookies()[0]
	if sessionCookie.MaxAge < int((29 * 24 * time.Hour).Seconds()) {
		t.Fatalf("expected ~30d cookie MaxAge, got %d", sessionCookie.MaxAge)
	}

	meFresh := httptest.NewRequest("GET", "http://localhost/api/me", nil)
	meFresh.AddCookie(sessionCookie)
	meFreshRec := httptest.NewRecorder()
	handler.ServeHTTP(meFreshRec, meFresh)
	if meFreshRec.Code != 200 {
		t.Fatalf("fresh /api/me failed: %d", meFreshRec.Code)
	}
	if len(meFreshRec.Result().Cookies()) != 0 {
		t.Fatal("fresh session should not emit redundant Set-Cookie")
	}

	staleExp := time.Now().Add(28 * 24 * time.Hour).Unix()
	if _, err := db.Exec("UPDATE sessions SET expires=? WHERE token=?", staleExp, tokenHash(sessionCookie.Value)); err != nil {
		t.Fatal(err)
	}

	meRenew := httptest.NewRequest("GET", "http://localhost/api/me", nil)
	meRenew.AddCookie(sessionCookie)
	meRenewRec := httptest.NewRecorder()
	handler.ServeHTTP(meRenewRec, meRenew)
	if meRenewRec.Code != 200 {
		t.Fatalf("renew /api/me failed: %d", meRenewRec.Code)
	}
	renewedCookies := meRenewRec.Result().Cookies()
	if len(renewedCookies) != 1 || renewedCookies[0].MaxAge < int((29*24*time.Hour).Seconds()) {
		t.Fatalf("expected renewed ~30d Set-Cookie, got %+v", renewedCookies)
	}
	var dbExp int64
	if err := db.QueryRow("SELECT expires FROM sessions WHERE token=?", tokenHash(sessionCookie.Value)).Scan(&dbExp); err != nil {
		t.Fatal(err)
	}
	if dbExp <= staleExp {
		t.Fatalf("expected DB session expiry to slide forward: old=%d new=%d", staleExp, dbExp)
	}

	if _, err := db.Exec("UPDATE sessions SET expires=? WHERE token=?", staleExp, tokenHash(sessionCookie.Value)); err != nil {
		t.Fatal(err)
	}
	logoutReq := httptest.NewRequest("POST", "http://localhost/api/logout", bytes.NewReader([]byte(`{}`)))
	logoutReq.Header.Set("Content-Type", "application/json")
	logoutReq.Header.Set("Origin", "http://localhost")
	logoutReq.AddCookie(sessionCookie)
	logoutRec := httptest.NewRecorder()
	handler.ServeHTTP(logoutRec, logoutReq)
	if logoutRec.Code != 200 {
		t.Fatalf("logout failed: %d", logoutRec.Code)
	}
	logoutCookies := logoutRec.Result().Cookies()
	if len(logoutCookies) != 1 || logoutCookies[0].MaxAge >= 0 {
		t.Fatalf("logout should only emit a single deletion cookie, got %+v", logoutCookies)
	}
}

func TestLayoutValidationAndLegacyCompatibility(t *testing.T) {
	lib := initialLibrary()
	lib.Settings.Layout = &LayoutNode{
		Type:      "split",
		ID:        "split-root",
		Direction: "horizontal",
		Sizes:     []float64{35, 65},
		Children: []LayoutNode{
			{Type: "pane", ID: "left", Title: "常用", Columns: 3, Rows: 5},
			{Type: "pane", ID: "right", Title: "开发"},
		},
	}
	lib.Bookmarks = []Bookmark{
		{ID: "bookmark-left-1", URL: "https://example.com/1", Title: "One", Tags: []string{}, RegionID: "left"},
		{ID: "bookmark-right-1", URL: "https://example.com/2", Title: "Two", Tags: []string{}, RegionID: "right"},
	}
	if err := validateLibrary(lib); err != nil {
		t.Fatalf("valid split layout rejected: %v", err)
	}
	// Unknown bookmark region rejected when layout is present.
	badRegion := lib
	badRegion.Bookmarks = []Bookmark{{ID: "bookmark-bad-1", URL: "https://example.com/3", Title: "Bad", Tags: []string{}, RegionID: "missing"}}
	if err := validateLibrary(badRegion); err == nil {
		t.Fatal("unknown bookmark region accepted")
	}
	// Split sizes must sum to ~100.
	badSum := initialLibrary()
	badSum.Settings.Layout = &LayoutNode{
		Type:      "split",
		ID:        "root",
		Direction: "vertical",
		Sizes:     []float64{40, 40},
		Children: []LayoutNode{
			{Type: "pane", ID: "top"},
			{Type: "pane", ID: "bottom"},
		},
	}
	if err := validateLibrary(badSum); err == nil {
		t.Fatal("bad split ratio sum accepted")
	}
	// Duplicate node IDs rejected.
	dupID := initialLibrary()
	dupID.Settings.Layout = &LayoutNode{
		Type:      "split",
		ID:        "dup",
		Direction: "horizontal",
		Sizes:     []float64{50, 50},
		Children: []LayoutNode{
			{Type: "pane", ID: "same"},
			{Type: "pane", ID: "same"},
		},
	}
	if err := validateLibrary(dupID); err == nil {
		t.Fatal("duplicate layout ID accepted")
	}
	// Max 12 regions enforced.
	tooManyChildren := make([]LayoutNode, maxLayoutRegions+1)
	tooManySizes := make([]float64, maxLayoutRegions+1)
	for i := range tooManyChildren {
		tooManyChildren[i] = LayoutNode{Type: "pane", ID: strings.Repeat("p", i+1)}
		tooManySizes[i] = 100.0 / float64(len(tooManyChildren))
	}
	tooMany := initialLibrary()
	tooMany.Settings.Layout = &LayoutNode{Type: "split", ID: "root", Direction: "horizontal", Sizes: tooManySizes, Children: tooManyChildren}
	if err := validateLibrary(tooMany); err == nil {
		t.Fatal("layout exceeding max regions accepted")
	}
	// Invalid pane columns / rows rejected.
	badCols := initialLibrary()
	badCols.Settings.Layout = &LayoutNode{Type: "pane", ID: "main", Columns: 1}
	if err := validateLibrary(badCols); err == nil {
		t.Fatal("invalid pane columns accepted")
	}
	badRows := initialLibrary()
	badRows.Settings.Layout = &LayoutNode{Type: "pane", ID: "main", Rows: 13}
	if err := validateLibrary(badRows); err == nil {
		t.Fatal("invalid pane rows accepted")
	}
	// Legacy payload without layout or regionId remains valid and omits zero fields.
	var legacy Library
	if err := json.Unmarshal([]byte(`{"version":2,"bookmarks":[{"id":"bookmark-legacy-1","url":"https://example.com","title":"Legacy","icon":"","tags":[]}],"settings":{"desktop":{"columns":8,"rows":4},"mobile":{"columns":4,"rows":5}}}`), &legacy); err != nil {
		t.Fatal(err)
	}
	if legacy.Settings.Layout != nil || legacy.Bookmarks[0].RegionID != "" {
		t.Fatalf("unexpected legacy defaults: %+v", legacy)
	}
	if err := validateLibrary(legacy); err != nil {
		t.Fatalf("legacy library rejected: %v", err)
	}
	raw, err := json.Marshal(lib)
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(raw), `"columns":0`) || strings.Contains(string(raw), `"rows":0`) {
		t.Fatalf("zero columns/rows should be omitted: %s", raw)
	}
}

func TestExtensionOriginCORSAndBearerAuth(t *testing.T) {
	const allowedExt = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
	const otherExt = "chrome-extension://bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

	if origins, anyExt, err := parseExtensionOrigins(""); err != nil || len(origins) != 0 || !anyExt {
		t.Fatalf("default extension origins should allow chrome-extension://*, got: %v %v %v", origins, anyExt, err)
	}
	if origins, anyExt, err := parseExtensionOrigins("none"); err != nil || len(origins) != 0 || anyExt {
		t.Fatalf("none extension origins should disable extensions, got: %v %v %v", origins, anyExt, err)
	}
	if origins, anyExt, err := parseExtensionOrigins(allowedExt + "/"); err != nil || len(origins) != 1 || origins[0] != allowedExt || anyExt {
		t.Fatalf("exact extension origin failed: %v %v %v", origins, anyExt, err)
	}
	if origins, anyExt, err := parseExtensionOrigins("chrome-extension://*"); err != nil || len(origins) != 0 || !anyExt {
		t.Fatalf("wildcard extension origin failed: %v %v %v", origins, anyExt, err)
	}
	if _, _, err := parseExtensionOrigins("https://evil.example"); err == nil {
		t.Fatal("web origin should not be accepted as ALLOWED_EXTENSION_ORIGINS")
	}

	db, err := openDB(filepath.Join(t.TempDir(), "ext.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	dummy, _ := bcrypt.GenerateFromPassword([]byte("dummy-password"), bcrypt.MinCost)
	a := &App{
		db:               db,
		origin:           "https://bookmarks.example.com",
		extensionOrigins: []string{allowedExt},
		attempts:         map[string]attempt{},
		dummyHash:        dummy,
		metadataSlots:    make(chan struct{}, 4),
	}
	if err = a.createUser("owner", "owner-password-123", true); err != nil {
		t.Fatal(err)
	}
	handler := a.routes()

	// Normal web login must NOT leak bearer token in JSON body, and CSP frame-ancestors pins to allowedExt.
	webBody, _ := json.Marshal(map[string]string{"username": "owner", "password": "owner-password-123"})
	webLoginReq := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", bytes.NewReader(webBody))
	webLoginReq.Header.Set("Content-Type", "application/json")
	webLoginReq.Header.Set("Origin", "https://bookmarks.example.com")
	webLoginRec := httptest.NewRecorder()
	handler.ServeHTTP(webLoginRec, webLoginReq)
	if webLoginRec.Code != 200 || strings.Contains(webLoginRec.Body.String(), `"token"`) {
		t.Fatalf("web login unexpectedly returned token: %d %s", webLoginRec.Code, webLoginRec.Body.String())
	}
	if csp := webLoginRec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-ancestors "+allowedExt) {
		t.Fatalf("expected pinned frame-ancestors in CSP, got %q", csp)
	}

	// Same-origin iframe login with tokenAuth=true returns bearer token without Set-Cookie when extensions are enabled.
	iframeBody, _ := json.Marshal(map[string]any{"username": "owner", "password": "owner-password-123", "tokenAuth": true})
	iframeLoginReq := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", bytes.NewReader(iframeBody))
	iframeLoginReq.Header.Set("Content-Type", "application/json")
	iframeLoginReq.Header.Set("Origin", "https://bookmarks.example.com")
	iframeLoginRec := httptest.NewRecorder()
	handler.ServeHTTP(iframeLoginRec, iframeLoginReq)
	var iframeBoot SessionBootstrap
	if iframeLoginRec.Code != 200 || json.Unmarshal(iframeLoginRec.Body.Bytes(), &iframeBoot) != nil || iframeBoot.Token == "" {
		t.Fatalf("iframe tokenAuth login failed: %d %s", iframeLoginRec.Code, iframeLoginRec.Body.String())
	}
	if len(iframeLoginRec.Result().Cookies()) != 0 {
		t.Fatal("iframe tokenAuth login should not emit Set-Cookie")
	}

	// When extensions are disabled, X-Frame-Options: DENY + frame-ancestors 'none' are enforced and tokenAuth is ignored.
	disabledApp := &App{db: db, origin: "https://bookmarks.example.com", attempts: map[string]attempt{}, dummyHash: dummy, metadataSlots: make(chan struct{}, 4)}
	disabledHandler := disabledApp.routes()
	disabledReq := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", bytes.NewReader(iframeBody))
	disabledReq.Header.Set("Content-Type", "application/json")
	disabledReq.Header.Set("Origin", "https://bookmarks.example.com")
	disabledRec := httptest.NewRecorder()
	disabledHandler.ServeHTTP(disabledRec, disabledReq)
	if disabledRec.Code != 200 || strings.Contains(disabledRec.Body.String(), `"token"`) {
		t.Fatalf("disabled extension mode must not issue token: %d %s", disabledRec.Code, disabledRec.Body.String())
	}
	if disabledRec.Header().Get("X-Frame-Options") != "DENY" || !strings.Contains(disabledRec.Header().Get("Content-Security-Policy"), "frame-ancestors 'none'") {
		t.Fatalf("disabled extension mode must deny framing: %+v", disabledRec.Header())
	}

	// Default allowAnyExtension mode uses scheme-source frame-ancestors chrome-extension:.
	anyApp := &App{db: db, origin: "https://bookmarks.example.com", allowAnyExtension: true, attempts: map[string]attempt{}, dummyHash: dummy, metadataSlots: make(chan struct{}, 4)}
	anyRec := httptest.NewRecorder()
	anyApp.routes().ServeHTTP(anyRec, httptest.NewRequest("GET", "https://bookmarks.example.com/api/health", nil))
	if csp := anyRec.Header().Get("Content-Security-Policy"); !strings.Contains(csp, "frame-ancestors chrome-extension:") || anyRec.Header().Get("X-Frame-Options") != "" {
		t.Fatalf("allowAnyExtension CSP mismatch: %+v", anyRec.Header())
	}

	// Disallowed extension origin is rejected.
	badExtReq := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", bytes.NewReader(webBody))
	badExtReq.Header.Set("Content-Type", "application/json")
	badExtReq.Header.Set("Origin", otherExt)
	badExtRec := httptest.NewRecorder()
	handler.ServeHTTP(badExtRec, badExtReq)
	if badExtRec.Code != 403 {
		t.Fatalf("disallowed extension origin accepted: %d", badExtRec.Code)
	}

	// Allowed extension preflight returns 204 with CORS headers.
	optReq := httptest.NewRequest("OPTIONS", "https://bookmarks.example.com/api/bootstrap", nil)
	optReq.Header.Set("Origin", allowedExt)
	optRec := httptest.NewRecorder()
	handler.ServeHTTP(optRec, optReq)
	if optRec.Code != 204 || optRec.Header().Get("Access-Control-Allow-Origin") != allowedExt {
		t.Fatalf("extension preflight failed: %d %+v", optRec.Code, optRec.Header())
	}

	// Allowed extension login returns bearer token (no cookie needed) and works across bootstrap, PUT, and logout.
	extLoginReq := httptest.NewRequest("POST", "https://bookmarks.example.com/api/login", bytes.NewReader(webBody))
	extLoginReq.Header.Set("Content-Type", "application/json")
	extLoginReq.Header.Set("Origin", allowedExt)
	extLoginRec := httptest.NewRecorder()
	handler.ServeHTTP(extLoginRec, extLoginReq)
	var boot SessionBootstrap
	if extLoginRec.Code != 200 || json.Unmarshal(extLoginRec.Body.Bytes(), &boot) != nil || boot.Token == "" {
		t.Fatalf("extension login failed: %d %s", extLoginRec.Code, extLoginRec.Body.String())
	}
	if len(extLoginRec.Result().Cookies()) != 0 {
		t.Fatal("extension login should not rely on Set-Cookie")
	}

	bootReq := httptest.NewRequest("GET", "https://bookmarks.example.com/api/bootstrap", nil)
	bootReq.Header.Set("Origin", allowedExt)
	bootReq.Header.Set("Authorization", "Bearer "+boot.Token)
	bootRec := httptest.NewRecorder()
	handler.ServeHTTP(bootRec, bootReq)
	if bootRec.Code != 200 || bootRec.Header().Get("Access-Control-Allow-Origin") != allowedExt {
		t.Fatalf("extension bootstrap failed: %d %s", bootRec.Code, bootRec.Body.String())
	}

	lib := boot.Library
	lib.Bookmarks = append(lib.Bookmarks, Bookmark{ID: "ext-bookmark-1", URL: "https://example.org", Title: "Ext", Tags: []string{}})
	putData, _ := json.Marshal(lib)
	putReq := httptest.NewRequest("PUT", "https://bookmarks.example.com/api/library", bytes.NewReader(putData))
	putReq.Header.Set("Origin", allowedExt)
	putReq.Header.Set("Content-Type", "application/json")
	putReq.Header.Set("Authorization", "Bearer "+boot.Token)
	putRec := httptest.NewRecorder()
	handler.ServeHTTP(putRec, putReq)
	if putRec.Code != 200 {
		t.Fatalf("extension PUT library failed: %d %s", putRec.Code, putRec.Body.String())
	}

	logoutReq := httptest.NewRequest("POST", "https://bookmarks.example.com/api/logout", bytes.NewReader([]byte(`{}`)))
	logoutReq.Header.Set("Origin", allowedExt)
	logoutReq.Header.Set("Content-Type", "application/json")
	logoutReq.Header.Set("Authorization", "Bearer "+boot.Token)
	logoutRec := httptest.NewRecorder()
	handler.ServeHTTP(logoutRec, logoutReq)
	if logoutRec.Code != 200 {
		t.Fatalf("extension logout failed: %d %s", logoutRec.Code, logoutRec.Body.String())
	}

	afterReq := httptest.NewRequest("GET", "https://bookmarks.example.com/api/me", nil)
	afterReq.Header.Set("Origin", allowedExt)
	afterReq.Header.Set("Authorization", "Bearer "+boot.Token)
	afterRec := httptest.NewRecorder()
	handler.ServeHTTP(afterRec, afterReq)
	if afterRec.Code != 401 {
		t.Fatalf("revoked bearer token accepted: %d", afterRec.Code)
	}

	// Dynamic extension ZIP packaging: requires auth, returns 404 when missing, injects config.json when present.
	missingExtDir := filepath.Join(t.TempDir(), "missing-ext")
	a.extDir = missingExtDir
	webCookie := webLoginRec.Result().Cookies()[0]
	unauthZipReq := httptest.NewRequest("GET", "https://bookmarks.example.com/api/extension.zip", nil)
	unauthZipRec := httptest.NewRecorder()
	handler.ServeHTTP(unauthZipRec, unauthZipReq)
	if unauthZipRec.Code != 401 {
		t.Fatalf("unauthenticated extension zip accepted: %d", unauthZipRec.Code)
	}
	missingZipReq := httptest.NewRequest("GET", "https://bookmarks.example.com/api/extension.zip", nil)
	missingZipReq.AddCookie(webCookie)
	missingZipRec := httptest.NewRecorder()
	handler.ServeHTTP(missingZipRec, missingZipReq)
	if missingZipRec.Code != 404 {
		t.Fatalf("missing dist-ext should return 404, got %d", missingZipRec.Code)
	}

	extDir := filepath.Join(t.TempDir(), "dist-ext")
	if err := os.MkdirAll(filepath.Join(extDir, "assets"), 0700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(extDir, "manifest.json"), []byte(`{"manifest_version":3}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(extDir, "config.json"), []byte(`{"defaultServerUrl":"http://stale.local"}`), 0600); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(extDir, "assets", "app.js"), []byte(`console.log("ok")`), 0600); err != nil {
		t.Fatal(err)
	}
	a.extDir = extDir

	webBootReq := httptest.NewRequest("GET", "https://bookmarks.example.com/api/bootstrap", nil)
	webBootReq.AddCookie(webCookie)
	webBootRec := httptest.NewRecorder()
	handler.ServeHTTP(webBootRec, webBootReq)
	var webBoot SessionBootstrap
	if webBootRec.Code != 200 || json.Unmarshal(webBootRec.Body.Bytes(), &webBoot) != nil || !webBoot.ExtensionAvailable {
		t.Fatalf("expected extensionAvailable=true in bootstrap: %d %s", webBootRec.Code, webBootRec.Body.String())
	}

	zipReq := httptest.NewRequest("GET", "https://bookmarks.example.com/api/extension.zip", nil)
	zipReq.AddCookie(webCookie)
	zipRec := httptest.NewRecorder()
	handler.ServeHTTP(zipRec, zipReq)
	if zipRec.Code != 200 || zipRec.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("extension zip download failed: %d %+v", zipRec.Code, zipRec.Header())
	}
	zr, err := zip.NewReader(bytes.NewReader(zipRec.Body.Bytes()), int64(zipRec.Body.Len()))
	if err != nil {
		t.Fatalf("invalid zip payload: %v", err)
	}
	files := map[string]string{}
	for _, f := range zr.File {
		rc, err := f.Open()
		if err != nil {
			t.Fatal(err)
		}
		b, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			t.Fatal(err)
		}
		files[f.Name] = string(b)
	}
	if files["manifest.json"] != `{"manifest_version":3}` || files["assets/app.js"] != `console.log("ok")` {
		t.Fatalf("unexpected zip entries: %+v", files)
	}
	var cfg struct {
		DefaultServerURL string `json:"defaultServerUrl"`
	}
	if err := json.Unmarshal([]byte(files["config.json"]), &cfg); err != nil || cfg.DefaultServerURL != "https://bookmarks.example.com" {
		t.Fatalf("dynamic config.json mismatch: %q (%v)", files["config.json"], err)
	}
}

func makeTestPNG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			img.Set(x, y, color.RGBA{R: 40, G: 95, B: 222, A: 255})
		}
	}
	var buf bytes.Buffer
	if err := png.Encode(&buf, img); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func makeTestJPEG(t *testing.T, w, h int) []byte {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, img, &jpeg.Options{Quality: 85}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func makeTestAnimatedGIF(t *testing.T, w, h int) []byte {
	t.Helper()
	pal := color.Palette{color.Black, color.White, color.RGBA{R: 255, A: 255}}
	frame1 := image.NewPaletted(image.Rect(0, 0, w, h), pal)
	frame2 := image.NewPaletted(image.Rect(0, 0, w, h), pal)
	frame2.SetColorIndex(0, 0, 2)
	var buf bytes.Buffer
	if err := gif.EncodeAll(&buf, &gif.GIF{
		Image: []*image.Paletted{frame1, frame2},
		Delay: []int{10, 10},
	}); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func makeTestWebPVP8X(w, h int) []byte {
	buf := make([]byte, 30)
	copy(buf[0:4], "RIFF")
	binary.LittleEndian.PutUint32(buf[4:8], uint32(len(buf)-8))
	copy(buf[8:12], "WEBP")
	copy(buf[12:16], "VP8X")
	binary.LittleEndian.PutUint32(buf[16:20], 10)
	wm1 := w - 1
	hm1 := h - 1
	buf[24] = byte(wm1)
	buf[25] = byte(wm1 >> 8)
	buf[26] = byte(wm1 >> 16)
	buf[27] = byte(hm1)
	buf[28] = byte(hm1 >> 8)
	buf[29] = byte(hm1 >> 16)
	return buf
}

func TestBackgroundSettingsUploadRandomCropAndIsolation(t *testing.T) {
	// Validate BackgroundSettings rules.
	lib := initialLibrary()
	lib.Settings.Background = &BackgroundSettings{Mode: "color", Color: "#1e293b"}
	if err := validateLibrary(lib); err != nil {
		t.Fatalf("valid color background rejected: %v", err)
	}
	lib.Settings.Background = &BackgroundSettings{Mode: "color", Color: ""}
	if err := validateLibrary(lib); err == nil {
		t.Fatal("color mode without color accepted")
	}
	lib.Settings.Background = &BackgroundSettings{Mode: "color", Color: "red"}
	if err := validateLibrary(lib); err == nil {
		t.Fatal("non-hex color accepted")
	}
	lib.Settings.Background = &BackgroundSettings{Mode: "image", Color: "#0f172a", Fit: "contain", Scrim: 25}
	if err := validateLibrary(lib); err != nil {
		t.Fatalf("valid image background rejected: %v", err)
	}
	lib.Settings.Background = &BackgroundSettings{Mode: "image", Fit: "stretch"}
	if err := validateLibrary(lib); err == nil {
		t.Fatal("invalid fit accepted")
	}
	lib.Settings.Background = &BackgroundSettings{Mode: "image", Scrim: 95}
	if err := validateLibrary(lib); err == nil {
		t.Fatal("excessive scrim accepted")
	}
	// Verify WebP VP8X dimension parser edge case where (w-1)&0xff == 0xff (w = 256).
	if mime, ext, w, h, err := inspectBackgroundImage(makeTestWebPVP8X(256, 512)); err != nil || mime != "image/webp" || ext != ".webp" || w != 256 || h != 512 {
		t.Fatalf("webp vp8x inspect mismatch: %q %q %dx%d err=%v", mime, ext, w, h, err)
	}

	tmpDir := t.TempDir()
	db, err := openDB(filepath.Join(tmpDir, "bg.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	dummy, _ := bcrypt.GenerateFromPassword([]byte("dummy-password"), bcrypt.MinCost)
	a := &App{
		db:            db,
		dataDir:       tmpDir,
		origin:        "http://localhost",
		attempts:      map[string]attempt{},
		dummyHash:     dummy,
		metadataSlots: make(chan struct{}, 4),
	}
	if err = a.createUser("alice", "alice-password-123", true); err != nil {
		t.Fatal(err)
	}
	if err = a.createUser("bob", "bob-password-456", false); err != nil {
		t.Fatal(err)
	}
	handler := a.routes()

	jsonReq := func(method, target string, body any, cookie *http.Cookie, origin string) *httptest.ResponseRecorder {
		var rdr io.Reader
		if body != nil {
			b, _ := json.Marshal(body)
			rdr = bytes.NewReader(b)
		}
		req := httptest.NewRequest(method, "http://localhost"+target, rdr)
		if method != http.MethodGet && method != http.MethodHead {
			req.Header.Set("Content-Type", "application/json")
		}
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	login := func(user, pass string) *http.Cookie {
		rec := jsonReq(http.MethodPost, "/api/login", map[string]string{"username": user, "password": pass}, nil, "http://localhost")
		if rec.Code != 200 {
			t.Fatalf("login %s failed: %d %s", user, rec.Code, rec.Body.String())
		}
		return rec.Result().Cookies()[0]
	}
	alice := login("alice", "alice-password-123")
	bob := login("bob", "bob-password-456")

	upload := func(files map[string][]byte, cookie *http.Cookie, origin string) *httptest.ResponseRecorder {
		var body bytes.Buffer
		mw := multipart.NewWriter(&body)
		for name, content := range files {
			part, err := mw.CreateFormFile("files", name)
			if err != nil {
				t.Fatal(err)
			}
			if _, err := part.Write(content); err != nil {
				t.Fatal(err)
			}
		}
		_ = mw.Close()
		req := httptest.NewRequest(http.MethodPost, "http://localhost/api/backgrounds", &body)
		req.Header.Set("Content-Type", mw.FormDataContentType())
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}

	pngBytes := makeTestPNG(t, 160, 90)
	jpgBytes := makeTestJPEG(t, 90, 160)
	gifBytes := makeTestAnimatedGIF(t, 64, 64)
	svgBytes := []byte(`<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>`)

	// Cross-origin upload rejected.
	if rec := upload(map[string][]byte{"a.png": pngBytes}, alice, "https://evil.example"); rec.Code != 403 {
		t.Fatalf("expected 403 for cross-origin upload, got %d", rec.Code)
	}
	// SVG-only upload rejected.
	if rec := upload(map[string][]byte{"xss.svg": svgBytes}, alice, "http://localhost"); rec.Code != 400 {
		t.Fatalf("expected 400 for SVG upload, got %d %s", rec.Code, rec.Body.String())
	}

	// Mixed multi-file upload accepts PNG + JPG + animated GIF and rejects SVG in rejected list.
	upRec := upload(map[string][]byte{
		"wide.png":     pngBytes,
		"portrait.jpg": jpgBytes,
		"loop.gif":     gifBytes,
		"bad.svg":      svgBytes,
	}, alice, "http://localhost")
	if upRec.Code != 201 {
		t.Fatalf("expected 201 for valid multi upload, got %d %s", upRec.Code, upRec.Body.String())
	}
	var upResp struct {
		Items    []BackgroundImage    `json:"items"`
		Rejected []BackgroundRejected `json:"rejected"`
	}
	if err := json.Unmarshal(upRec.Body.Bytes(), &upResp); err != nil {
		t.Fatal(err)
	}
	if len(upResp.Items) != 3 || len(upResp.Rejected) != 1 {
		t.Fatalf("expected 3 uploaded and 1 rejected, got %d / %d", len(upResp.Items), len(upResp.Rejected))
	}

	var gifItem, pngItem BackgroundImage
	for _, it := range upResp.Items {
		if it.MimeType == "image/gif" {
			gifItem = it
		}
		if it.MimeType == "image/png" {
			pngItem = it
		}
	}
	if gifItem.ID == "" || gifItem.Width != 64 || gifItem.Height != 64 || !gifItem.Selected {
		t.Fatalf("gif metadata mismatch: %+v", gifItem)
	}
	if pngItem.ID == "" || pngItem.Width != 160 || pngItem.Height != 90 {
		t.Fatalf("png metadata mismatch: %+v", pngItem)
	}

	// Served GIF bytes must match original animated GIF byte-for-byte with private immutable cache.
	fileRec := jsonReq(http.MethodGet, gifItem.URL, nil, alice, "")
	if fileRec.Code != 200 || fileRec.Header().Get("Content-Type") != "image/gif" || !strings.Contains(fileRec.Header().Get("Cache-Control"), "private") {
		t.Fatalf("gif file response mismatch: %d %+v", fileRec.Code, fileRec.Header())
	}
	if !bytes.Equal(fileRec.Body.Bytes(), gifBytes) {
		t.Fatal("animated GIF bytes were altered on serve")
	}

	// User isolation: Bob cannot access Alice's file, list, or delete it.
	if rec := jsonReq(http.MethodGet, gifItem.URL, nil, bob, ""); rec.Code != 404 {
		t.Fatalf("cross-user file read allowed: %d", rec.Code)
	}
	if rec := jsonReq(http.MethodDelete, "/api/backgrounds/"+gifItem.ID, nil, bob, "http://localhost"); rec.Code != 404 {
		t.Fatalf("cross-user delete allowed: %d", rec.Code)
	}
	bobRand := jsonReq(http.MethodGet, "/api/backgrounds/random", nil, bob, "")
	if bobRand.Code != 200 || !strings.Contains(bobRand.Body.String(), `"item":null`) {
		t.Fatalf("bob should have no random background: %d %s", bobRand.Code, bobRand.Body.String())
	}

	// Update preferences: deselect one item, customize crop/fit on pngItem.
	prefs := make([]BackgroundPrefUpdate, 0, len(upResp.Items))
	for _, it := range upResp.Items {
		switch it.ID {
		case pngItem.ID:
			prefs = append(prefs, BackgroundPrefUpdate{ID: it.ID, Selected: true, Fit: "cover", PosX: 25, PosY: 75, Zoom: 1.5})
		case gifItem.ID:
			prefs = append(prefs, BackgroundPrefUpdate{ID: it.ID, Selected: true, Fit: "contain", PosX: 50, PosY: 50, Zoom: 1.0})
		default:
			prefs = append(prefs, BackgroundPrefUpdate{ID: it.ID, Selected: false, Fit: "", PosX: 50, PosY: 50, Zoom: 1.0})
		}
	}
	prefRec := jsonReq(http.MethodPut, "/api/backgrounds/preferences", map[string]any{"items": prefs}, alice, "http://localhost")
	if prefRec.Code != 200 {
		t.Fatalf("preferences update failed: %d %s", prefRec.Code, prefRec.Body.String())
	}
	// Invalid zoom rejected.
	badPref := jsonReq(http.MethodPut, "/api/backgrounds/preferences", map[string]any{
		"items": []BackgroundPrefUpdate{{ID: pngItem.ID, Selected: true, Fit: "cover", PosX: 50, PosY: 50, Zoom: 9.0}},
	}, alice, "http://localhost")
	if badPref.Code != 400 {
		t.Fatalf("out-of-range zoom accepted: %d", badPref.Code)
	}

	// Random endpoint returns only selected images, respects exclude, and sets no-store.
	for range 12 {
		rRec := jsonReq(http.MethodGet, "/api/backgrounds/random?exclude="+gifItem.ID, nil, alice, "")
		if rRec.Code != 200 || rRec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("random endpoint failed: %d %+v", rRec.Code, rRec.Header())
		}
		var rResp struct {
			Item          *BackgroundImage `json:"item"`
			TotalSelected int              `json:"totalSelected"`
		}
		if err := json.Unmarshal(rRec.Body.Bytes(), &rResp); err != nil {
			t.Fatal(err)
		}
		if rResp.TotalSelected != 2 || rResp.Item == nil || rResp.Item.ID != pngItem.ID || rResp.Item.PosX != 25 || rResp.Item.Zoom != 1.5 {
			t.Fatalf("unexpected random result with exclude: %+v", rResp)
		}
	}

	// Delete pngItem removes DB row and disk file.
	delRec := jsonReq(http.MethodDelete, "/api/backgrounds/"+pngItem.ID, nil, alice, "http://localhost")
	if delRec.Code != 200 {
		t.Fatalf("delete failed: %d %s", delRec.Code, delRec.Body.String())
	}
	if rec := jsonReq(http.MethodGet, pngItem.URL, nil, alice, ""); rec.Code != 404 {
		t.Fatalf("deleted file still served: %d", rec.Code)
	}
	entries, err := os.ReadDir(filepath.Join(tmpDir, "backgrounds", "1"))
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 2 {
		t.Fatalf("expected 2 files left on disk after delete, got %d", len(entries))
	}
}
