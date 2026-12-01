/*
 * Screensaver Lab player - a tiny Windows screensaver (.scr) that plays content
 * appended to its own file by the Screensaver Lab website (or tools/make_scr.py).
 *
 * Payload layout (appended after the PE):
 *   u32 count
 *   count x { u32 kind (0 = config text, 1 = JPEG image), u32 length, bytes }
 *   footer: "SCRLAB01" u32 payload_offset u32 payload_length          (16 bytes)
 *
 * Config is "key=value" lines (UTF-8). Rendering is OpenGL 1.1 so it also runs on
 * Microsoft's software renderer (VMs, Remote Desktop, no GPU).
 *
 * Build: x86_64-w64-mingw32-gcc -O2 -municode -mwindows player.c -o player.scr \
 *        -lopengl32 -lglu32 -lgdi32 -lole32 -loleaut32 -luuid -lcomctl32
 */
#define WIN32_LEAN_AND_MEAN
#define COBJMACROS
#include <windows.h>
#include <ole2.h>
#include <olectl.h>
#include <GL/gl.h>
#include <GL/glu.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>

#ifndef GL_BGRA_EXT
#define GL_BGRA_EXT 0x80E1
#endif
#define MAXIMG 256
#define MAXMON 16

static FILE *g_log;
static void logf_(const char *fmt, ...) {
  if (!g_log) return; va_list a; va_start(a, fmt); vfprintf(g_log, fmt, a); va_end(a); fputc('\n', g_log); fflush(g_log);
}

/* ------------------------------------------------------------------ config */
typedef struct {
  double seconds, fade, zoom; int kenburns, fill, shuffle;
  float bg[3], bg2[3];
  wchar_t text[512]; int clock, date, clock24; double textsize; float textcolor[3];
  int textpos; /* 0 center, 1 bottom-left, 2 top-left, 3 bounce, 4 bottom-center */
  int shadow; double textspeed; wchar_t font[64]; int bold;
} Config;
static Config C;

static void defaults(void) {
  C.seconds = 7; C.fade = 1.5; C.zoom = 0.12; C.kenburns = 1; C.fill = 1; C.shuffle = 1;
  C.bg[0] = C.bg[1] = C.bg[2] = 0; memcpy(C.bg2, C.bg, sizeof C.bg);
  C.text[0] = 0; C.clock = 0; C.date = 0; C.clock24 = 0; C.textsize = 0.07;
  C.textcolor[0] = C.textcolor[1] = C.textcolor[2] = 1; C.textpos = 1; C.shadow = 1; C.textspeed = 0.12;
  wcscpy(C.font, L"Segoe UI"); C.bold = 1;
}
static void hexcol(const char *v, float *o) {
  unsigned x = 0; if (*v == '#') v++; sscanf(v, "%x", &x);
  o[0] = ((x >> 16) & 255) / 255.f; o[1] = ((x >> 8) & 255) / 255.f; o[2] = (x & 255) / 255.f;
}
static void utf8w(const char *s, wchar_t *o, int n) { MultiByteToWideChar(CP_UTF8, 0, s, -1, o, n); o[n - 1] = 0; }
static void parse_config(char *s) {
  for (char *line = strtok(s, "\n"); line; line = strtok(NULL, "\n")) {
    char *eq = strchr(line, '='); if (!eq) continue; *eq = 0;
    char *k = line, *v = eq + 1; size_t L = strlen(v); if (L && v[L - 1] == '\r') v[L - 1] = 0;
    if (!strcmp(k, "seconds")) C.seconds = atof(v);
    else if (!strcmp(k, "fade")) C.fade = atof(v);
    else if (!strcmp(k, "zoom")) C.zoom = atof(v);
    else if (!strcmp(k, "kenburns")) C.kenburns = atoi(v);
    else if (!strcmp(k, "fit")) C.fill = strcmp(v, "fit") != 0;
    else if (!strcmp(k, "shuffle")) C.shuffle = atoi(v);
    else if (!strcmp(k, "bg")) hexcol(v, C.bg);
    else if (!strcmp(k, "bg2")) hexcol(v, C.bg2);
    else if (!strcmp(k, "text")) { utf8w(v, C.text, 512); for (wchar_t *p = C.text; *p; p++) if (*p == L'\x01') *p = L'\n'; }
    else if (!strcmp(k, "clock")) C.clock = atoi(v);
    else if (!strcmp(k, "date")) C.date = atoi(v);
    else if (!strcmp(k, "clock24")) C.clock24 = atoi(v);
    else if (!strcmp(k, "textsize")) C.textsize = atof(v);
    else if (!strcmp(k, "textcolor")) hexcol(v, C.textcolor);
    else if (!strcmp(k, "textpos")) C.textpos = !strcmp(v, "center") ? 0 : !strcmp(v, "bottom-left") ? 1 : !strcmp(v, "top-left") ? 2 : !strcmp(v, "bounce") ? 3 : 4;
    else if (!strcmp(k, "shadow")) C.shadow = atoi(v);
    else if (!strcmp(k, "textspeed")) C.textspeed = atof(v);
    else if (!strcmp(k, "font")) utf8w(v, C.font, 64);
    else if (!strcmp(k, "bold")) C.bold = atoi(v);
  }
  if (C.seconds < 1) C.seconds = 1;
  if (C.fade < 0) C.fade = 0;
  if (C.fade > C.seconds) C.fade = C.seconds;
  if (C.textsize < 0.01) C.textsize = 0.01;
  if (C.textsize > 0.5) C.textsize = 0.5;
}

