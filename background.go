package main

import (
	"bytes"
	"crypto/rand"
	"database/sql"
	"encoding/binary"
	"encoding/hex"
	"errors"
	"fmt"
	"image"
	_ "image/gif"
	_ "image/jpeg"
	_ "image/png"
	"io"
	"log"
	"math"
	"math/big"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	maxBackgroundFileBytes    = 20 << 20  // 20 MiB per uploaded file (supports animated GIFs)
	maxBackgroundRequestBytes = 64 << 20  // 64 MiB per multi-file upload request
	maxBackgroundFilesPerUser = 50        // max stored background images per user
	maxBackgroundBatchFiles   = 20        // max files per single upload request
	maxBackgroundTotalBytes   = 256 << 20 // 256 MiB total background storage per user
	maxBackgroundDimension    = 16384
	minBackgroundZoom         = 1.0
	maxBackgroundZoom         = 2.5
	maxBackgroundFilenameLen  = 160
)

var (
	hexColorPattern     = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)
	backgroundIDPattern = regexp.MustCompile(`^[0-9a-f]{32}$`)
)

type BackgroundSettings struct {
	Mode  string `json:"mode"`
	Color string `json:"color,omitempty"`
	Fit   string `json:"fit,omitempty"`
	Scrim int    `json:"scrim,omitzero"`
}

type BackgroundImage struct {
	ID        string  `json:"id"`
	Filename  string  `json:"filename"`
	MimeType  string  `json:"mimeType"`
	Size      int64   `json:"size"`
	Width     int     `json:"width,omitzero"`
	Height    int     `json:"height,omitzero"`
	Selected  bool    `json:"selected"`
	Fit       string  `json:"fit,omitempty"`
	PosX      float64 `json:"posX"`
	PosY      float64 `json:"posY"`
	Zoom      float64 `json:"zoom"`
	URL       string  `json:"url"`
	CreatedAt int64   `json:"createdAt"`
}

type BackgroundRejected struct {
	Filename string `json:"filename"`
	Reason   string `json:"reason"`
}

type BackgroundPrefUpdate struct {
	ID       string  `json:"id"`
	Selected bool    `json:"selected"`
	Fit      string  `json:"fit"`
	PosX     float64 `json:"posX"`
	PosY     float64 `json:"posY"`
	Zoom     float64 `json:"zoom"`
}

func validateBackgroundSettings(bg *BackgroundSettings) error {
	if bg == nil {
		return nil
	}
	switch bg.Mode {
	case "default", "color", "image":
	default:
		return errors.New("背景模式无效")
	}
	if bg.Color != "" && !hexColorPattern.MatchString(bg.Color) {
		return errors.New("背景颜色需为 6 位十六进制色值（如 #1e293b）")
	}
	if bg.Mode == "color" && bg.Color == "" {
		return errors.New("纯色模式必须选择背景颜色")
	}
	if bg.Fit != "" && bg.Fit != "cover" && bg.Fit != "contain" {
		return errors.New("图片适配方式无效")
	}
	if bg.Scrim < 0 || bg.Scrim > 70 {
		return errors.New("背景遮罩浓度需在 0–70 之间")
	}
	return nil
}

func (a *App) backgroundsDir() string {
	base := a.dataDir
	if base == "" {
		base = "data"
	}
	return filepath.Join(base, "backgrounds")
}

func (a *App) userBackgroundDir(userID int64) string {
	return filepath.Join(a.backgroundsDir(), strconv.FormatInt(userID, 10))
}

func newBackgroundID() (string, error) {
	var b [16]byte
	if _, err := rand.Read(b[:]); err != nil {
		return "", err
	}
	return hex.EncodeToString(b[:]), nil
}

func sanitizeBackgroundFilename(raw string) string {
	name := filepath.Base(strings.ReplaceAll(strings.TrimSpace(raw), "\\", "/"))
	name = strings.Map(func(r rune) rune {
		if r < 32 || r == 127 {
			return -1
		}
		return r
	}, name)
	name = strings.TrimSpace(name)
	if name == "" || name == "." || name == ".." {
		return "image"
	}
	if len(name) > maxBackgroundFilenameLen {
		var cut int
		for i := range name {
			if i > maxBackgroundFilenameLen {
				break
			}
			cut = i
		}
		if cut > 0 && utf8.ValidString(name[:cut]) {
			name = name[:cut]
		}
	}
	return name
}

