package main

import (
	"context"
	"errors"
	"io"
	"net"
	"net/http"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"golang.org/x/net/html"
)

var (
	errPrivateAddress  = errors.New("不抓取内网或保留地址")
	errUnsupportedPort = errors.New("只抓取标准 HTTP/HTTPS 端口")
	blockedNetworks    = []netip.Prefix{
		netip.MustParsePrefix("0.0.0.0/8"), netip.MustParsePrefix("100.64.0.0/10"), netip.MustParsePrefix("192.0.0.0/24"),
		netip.MustParsePrefix("192.0.2.0/24"), netip.MustParsePrefix("198.18.0.0/15"), netip.MustParsePrefix("198.51.100.0/24"),
		netip.MustParsePrefix("203.0.113.0/24"), netip.MustParsePrefix("240.0.0.0/4"), netip.MustParsePrefix("2001::/32"),
		netip.MustParsePrefix("2001:db8::/32"), netip.MustParsePrefix("2002::/16"), netip.MustParsePrefix("64:ff9b::/96"),
	}
)

func publicIP(addr netip.Addr) bool {
	addr = addr.Unmap()
	if !addr.IsGlobalUnicast() || addr.IsPrivate() || addr.IsLoopback() || addr.IsLinkLocalUnicast() {
		return false
	}
	if addr.Is6() && !netip.MustParsePrefix("2000::/3").Contains(addr) {
		return false
	}
	for _, prefix := range blockedNetworks {
		if prefix.Contains(addr) {
			return false
		}
	}
	return true
}
func publicDial(ctx context.Context, network, address string) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	if port != "80" && port != "443" {
		return nil, errUnsupportedPort
	}
	addrs, err := net.DefaultResolver.LookupNetIP(ctx, "ip", host)
	if err != nil {
		return nil, err
	}
	if len(addrs) == 0 {
		return nil, errors.New("未找到网站地址")
	}
	for _, ip := range addrs {
		if !publicIP(ip) {
			return nil, errPrivateAddress
		}
	}
	// Pin the validated IP at dial time, avoiding a second DNS lookup/rebinding.
	var last error
	for _, ip := range addrs {
		conn, err := (&net.Dialer{Timeout: 4 * time.Second}).DialContext(ctx, network, net.JoinHostPort(ip.String(), port))
		if err == nil {
			return conn, nil
		}
		last = err
	}
	return nil, last
}
func metadataClient() *http.Client {
	return &http.Client{Timeout: 8 * time.Second, Transport: &http.Transport{DialContext: publicDial, Proxy: nil, TLSHandshakeTimeout: 4 * time.Second, ResponseHeaderTimeout: 5 * time.Second, MaxResponseHeaderBytes: 32 << 10, DisableKeepAlives: true}, CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 3 {
			return errors.New("跳转次数过多")
		}
		if !validURL(req.URL.String()) {
			return errors.New("不支持的跳转地址")
		}
		return nil
	}}
}
func parseMetadata(reader io.Reader, base *url.URL) (string, string) {
	tokenizer := html.NewTokenizer(io.LimitReader(reader, 1<<20))
	var title, icon string
	inTitle := false
	for {
		t := tokenizer.Next()
		if t == html.ErrorToken {
			break
		}
		if t == html.StartTagToken || t == html.SelfClosingTagToken {
			token := tokenizer.Token()
			if token.Data == "title" {
				inTitle = true
			}
			if token.Data == "link" && icon == "" {
				attrs := map[string]string{}
				for _, a := range token.Attr {
					attrs[a.Key] = a.Val
				}
				for rel := range strings.FieldsSeq(strings.ToLower(attrs["rel"])) {
					if rel == "icon" || rel == "apple-touch-icon" {
						ref, err := url.Parse(attrs["href"])
						if err == nil {
							resolved := base.ResolveReference(ref).String()
							if validURL(resolved) {
								icon = resolved
							}
						}
						break
					}
				}
			}
		} else if t == html.TextToken && inTitle {
			title += string(tokenizer.Text())
			if len(title) > 600 {
				title = ""
				inTitle = false
			}
		} else if t == html.EndTagToken {
			token := tokenizer.Token()
			if token.Data == "title" {
				inTitle = false
			}
			if token.Data == "head" {
				break
			}
		}
	}
	return strings.Join(strings.Fields(title), " "), icon
}
func (a *App) metadata(w http.ResponseWriter, r *http.Request, u User) {
	var in struct {
		URL string `json:"url"`
	}
	if !decode(w, r, &in) {
		return
	}
	if !validURL(in.URL) {
		fail(w, 400, invalidURLMessage)
		return
	}
	if !a.allow("metadata:"+u.Username, 60, defaultRateWindow) {
		fail(w, 429, "获取次数较多，请手动填写标题，稍后重试")
		return
	}
	select {
	case a.metadataSlots <- struct{}{}:
		defer func() { <-a.metadataSlots }()
	default:
		fail(w, 429, "网站信息获取繁忙，可直接手动保存")
		return
	}
	parsed, _ := url.Parse(in.URL)
	result := map[string]string{"title": parsed.Hostname(), "icon": "", "warning": "无法获取网站信息，可手动填写后保存。"}
	request, err := http.NewRequestWithContext(r.Context(), "GET", in.URL, nil)
	if err != nil {
		fail(w, 400, invalidURLMessage)
		return
	}
	request.Header.Set("User-Agent", "Homepage/1.0 (bookmark metadata)")
	response, err := metadataClient().Do(request)
	if err != nil {
		switch {
		case errors.Is(err, errPrivateAddress):
			result["warning"] = "内网或保留地址可收藏，但不会自动抓取，请手动填写后保存。"
		case errors.Is(err, errUnsupportedPort):
			result["warning"] = "非标准端口网址可收藏，但不会自动抓取，请手动填写后保存。"
		}
		send(w, 200, result)
		return
	}
	defer response.Body.Close()
	if response.StatusCode >= 200 && response.StatusCode < 300 && (strings.Contains(response.Header.Get("Content-Type"), "text/html") || strings.Contains(response.Header.Get("Content-Type"), "application/xhtml+xml")) {
		title, icon := parseMetadata(response.Body, response.Request.URL)
		if title != "" {
			result["title"] = title
		}
		if icon == "" {
			icon = response.Request.URL.ResolveReference(&url.URL{Path: "/favicon.ico"}).String()
		}
		result["icon"] = icon
		result["warning"] = ""
	}
	send(w, 200, result)
}