/* ------------------------------------------------------------------ payload */
static unsigned char *g_pay; static DWORD g_paylen;
static const unsigned char *img_data[MAXIMG]; static DWORD img_len[MAXIMG]; static int nimg;

static int load_payload(void) {
  wchar_t path[MAX_PATH * 2]; GetModuleFileNameW(NULL, path, MAX_PATH * 2);
  HANDLE f = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_DELETE, NULL, OPEN_EXISTING, 0, NULL);
  if (f == INVALID_HANDLE_VALUE) return 0;
  LARGE_INTEGER sz; GetFileSizeEx(f, &sz);
  unsigned char foot[16]; DWORD got = 0; LARGE_INTEGER pos; pos.QuadPart = sz.QuadPart - 16;
  int ok = 0;
  if (sz.QuadPart > 16 && SetFilePointerEx(f, pos, NULL, FILE_BEGIN) && ReadFile(f, foot, 16, &got, NULL) && got == 16 && !memcmp(foot, "SCRLAB01", 8)) {
    DWORD off, len; memcpy(&off, foot + 8, 4); memcpy(&len, foot + 12, 4);
    if ((LONGLONG)off + len + 16 <= sz.QuadPart && len >= 4 && (g_pay = (unsigned char *)malloc(len))) {
      pos.QuadPart = off;
      if (SetFilePointerEx(f, pos, NULL, FILE_BEGIN) && ReadFile(f, g_pay, len, &got, NULL) && got == len) { g_paylen = len; ok = 1; }
    }
  }
  CloseHandle(f);
  if (!ok) return 0;
  DWORD count, p = 4; memcpy(&count, g_pay, 4);
  for (DWORD i = 0; i < count && p + 8 <= g_paylen; i++) {
    DWORD kind, len; memcpy(&kind, g_pay + p, 4); memcpy(&len, g_pay + p + 4, 4); p += 8;
    if (p + len > g_paylen) break;
    if (kind == 0) { char *s = (char *)malloc(len + 1); memcpy(s, g_pay + p, len); s[len] = 0; parse_config(s); free(s); }
    else if (kind == 1 && nimg < MAXIMG) { img_data[nimg] = g_pay + p; img_len[nimg] = len; nimg++; }
    p += len;
  }
  return 1;
}

/* ------------------------------------------------------------------ images -> textures */
typedef struct { GLuint tex; int w, h; } Tex;
static int maxtex = 1024;
static int pow2(int v) { int p = 1; while (p < v) p <<= 1; return p; }