func parseWebPConfig(data []byte) (int, int, bool) {
	if len(data) < 16 || string(data[0:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
		return 0, 0, false
	}
	chunk := string(data[12:16])
	switch chunk {
	case "VP8X":
		if len(data) < 30 {
			return 0, 0, false
		}
		w := 1 + (int(data[24]) | int(data[25])<<8 | int(data[26])<<16)
		h := 1 + (int(data[27]) | int(data[28])<<8 | int(data[29])<<16)
		return w, h, w > 0 && h > 0
	case "VP8L":
		if len(data) < 25 || data[20] != 0x2f {
			return 0, 0, false
		}
		bits := binary.LittleEndian.Uint32(data[21:25])
		w := int(bits&0x3fff) + 1
		h := int((bits>>14)&0x3fff) + 1
		return w, h, w > 0 && h > 0
	case "VP8 ":
		if len(data) < 30 || data[23] != 0x9d || data[24] != 0x01 || data[25] != 0x2a {
			return 0, 0, false
		}
		w := int(binary.LittleEndian.Uint16(data[26:28]) & 0x3fff)
		h := int(binary.LittleEndian.Uint16(data[28:30]) & 0x3fff)
		return w, h, w > 0 && h > 0
	default:
		return 0, 0, false
	}
}

func parseAVIFConfig(data []byte) (int, int, bool) {
	if len(data) < 12 || string(data[4:8]) != "ftyp" {
		return 0, 0, false
	}
	boxSize := int(binary.BigEndian.Uint32(data[0:4]))
	if boxSize < 12 || boxSize > len(data) {
		return 0, 0, false
	}
	ftyp := data[8:boxSize]
	isAVIF := false
	for i := 0; i+4 <= len(ftyp); i += 4 {
		brand := string(ftyp[i : i+4])
		if brand == "avif" || brand == "avis" {
			isAVIF = true
			break
		}
	}
	if !isAVIF {
		return 0, 0, false
	}
	// Best-effort scan for ISOBMFF "ispe" (Image Spatial Extents) full box inside header bytes.
	scanLimit := min(len(data), 64<<10)
	if idx := bytes.Index(data[:scanLimit], []byte("ispe")); idx >= 4 && idx+16 <= scanLimit {
		w := int(binary.BigEndian.Uint32(data[idx+8 : idx+12]))
		h := int(binary.BigEndian.Uint32(data[idx+12 : idx+16]))
		if w > 0 && h > 0 && w <= maxBackgroundDimension && h <= maxBackgroundDimension {
			return w, h, true
		}
	}
	return 0, 0, true
}

func inspectBackgroundImage(data []byte) (mimeType, ext string, width, height int, err error) {
	if len(data) == 0 {
		return "", "", 0, 0, errors.New("文件内容为空")
	}
	if cfg, format, decErr := image.DecodeConfig(bytes.NewReader(data)); decErr == nil {
		switch format {
		case "jpeg":
			mimeType, ext = "image/jpeg", ".jpg"
		case "png":
			mimeType, ext = "image/png", ".png"
		case "gif":
			mimeType, ext = "image/gif", ".gif"
		}
		if mimeType != "" {
			if cfg.Width <= 0 || cfg.Height <= 0 || cfg.Width > maxBackgroundDimension || cfg.Height > maxBackgroundDimension {
				return "", "", 0, 0, errors.New("图片尺寸无效或超出 16384px 限制")
			}
			return mimeType, ext, cfg.Width, cfg.Height, nil
		}
	}
	if w, h, ok := parseWebPConfig(data); ok {
		if w > maxBackgroundDimension || h > maxBackgroundDimension {
			return "", "", 0, 0, errors.New("图片尺寸超出 16384px 限制")
		}
		return "image/webp", ".webp", w, h, nil
	}
	if w, h, ok := parseAVIFConfig(data); ok {
		return "image/avif", ".avif", w, h, nil
	}
	return "", "", 0, 0, errors.New("仅支持 JPG、PNG、GIF、WebP、AVIF 格式图片")
}

func scanBackgroundImage(rows *sql.Rows) (BackgroundImage, error) {
	var item BackgroundImage
	var selectedInt int
	err := rows.Scan(
		&item.ID,
		&item.Filename,
		&item.MimeType,
		&item.Size,
		&item.Width,
		&item.Height,
		&selectedInt,
		&item.Fit,
		&item.PosX,
		&item.PosY,
		&item.Zoom,
		&item.CreatedAt,
	)
	if err != nil {
		return BackgroundImage{}, err
	}
	item.Selected = selectedInt != 0
	item.URL = "/api/backgrounds/" + item.ID + "/file"
	return item, nil
}

func (a *App) queryUserBackgrounds(r *http.Request, userID int64, selectedOnly bool) ([]BackgroundImage, error) {
	query := `SELECT id, filename, mime_type, size, width, height, selected, fit, pos_x, pos_y, zoom, created_at
		FROM backgrounds WHERE user_id=?`
	if selectedOnly {
		query += " AND selected=1"
	}
	query += " ORDER BY created_at DESC, id DESC"
	rows, err := a.db.QueryContext(r.Context(), query, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]BackgroundImage, 0)
	for rows.Next() {
		item, scanErr := scanBackgroundImage(rows)
		if scanErr != nil {
			return nil, scanErr
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return items, nil
}

func (a *App) listBackgrounds(w http.ResponseWriter, r *http.Request, u User) {
	items, err := a.queryUserBackgrounds(r, u.ID, false)
	if err != nil {
		log.Print(err)
		fail(w, 500, "读取背景图片列表失败")
		return
	}
	send(w, 200, map[string]any{"items": items})
}

func (a *App) randomBackground(w http.ResponseWriter, r *http.Request, u User) {
	items, err := a.queryUserBackgrounds(r, u.ID, true)
	if err != nil {
		log.Print(err)
		fail(w, 500, "获取随机背景失败")
		return
	}
	if len(items) == 0 {
		send(w, 200, map[string]any{"item": nil, "totalSelected": 0})
		return
	}
	exclude := strings.TrimSpace(r.URL.Query().Get("exclude"))
	pool := items
	if exclude != "" && len(items) > 1 {
		filtered := make([]BackgroundImage, 0, len(items)-1)
		for _, item := range items {
			if item.ID != exclude {
				filtered = append(filtered, item)
			}
		}
		if len(filtered) > 0 {
			pool = filtered
		}
	}
	idxBig, err := rand.Int(rand.Reader, big.NewInt(int64(len(pool))))
	if err != nil {
		log.Print(err)
		fail(w, 500, "随机选择背景失败")
		return
	}
	send(w, 200, map[string]any{
		"item":          pool[idxBig.Int64()],
		"totalSelected": len(items),
	})
}

func writeFileAtomic(dst string, data []byte) error {
	dir := filepath.Dir(dst)
	tmp, err := os.CreateTemp(dir, ".bg-*.tmp")
	if err != nil {
		return err
	}
	tmpName := tmp.Name()
	cleanup := true
	defer func() {
		if cleanup {
			_ = os.Remove(tmpName)
		}
	}()
	if _, err = tmp.Write(data); err != nil {
		_ = tmp.Close()
		return err
	}
	if err = tmp.Chmod(0600); err != nil {
		_ = tmp.Close()
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	if err = os.Rename(tmpName, dst); err != nil {
		return err
	}
	cleanup = false
	return nil
}

func readUploadedFile(fh *multipart.FileHeader) ([]byte, error) {
	if fh.Size > maxBackgroundFileBytes {
		return nil, errors.New("单张图片不能超过 20 MB")
	}
	f, err := fh.Open()
	if err != nil {
		return nil, errors.New("无法读取上传文件")
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, maxBackgroundFileBytes+1))
	if err != nil {
		return nil, errors.New("读取文件内容失败")
	}
	if len(data) > maxBackgroundFileBytes {
		return nil, errors.New("单张图片不能超过 20 MB")
	}
	return data, nil
}

func (a *App) uploadBackgrounds(w http.ResponseWriter, r *http.Request, u User) {
	if !a.allow("bg-upload:"+strconv.FormatInt(u.ID, 10), 40, defaultRateWindow) {
		fail(w, 429, "上传过于频繁，请稍后再试")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, maxBackgroundRequestBytes)
	if err := r.ParseMultipartForm(8 << 20); err != nil {
		if _, ok := errors.AsType[*http.MaxBytesError](err); ok {
			fail(w, 413, "单次上传总大小不能超过 64 MB")
			return
		}
		fail(w, 400, "上传表单内容无效")
		return
	}
	if r.MultipartForm != nil {
		defer func() { _ = r.MultipartForm.RemoveAll() }()
	}
	files := r.MultipartForm.File["files"]
	if len(files) == 0 {
		files = r.MultipartForm.File["file"]
	}
	if len(files) == 0 {
		fail(w, 400, "请选择要上传的图片或 GIF")
		return
	}
	if len(files) > maxBackgroundBatchFiles {
		fail(w, 400, fmt.Sprintf("单次最多上传 %d 张图片", maxBackgroundBatchFiles))
		return
	}

	var existingCount int
	var existingBytes int64
	if err := a.db.QueryRowContext(
		r.Context(),
		"SELECT COUNT(*), COALESCE(SUM(size), 0) FROM backgrounds WHERE user_id=?",
		u.ID,
	).Scan(&existingCount, &existingBytes); err != nil {
		log.Print(err)
		fail(w, 500, "检查存储配额失败")
		return
	}

	userDir := a.userBackgroundDir(u.ID)
	if err := os.MkdirAll(userDir, 0700); err != nil {
		log.Print(err)
		fail(w, 500, "无法创建图片存储目录")
		return
	}

	uploaded := make([]BackgroundImage, 0, len(files))
	rejected := make([]BackgroundRejected, 0)
	now := time.Now().Unix()

	for _, fh := range files {
		displayName := sanitizeBackgroundFilename(fh.Filename)
		if existingCount >= maxBackgroundFilesPerUser {
			rejected = append(rejected, BackgroundRejected{
				Filename: displayName,
				Reason:   fmt.Sprintf("最多保存 %d 张背景图片，请先删除不需要的图片", maxBackgroundFilesPerUser),
			})
			continue
		}
		data, err := readUploadedFile(fh)
		if err != nil {
			rejected = append(rejected, BackgroundRejected{Filename: displayName, Reason: err.Error()})
			continue
		}
		if existingBytes+int64(len(data)) > maxBackgroundTotalBytes {
			rejected = append(rejected, BackgroundRejected{
				Filename: displayName,
				Reason:   "已达到单账号 256 MB 背景图片空间上限",
			})
			continue
		}
		mimeType, ext, width, height, err := inspectBackgroundImage(data)
		if err != nil {
			rejected = append(rejected, BackgroundRejected{Filename: displayName, Reason: err.Error()})
			continue
		}
		id, err := newBackgroundID()
		if err != nil {
			log.Print(err)
			fail(w, 500, "生成图片标识失败")
			return
		}
		storageName := id + ext
		diskPath := filepath.Join(userDir, storageName)
		if err := writeFileAtomic(diskPath, data); err != nil {
			log.Print(err)
			fail(w, 500, "保存图片文件失败")
			return
		}
		_, err = a.db.ExecContext(
			r.Context(),
			`INSERT INTO backgrounds(id, user_id, filename, storage_name, mime_type, size, width, height, selected, fit, pos_x, pos_y, zoom, created_at)
			 VALUES(?, ?, ?, ?, ?, ?, ?, ?, 1, '', 50, 50, 1, ?)`,
			id, u.ID, displayName, storageName, mimeType, int64(len(data)), width, height, now,
		)
		if err != nil {
			_ = os.Remove(diskPath)
			log.Print(err)
			fail(w, 500, "写入背景图片记录失败")
			return
		}
		existingCount++
		existingBytes += int64(len(data))
		uploaded = append(uploaded, BackgroundImage{
			ID:        id,
			Filename:  displayName,
			MimeType:  mimeType,
			Size:      int64(len(data)),
			Width:     width,
			Height:    height,
			Selected:  true,
			Fit:       "",
			PosX:      50,
			PosY:      50,
			Zoom:      1,
			URL:       "/api/backgrounds/" + id + "/file",
			CreatedAt: now,
		})
	}

	if len(uploaded) == 0 {
		msg := "没有可上传的有效图片"
		if len(rejected) == 1 {
			msg = fmt.Sprintf("%s：%s", rejected[0].Filename, rejected[0].Reason)
		} else if len(rejected) > 1 {
			msg = fmt.Sprintf("全部 %d 个文件均未通过校验（首项：%s）", len(rejected), rejected[0].Reason)
		}
		fail(w, 400, msg)
		return
	}

	send(w, 201, map[string]any{
		"items":    uploaded,
		"rejected": rejected,
	})
}

func (a *App) updateBackgroundPreferences(w http.ResponseWriter, r *http.Request, u User) {
	var in struct {
		Items []BackgroundPrefUpdate `json:"items"`
	}
	if !decode(w, r, &in) {
		return
	}
	if len(in.Items) > maxBackgroundFilesPerUser {
		fail(w, 400, "一次最多更新 50 张背景配置")
		return
	}
	for _, item := range in.Items {
		if !backgroundIDPattern.MatchString(item.ID) {
			fail(w, 400, "背景图片标识无效")
			return
		}
		if item.Fit != "" && item.Fit != "cover" && item.Fit != "contain" {
			fail(w, 400, "图片适配方式无效")
			return
		}
		if math.IsNaN(item.PosX) || math.IsInf(item.PosX, 0) || item.PosX < 0 || item.PosX > 100 {
			fail(w, 400, "水平裁切位置需在 0–100 之间")
			return
		}
		if math.IsNaN(item.PosY) || math.IsInf(item.PosY, 0) || item.PosY < 0 || item.PosY > 100 {
			fail(w, 400, "垂直裁切位置需在 0–100 之间")
			return
		}
		if math.IsNaN(item.Zoom) || math.IsInf(item.Zoom, 0) || item.Zoom < minBackgroundZoom || item.Zoom > maxBackgroundZoom {
			fail(w, 400, "缩放比例需在 1.0–2.5 之间")
			return
		}
	}
	tx, err := a.db.BeginTx(r.Context(), nil)
	if err != nil {
		log.Print(err)
		fail(w, 500, "保存背景配置失败")
		return
	}
	defer tx.Rollback()
	for _, item := range in.Items {
		selectedInt := 0
		if item.Selected {
			selectedInt = 1
		}
		if _, err := tx.ExecContext(
			r.Context(),
			"UPDATE backgrounds SET selected=?, fit=?, pos_x=?, pos_y=?, zoom=? WHERE id=? AND user_id=?",
			selectedInt, item.Fit, item.PosX, item.PosY, item.Zoom, item.ID, u.ID,
		); err != nil {
			log.Print(err)
			fail(w, 500, "保存背景配置失败")
			return
		}
	}
	if err := tx.Commit(); err != nil {
		log.Print(err)
		fail(w, 500, "保存背景配置失败")
		return
	}
	items, err := a.queryUserBackgrounds(r, u.ID, false)
	if err != nil {
		log.Print(err)
		fail(w, 500, "读取更新后的背景列表失败")
		return
	}
	send(w, 200, map[string]any{"items": items})
}

func (a *App) deleteBackground(w http.ResponseWriter, r *http.Request, u User) {
	id := r.PathValue("id")
	if !backgroundIDPattern.MatchString(id) {
		fail(w, 404, "背景图片不存在")
		return
	}
	var storageName string
	err := a.db.QueryRowContext(
		r.Context(),
		"SELECT storage_name FROM backgrounds WHERE id=? AND user_id=?",
		id, u.ID,
	).Scan(&storageName)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "背景图片不存在")
		return
	}
	if err != nil {
		log.Print(err)
		fail(w, 500, "删除背景图片失败")
		return
	}
	res, err := a.db.ExecContext(r.Context(), "DELETE FROM backgrounds WHERE id=? AND user_id=?", id, u.ID)
	if err != nil {
		log.Print(err)
		fail(w, 500, "删除背景图片失败")
		return
	}
	if n, _ := res.RowsAffected(); n == 0 {
		fail(w, 404, "背景图片不存在")
		return
	}
	if filepath.Base(storageName) == storageName {
		if rmErr := os.Remove(filepath.Join(a.userBackgroundDir(u.ID), storageName)); rmErr != nil && !errors.Is(rmErr, os.ErrNotExist) {
			log.Print(rmErr)
		}
	}
	send(w, 200, map[string]bool{"ok": true})
}