static Tex load_image(int i) {
  Tex t = {0, 0, 0};
  HGLOBAL hg = GlobalAlloc(GMEM_MOVEABLE, img_len[i]); if (!hg) return t;
  memcpy(GlobalLock(hg), img_data[i], img_len[i]); GlobalUnlock(hg);
  IStream *st = NULL; IPicture *pic = NULL;
  if (CreateStreamOnHGlobal(hg, TRUE, &st) != S_OK) { GlobalFree(hg); return t; }
  if (OleLoadPicture(st, (LONG)img_len[i], FALSE, &IID_IPicture, (void **)&pic) == S_OK) {
    OLE_HANDLE hb = 0; IPicture_get_Handle(pic, &hb);
    BITMAP bm; if (GetObject((HBITMAP)(UINT_PTR)hb, sizeof bm, &bm)) {
      int tw = pow2(bm.bmWidth), th = pow2(bm.bmHeight);
      if (tw > maxtex) tw = maxtex; if (th > maxtex) th = maxtex;
      BITMAPINFO bi; memset(&bi, 0, sizeof bi);
      bi.bmiHeader.biSize = sizeof bi.bmiHeader; bi.bmiHeader.biWidth = tw; bi.bmiHeader.biHeight = th;
      bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32;
      void *bits = NULL; HDC sdc = CreateCompatibleDC(NULL), ddc = CreateCompatibleDC(NULL);
      HBITMAP dib = CreateDIBSection(ddc, &bi, DIB_RGB_COLORS, &bits, NULL, 0);
      if (dib && bits) {
        HGDIOBJ o1 = SelectObject(sdc, (HBITMAP)(UINT_PTR)hb), o2 = SelectObject(ddc, dib);
        SetStretchBltMode(ddc, HALFTONE); SetBrushOrgEx(ddc, 0, 0, NULL);
        StretchBlt(ddc, 0, 0, tw, th, sdc, 0, 0, bm.bmWidth, bm.bmHeight, SRCCOPY);
        GdiFlush();
        unsigned char *px = (unsigned char *)bits; for (int k = 0; k < tw * th; k++) px[k * 4 + 3] = 255;
        glGenTextures(1, &t.tex); glBindTexture(GL_TEXTURE_2D, t.tex);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP);
        gluBuild2DMipmaps(GL_TEXTURE_2D, GL_RGBA, tw, th, GL_BGRA_EXT, GL_UNSIGNED_BYTE, bits);   /* DIB is bottom-up: row 0 = image bottom */
        t.w = bm.bmWidth; t.h = bm.bmHeight;
        SelectObject(sdc, o1); SelectObject(ddc, o2);
      }
      if (dib) DeleteObject(dib);
      DeleteDC(sdc); DeleteDC(ddc);
    }
    IPicture_Release(pic);
  }
  IStream_Release(st);
  return t;
}
static void free_tex(Tex *t) { if (t->tex) glDeleteTextures(1, &t->tex); t->tex = 0; }

/* ------------------------------------------------------------------ text -> texture */
static Tex g_text; static wchar_t g_text_str[640]; static int g_text_px, g_text_tw = 1, g_text_th = 1;

static void text_string(wchar_t *out, int n) {
  out[0] = 0;
  if (C.text[0]) wcsncat(out, C.text, n - 1);
  SYSTEMTIME st; GetLocalTime(&st); wchar_t b[96];
  if (C.clock) {
    if (C.clock24) swprintf(b, 96, L"%02d:%02d", st.wHour, st.wMinute);
    else swprintf(b, 96, L"%d:%02d %ls", st.wHour % 12 ? st.wHour % 12 : 12, st.wMinute, st.wHour < 12 ? L"AM" : L"PM");
    if (out[0]) wcsncat(out, L"\n", n - wcslen(out) - 1);
    wcsncat(out, b, n - wcslen(out) - 1);
  }
  if (C.date) {
    GetDateFormatW(LOCALE_USER_DEFAULT, DATE_LONGDATE, &st, NULL, b, 96);
    if (out[0]) wcsncat(out, L"\n", n - wcslen(out) - 1);
    wcsncat(out, b, n - wcslen(out) - 1);
  }
}
/* render white text into an alpha texture (alpha = coverage).
   px_req = wanted font height on the primary monitor; text wraps at 90% of its width.
   If the texture would exceed GL_MAX_TEXTURE_SIZE (1024 on Microsoft's software GL) it is
   rendered smaller and scaled up when drawn. */
static int g_text_req, g_primary_w = 1920;
static void build_text(int px_req) {
  wchar_t s[640]; text_string(s, 640);
  if (!s[0]) { free_tex(&g_text); g_text_str[0] = 0; return; }
  if (g_text.tex && px_req == g_text_req && !wcscmp(s, g_text_str)) return;
  wcscpy(g_text_str, s); g_text_req = px_req; free_tex(&g_text);
  UINT fmt = DT_NOPREFIX | DT_WORDBREAK | (C.textpos == 0 || C.textpos == 4 ? DT_CENTER : DT_LEFT);
  HDC dc = CreateCompatibleDC(NULL); HFONT f = NULL; HGDIOBJ of = NULL;
  int px = px_req, w = 0, h = 0;
  for (int tries = 0; tries < 12; tries++) {
    if (f) { SelectObject(dc, of); DeleteObject(f); }
    f = CreateFontW(-px, 0, 0, 0, C.bold ? FW_BOLD : FW_NORMAL, 0, 0, 0, DEFAULT_CHARSET, OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, ANTIALIASED_QUALITY, DEFAULT_PITCH, C.font);
    of = SelectObject(dc, f);
    RECT r = {0, 0, (LONG)(g_primary_w * 0.9 * px / px_req), 0};
    DrawTextW(dc, s, -1, &r, fmt | DT_CALCRECT);
    w = r.right + px / 4 + 4; h = r.bottom + 4;
    if (w <= maxtex && h <= maxtex) break;
    px = px * 4 / 5; if (px < 6) { px = 6; break; }
  }
  int tw = pow2(w), th = pow2(h);
  if (tw > maxtex) tw = maxtex; if (th > maxtex) th = maxtex;
  if (w > tw) w = tw; if (h > th) h = th;
  BITMAPINFO bi; memset(&bi, 0, sizeof bi);
  bi.bmiHeader.biSize = sizeof bi.bmiHeader; bi.bmiHeader.biWidth = tw; bi.bmiHeader.biHeight = -th;
  bi.bmiHeader.biPlanes = 1; bi.bmiHeader.biBitCount = 32;
  void *bits; HBITMAP dib = CreateDIBSection(dc, &bi, DIB_RGB_COLORS, &bits, NULL, 0);
  HGDIOBJ ob = SelectObject(dc, dib);
  memset(bits, 0, (size_t)tw * th * 4);
  SetBkMode(dc, TRANSPARENT); SetTextColor(dc, RGB(255, 255, 255));
  RECT dr = {2, 2, w - 2, h - 2};
  DrawTextW(dc, s, -1, &dr, fmt);
  GdiFlush();
  unsigned char *p = (unsigned char *)bits;
  for (int k = 0; k < tw * th; k++) { unsigned char a = p[k * 4 + 1]; p[k * 4] = p[k * 4 + 1] = p[k * 4 + 2] = 255; p[k * 4 + 3] = a; }
  glGenTextures(1, &g_text.tex); glBindTexture(GL_TEXTURE_2D, g_text.tex);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP); glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA, tw, th, 0, GL_BGRA_EXT, GL_UNSIGNED_BYTE, bits);
  g_text.w = w; g_text.h = h; g_text_tw = tw; g_text_th = th; g_text_px = px;
  SelectObject(dc, ob); SelectObject(dc, of); DeleteObject(dib); DeleteObject(f); DeleteDC(dc);
  logf_("text texture %dx%d (font %dpx of %d requested)", w, h, px, px_req);
}

/* ------------------------------------------------------------------ slideshow state */
static int order[MAXIMG], ord_pos = -1;
static Tex cur = {0}, prev = {0};
static int cur_i = -1;
static double slide_start = 0;
static double kb_cur[4], kb_prev[4];   /* zoom0 zoom1 panx pany (pan in -1..1) */
static double frand(void) { return rand() / (double)RAND_MAX; }