func (a *App) serveBackgroundFile(w http.ResponseWriter, r *http.Request, u User) {
	id := r.PathValue("id")
	if !backgroundIDPattern.MatchString(id) {
		fail(w, 404, "背景图片不存在")
		return
	}
	var storageName, mimeType string
	err := a.db.QueryRowContext(
		r.Context(),
		"SELECT storage_name, mime_type FROM backgrounds WHERE id=? AND user_id=?",
		id, u.ID,
	).Scan(&storageName, &mimeType)
	if errors.Is(err, sql.ErrNoRows) {
		fail(w, 404, "背景图片不存在")
		return
	}
	if err != nil {
		log.Print(err)
		fail(w, 500, "读取背景图片失败")
		return
	}
	if filepath.Base(storageName) != storageName {
		fail(w, 404, "背景图片不存在")
		return
	}
	f, err := os.Open(filepath.Join(a.userBackgroundDir(u.ID), storageName))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			fail(w, 404, "背景图片文件不存在")
			return
		}
		log.Print(err)
		fail(w, 500, "打开背景图片失败")
		return
	}
	defer f.Close()
	info, err := f.Stat()
	if err != nil || info.IsDir() {
		fail(w, 404, "背景图片文件不存在")
		return
	}
	w.Header().Set("Content-Type", mimeType)
	w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	w.Header().Set("Content-Disposition", "inline")
	http.ServeContent(w, r, storageName, info.ModTime(), f)
}