static void shuffle_order(int avoid) {
  for (int i = 0; i < nimg; i++) order[i] = i;
  if (C.shuffle && nimg > 1) {
    for (int i = nimg - 1; i > 0; i--) { int j = rand() % (i + 1), t = order[i]; order[i] = order[j]; order[j] = t; }
    if (order[0] == avoid) { int t = order[0]; order[0] = order[nimg - 1]; order[nimg - 1] = t; }
  }
}
static void next_slide(double now) {
  if (!nimg) return;
  if (++ord_pos >= nimg || ord_pos == 0) { shuffle_order(cur_i); ord_pos = 0; }
  free_tex(&prev); prev = cur; memcpy(kb_prev, kb_cur, sizeof kb_cur);
  cur_i = order[ord_pos]; cur = load_image(cur_i);
  int in = frand() < 0.5;
  kb_cur[0] = in ? 1.0 : 1.0 + C.zoom; kb_cur[1] = in ? 1.0 + C.zoom : 1.0;
  kb_cur[2] = frand() * 2 - 1; kb_cur[3] = frand() * 2 - 1;
  slide_start = now;
}

/* draw texture t covering (fill) or fitting the viewport w x h, with ken-burns params at progress k (0..1) */
static void draw_image(Tex *t, double *kb, double k, double alpha, int vw, int vh) {
  if (!t->tex) return;
  double ia = (double)t->w / t->h, va = (double)vw / vh, sx, sy;
  if (C.fill ? ia > va : ia < va) { sy = 1; sx = ia / va; } else { sx = 1; sy = va / ia; }
  double z = C.kenburns ? kb[0] + (kb[1] - kb[0]) * k : 1.0;
  sx *= z; sy *= z;
  double ox = 0, oy = 0;
  if (C.kenburns) { ox = kb[2] * (sx - 1 > 0 ? sx - 1 : 0) * (k - 0.5); oy = kb[3] * (sy - 1 > 0 ? sy - 1 : 0) * (k - 0.5); }
  glEnable(GL_TEXTURE_2D); glBindTexture(GL_TEXTURE_2D, t->tex);
  glColor4f(1, 1, 1, (float)alpha);
  glBegin(GL_QUADS);
  glTexCoord2f(0, 0); glVertex2d(-sx + ox, -sy + oy);
  glTexCoord2f(1, 0); glVertex2d(sx + ox, -sy + oy);
  glTexCoord2f(1, 1); glVertex2d(sx + ox, sy + oy);
  glTexCoord2f(0, 1); glVertex2d(-sx + ox, sy + oy);
  glEnd();
  glDisable(GL_TEXTURE_2D);
}
static double ease(double x) { return x < 0 ? 0 : x > 1 ? 1 : x * x * (3 - 2 * x); }

/* ------------------------------------------------------------------ frame */
static RECT mons[MAXMON]; static int nmon;
static double bx = 0.2, by = 0.7, bdx = 1, bdy = 0.8;   /* bounce state (fraction of free space) */

static BOOL CALLBACK mon_cb(HMONITOR m, HDC d, LPRECT r, LPARAM l) { (void)m; (void)d; (void)l; if (nmon < MAXMON) mons[nmon++] = *r; return TRUE; }

static void draw_scene(int ox, int oy, int vw, int vh, double now, double dt, int mon) {
  glViewport(ox, oy, vw, vh);
  glMatrixMode(GL_PROJECTION); glLoadIdentity(); glOrtho(-1, 1, -1, 1, -1, 1);
  glMatrixMode(GL_MODELVIEW); glLoadIdentity();
  /* background gradient (bg at top, bg2 at bottom) */
  glDisable(GL_TEXTURE_2D);
  glBegin(GL_QUADS);
  glColor3fv(C.bg2); glVertex2f(-1, -1); glVertex2f(1, -1);
  glColor3fv(C.bg); glVertex2f(1, 1); glVertex2f(-1, 1);
  glEnd();
  if (nimg) {
    double life = C.seconds + C.fade, age = now - slide_start;   /* each slide is on screen for seconds + fade */
    if (prev.tex && age < C.fade) {
      draw_image(&prev, kb_prev, (C.seconds + age) / life, 1.0, vw, vh);
      draw_image(&cur, kb_cur, age / life, ease(age / C.fade), vw, vh);
    } else draw_image(&cur, kb_cur, age / life, 1.0, vw, vh);
  }
  if (g_text.tex) {
    double scale = (C.textsize * vh) / g_text_px;          /* texture rendered for the primary size */
    if (g_text.w * scale > vw * 0.92) scale = vw * 0.92 / g_text.w;   /* long text: shrink to fit */
    if (g_text.h * scale > vh * 0.92) scale = vh * 0.92 / g_text.h;
    double tw = g_text.w * scale, th = g_text.h * scale, m = vh * 0.05, x, y;
    switch (C.textpos) {
      case 0: x = (vw - tw) / 2; y = (vh - th) / 2; break;
      case 2: x = m; y = vh - m - th; break;
      case 3: x = bx * (vw - tw); y = by * (vh - th); break;
      case 4: x = (vw - tw) / 2; y = m; break;
      default: x = m; y = m; break;
    }
    if (mon == 0 && C.textpos == 3) {
      double sp = C.textspeed * dt;
      bx += bdx * sp * vh / (vw - tw > 1 ? vw - tw : 1); by += bdy * sp * vh / (vh - th > 1 ? vh - th : 1);
      if (bx < 0) { bx = 0; bdx = 1; } if (bx > 1) { bx = 1; bdx = -1; }
      if (by < 0) { by = 0; bdy = 0.8; } if (by > 1) { by = 1; bdy = -0.8; }
    }
    glMatrixMode(GL_PROJECTION); glLoadIdentity(); glOrtho(0, vw, 0, vh, -1, 1);
    glMatrixMode(GL_MODELVIEW); glLoadIdentity();
    glEnable(GL_TEXTURE_2D); glBindTexture(GL_TEXTURE_2D, g_text.tex);
    double u = (double)g_text.w / g_text_tw, v = (double)g_text.h / g_text_th;
    for (int pass = C.shadow ? 0 : 1; pass < 2; pass++) {
      double o = pass ? 0 : (vh * C.textsize * 0.05 + 1);
      if (pass) glColor4f(C.textcolor[0], C.textcolor[1], C.textcolor[2], 1); else glColor4f(0, 0, 0, 0.55f);
      glBegin(GL_QUADS);   /* text texture is top-down */
      glTexCoord2d(0, v); glVertex2d(x + o, y - o);
      glTexCoord2d(u, v); glVertex2d(x + tw + o, y - o);
      glTexCoord2d(u, 0); glVertex2d(x + tw + o, y + th - o);
      glTexCoord2d(0, 0); glVertex2d(x + o, y + th - o);
      glEnd();
    }
    glDisable(GL_TEXTURE_2D);
  }
}

/* ------------------------------------------------------------------ window / modes */
static enum { M_SAVER, M_PREVIEW } g_mode;
static HWND g_wnd; static HDC g_dc; static HGLRC g_rc;
static POINT g_mouse0; static int g_mouse_set, g_quit;
static LARGE_INTEGER g_freq, g_t0;
static double now_s(void) { LARGE_INTEGER t; QueryPerformanceCounter(&t); return (double)(t.QuadPart - g_t0.QuadPart) / g_freq.QuadPart; }

static LRESULT CALLBACK wndproc(HWND h, UINT m, WPARAM w, LPARAM l) {
  switch (m) {
    case WM_SETCURSOR: if (g_mode == M_SAVER) { SetCursor(NULL); return TRUE; } break;
    case WM_MOUSEMOVE:
      if (g_mode == M_SAVER) {
        POINT p; GetCursorPos(&p);
        if (!g_mouse_set) { g_mouse0 = p; g_mouse_set = 1; }
        else if (abs(p.x - g_mouse0.x) > 6 || abs(p.y - g_mouse0.y) > 6) PostMessage(h, WM_CLOSE, 0, 0);
      }
      break;
    case WM_KEYDOWN: case WM_SYSKEYDOWN: case WM_LBUTTONDOWN: case WM_RBUTTONDOWN: case WM_MBUTTONDOWN:
      if (g_mode == M_SAVER) PostMessage(h, WM_CLOSE, 0, 0);
      break;
    case WM_ACTIVATEAPP: if (g_mode == M_SAVER && !w && now_s() > 1.0) PostMessage(h, WM_CLOSE, 0, 0); break;
    case WM_SYSCOMMAND: if (g_mode == M_SAVER && (w == SC_SCREENSAVE || w == SC_CLOSE)) return 0; break;
    case WM_CLOSE: DestroyWindow(h); return 0;
    case WM_DESTROY: logf_("WM_DESTROY"); g_quit = 1; PostQuitMessage(0); return 0;
    case WM_ERASEBKGND: return 1;
  }
  return DefWindowProcW(h, m, w, l);
}

static int setup_gl(void) {
  PIXELFORMATDESCRIPTOR pfd; memset(&pfd, 0, sizeof pfd);
  pfd.nSize = sizeof pfd; pfd.nVersion = 1; pfd.dwFlags = PFD_DRAW_TO_WINDOW | PFD_SUPPORT_OPENGL | PFD_DOUBLEBUFFER;
  pfd.iPixelType = PFD_TYPE_RGBA; pfd.cColorBits = 32; pfd.iLayerType = PFD_MAIN_PLANE;
  g_dc = GetDC(g_wnd);
  int pf = ChoosePixelFormat(g_dc, &pfd); if (!pf || !SetPixelFormat(g_dc, pf, &pfd)) return 0;
  g_rc = wglCreateContext(g_dc); if (!g_rc || !wglMakeCurrent(g_dc, g_rc)) return 0;
  typedef BOOL (WINAPI *SwapFn)(int); SwapFn sw = (SwapFn)wglGetProcAddress("wglSwapIntervalEXT"); if (sw) sw(1);
  glGetIntegerv(GL_MAX_TEXTURE_SIZE, &maxtex); if (maxtex > 4096) maxtex = 4096; if (maxtex < 256) maxtex = 256;
  glEnable(GL_BLEND); glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
  glDisable(GL_DEPTH_TEST); glDisable(GL_CULL_FACE);
  return 1;
}

static int config_dialog(HWND parent) {
  MessageBoxW(parent,
    L"This screensaver was made with Screensaver Lab.\n\n"
    L"To change its pictures or text, rebuild it at:\nhttps://arihant101.github.io/screensaver-repacker/",
    L"Screensaver Lab", MB_OK | MB_ICONINFORMATION);
  return 0;
}

/* preview watchdog: Screen Saver Settings closes the preview by destroying the host window */
static HWND g_parent;
static DWORD WINAPI watchdog(LPVOID p) {
  (void)p;
  for (;;) { Sleep(200); if (!IsWindow(g_parent)) { logf_("watchdog: host window gone, exiting"); ExitProcess(0); } }
}
static HWND parse_hwnd(const wchar_t *s) { while (*s == L' ' || *s == L':') s++; return (HWND)(UINT_PTR)_wcstoui64(s, NULL, 10); }

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE pi, LPWSTR cmd, int show) {
  (void)pi; (void)show;
  defaults();
  int have = load_payload();
  if (!have) wcscpy(C.text, L"Screensaver Lab player\nNo content yet: build one on the website");
  if (!have) { C.textpos = 3; C.clock = 1; }

  /* command line: /s, /p <hwnd>, /c[:hwnd], no args = configure */
  wchar_t *a = cmd; while (*a == L' ' || *a == L'"') a++;
  wchar_t sw = 0; HWND parent = NULL;
  if (*a == L'/' || *a == L'-') { sw = towlower(a[1]); parent = parse_hwnd(a + 2); }
  { wchar_t lp[MAX_PATH]; if (GetEnvironmentVariableW(L"SCRLAB_LOG", lp, MAX_PATH)) g_log = _wfopen(lp, L"a"); }
  logf_("start args='%ls' payload=%d images=%d", cmd, have, nimg);
  if (sw == L'p' || sw == L'l') { g_mode = M_PREVIEW; if (!parent || !IsWindow(parent)) return 0; g_parent = parent; CreateThread(NULL, 0, watchdog, NULL, 0, NULL); }
  else if (sw == L's') g_mode = M_SAVER;
  else if (sw == L'a') return 0;
  else return config_dialog(sw == L'c' ? parent : NULL);

  if (g_mode == M_SAVER) {   /* only one instance */
    HANDLE mx = CreateMutexW(NULL, TRUE, L"ScreensaverLabPlayerSaver");
    if (GetLastError() == ERROR_ALREADY_EXISTS) return 0; (void)mx;
  }
  OleInitialize(NULL);
  WNDCLASSW wc; memset(&wc, 0, sizeof wc);
  wc.lpfnWndProc = wndproc; wc.hInstance = inst; wc.lpszClassName = L"ScreensaverLabPlayer";
  wc.style = CS_OWNDC | CS_HREDRAW | CS_VREDRAW; wc.hCursor = LoadCursor(NULL, IDC_ARROW);
  wc.hIcon = LoadIconW(inst, MAKEINTRESOURCEW(1));
  RegisterClassW(&wc);

  int vx, vy, vw, vh;
  if (g_mode == M_PREVIEW) {
    RECT r; GetClientRect(parent, &r); vx = 0; vy = 0; vw = r.right; vh = r.bottom;
    g_wnd = CreateWindowExW(0, wc.lpszClassName, L"", WS_CHILD | WS_VISIBLE, 0, 0, vw, vh, parent, NULL, inst, NULL);
    mons[0] = r; nmon = 1;
  } else {
    vx = GetSystemMetrics(SM_XVIRTUALSCREEN); vy = GetSystemMetrics(SM_YVIRTUALSCREEN);
    vw = GetSystemMetrics(SM_CXVIRTUALSCREEN); vh = GetSystemMetrics(SM_CYVIRTUALSCREEN);
    g_wnd = CreateWindowExW(WS_EX_TOPMOST | WS_EX_TOOLWINDOW, wc.lpszClassName, L"Screensaver Lab", WS_POPUP | WS_VISIBLE, vx, vy, vw, vh, NULL, NULL, inst, NULL);
    EnumDisplayMonitors(NULL, NULL, mon_cb, 0);
    if (!nmon) { mons[0].left = vx; mons[0].top = vy; mons[0].right = vx + vw; mons[0].bottom = vy + vh; nmon = 1; }
  }
  if (!g_wnd || !setup_gl()) { logf_("window/GL setup failed (err %lu)", GetLastError()); return 1; }
  logf_("GL: %s / %s, max texture %d", (const char *)glGetString(GL_VENDOR), (const char *)glGetString(GL_RENDERER), maxtex);
  if (g_mode == M_SAVER) { SetForegroundWindow(g_wnd); SetFocus(g_wnd); ShowCursor(FALSE); }

  QueryPerformanceFrequency(&g_freq); QueryPerformanceCounter(&g_t0);
  srand((unsigned)(GetTickCount() ^ GetCurrentProcessId()));
  double last = 0; next_slide(0);
  MSG msg;
  while (!g_quit) {
    while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) { if (msg.message == WM_QUIT) g_quit = 1; TranslateMessage(&msg); DispatchMessageW(&msg); }
    if (g_quit) break;
    if (g_mode == M_PREVIEW && !IsWindow(parent)) { logf_("loop: host gone"); break; }
    double t = now_s(), dt = t - last; last = t; if (dt > 0.1) dt = 0.1;
    if (nimg && t - slide_start >= C.seconds) next_slide(t);
    RECT cr; GetClientRect(g_wnd, &cr);
    int primary_h = mons[0].bottom - mons[0].top; g_primary_w = mons[0].right - mons[0].left;
    build_text((int)(C.textsize * primary_h + 0.5) < 6 ? 6 : (int)(C.textsize * primary_h + 0.5));
    glViewport(0, 0, cr.right, cr.bottom); glClearColor(0, 0, 0, 1); glClear(GL_COLOR_BUFFER_BIT);
    for (int i = 0; i < nmon; i++) {   /* one view per monitor, GL origin is bottom-left */
      int mx = mons[i].left - (g_mode == M_PREVIEW ? 0 : vx), my = mons[i].top - (g_mode == M_PREVIEW ? 0 : vy);
      int mw = mons[i].right - mons[i].left, mh = mons[i].bottom - mons[i].top;
      glEnable(GL_SCISSOR_TEST); glScissor(mx, cr.bottom - my - mh, mw, mh);
      draw_scene(mx, cr.bottom - my - mh, mw, mh, t, dt, i);
      glDisable(GL_SCISSOR_TEST);
    }
    SwapBuffers(g_dc);
    if (g_mode == M_PREVIEW) Sleep(30);
  }
  logf_("loop ended, cleaning up");
  if (g_mode == M_SAVER) ShowCursor(TRUE);
  wglMakeCurrent(NULL, NULL); if (g_rc) wglDeleteContext(g_rc);
  logf_("exit");
  ExitProcess(0);   /* don't wait on driver/COM threads */
}
