// TimBus VN — PebbleOS watchapp (3-zone glanceable layout, zero rounded corners).
// Supports all 7 Pebble platforms: aplite, basalt, chalk, diorite, emery, flint, gabbro.
// Demo data is hardcoded from a live TimBus capture (15 Dec 2026); the PKJS side is a
// stub (JSReady heartbeat) — real GPS/TimBus plumbing comes next.
//
// Buttons:
//   STOPS:  UP/DOWN choose stop, SELECT open it, BACK exits app, long-SELECT -> locating card
//   BUS:    UP/DOWN cycle buses (pinned bus is still pre-selected on entry),
//           SELECT cycles demo states (live -> stale -> arrived -> no-live -> end),
//           long-SELECT pins/unpins current route as "my bus" (persisted), BACK -> stops
//   START:  SELECT or BACK -> stops
//   END:    SELECT or BACK -> bus
//   any:    long-DOWN toggles light/dark theme
//
// Fonts (canonical Pebble sizes only): Renaissance (14/18/24) + Montserrat Black
// (42 large / 30 small). Each platform bundles and loads only its size class to stay
// safely inside Aplite's 24 KB RAM budget.
#include <pebble.h>
#include <string.h>

#define COL_BLUE       GColorFromHEX(0x0055AA)  // GColorCobaltBlue (7.3:1 with white)
#define COL_DARKACCENT GColorFromHEX(0x55AAFF)  // GColorPictonBlue (~8.5:1 on black)
#define COL_LIGHTGRAY  GColorFromHEX(0xAAAAAA)  // GColorLightGray (9.0:1 on black)
#define COL_DARKGRAY   GColorFromHEX(0x555555)  // GColorDarkGray (7.46:1 on white)
#define PERSIST_PIN_ROUTE 1

#if defined(PBL_PLATFORM_EMERY) || defined(PBL_PLATFORM_GABBRO)
  #define IS_BIG_PLATFORM 1
#else
  #define IS_BIG_PLATFORM 0
#endif

#if defined(PBL_PLATFORM_APLITE) || defined(PBL_PLATFORM_DIORITE) || defined(PBL_PLATFORM_FLINT)
  #define IS_BW_PLATFORM 1
#else
  #define IS_BW_PLATFORM 0
#endif

typedef struct { const char *route, *dest; int min, next2; bool back; } Bus;
typedef struct { const char *area, *dist, *name, *full; Bus buses[6]; int nbus; } Stop;

static const Stop STOPS[] = {
  { "Bach Khoa", "31 m", "64 Giai Phong", "DH Bach Khoa, 64 Giai Phong", {
    { "32",    "Giap Bat",            10, 24, true  },
    { "03A",   "Giap Bat",            13, 0,  true  },
    { "28",    "Nuoc Ngam",           14, 0,  true  },
    { "25",    "Giap Bat",            21, 0,  false },
    { "08BCT", "Dong My",             31, 0,  false } }, 5 },
  { "Bach Khoa", "6 m", "17 Giai Phong", "17 Giai Phong · DH Bach Khoa Ha Noi", {
    { "21A", "Yen Nghia",             9,  0, true },
    { "26",  "SVD Quoc gia",          16, 0, true },
    { "21B", "Yen Nghia",             23, 0, true } }, 3 },
  { "Bach Khoa", "250 m", "Ta Quang Buu", "KTX Bach Khoa, Ta Quang Buu", {
    { "26", "SVD Quoc gia",           7,  0, false },
    { "31", "Giap Bat",               18, 0, false },
    { "23", "Nguyen Cong Tru",        26, 0, false } }, 3 },
  { "Phuong Mai", "320 m", "Benh vien Lao khoa TU", "Benh vien Lao khoa TU, Phuong Mai", {
    { "23", "Nguyen Cong Tru",        6,  0, false },
    { "99", "Hoc vien Nong nghiep",   19, 0, false } }, 2 },
  { "Tran Dai Nghia", "410 m", "Tran Dai Nghia", "DH Kinh te Quoc dan, Tran Dai Nghia", {
    { "31", "Giap Bat",               12, 0, true },
    { "26", "SVD Quoc gia",           21, 0, true } }, 2 },
};
#define NSTOPS ((int)(sizeof(STOPS) / sizeof(STOPS[0])))

typedef enum { SCR_STOPS, SCR_BUS, SCR_START, SCR_END } Screen;
typedef enum { CONN_LIVE, CONN_STALE, CONN_ARRIVED, CONN_NOLIVE } Conn;

static Window *s_window;
static Layer *s_layer;
static Screen s_screen = SCR_STOPS;
static Conn s_conn = CONN_LIVE;
static int s_stopI = 0, s_selStop = 0, s_busI = 0;
static bool s_dark = false;
static bool s_pin_miss_view = false;
static char s_pin[8] = "";
static GTextAttributes *s_round_flow = NULL;

// Platform geometry constants
static int S_topH, S_bandY, S_heroPx, S_bandPx, S_bandSmPx, S_topPx, S_iconW, S_iconH;
static bool S_big = false, S_round = false, S_smallRect = false;

// Fonts (only platform-appropriate fonts are loaded)
static GFont F_topB, F_top, F_meta, F_hero, F_band, F_bandSm, F_rowSel, F_row;
static GFont s_f_sm, s_f_mid, s_f_midb, s_f_lgb, s_f_hero;

static GFont load_res_font(uint32_t res_id) {
  return fonts_load_custom_font(resource_get_handle(res_id));
}

// --- Colour roles (exact Pebble 64-colour palette / 1-bit B&W) ---------------
static GColor col_bg(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorBlack : GColorWhite;
  return s_dark ? GColorBlack : COL_BLUE;
}
static GColor col_fg(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorWhite : GColorBlack;
  return GColorWhite;
}
static GColor col_bandbg(void) {
  return s_dark ? GColorBlack : GColorWhite;
}
static GColor col_bandfg(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorWhite : GColorBlack;
  return s_dark ? COL_LIGHTGRAY : GColorBlack;
}
static GColor col_muted_on_surface(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorWhite : GColorBlack;
  return s_dark ? COL_LIGHTGRAY : COL_DARKGRAY;
}
static GColor col_divider(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorWhite : GColorBlack;
  return s_dark ? COL_DARKGRAY : GColorBlack;
}
static GColor col_accent(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorWhite : GColorBlack;
  return s_dark ? COL_DARKACCENT : COL_BLUE;
}
static GColor col_selbg(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorWhite : GColorBlack;
  return COL_BLUE;
}
static GColor col_selfg(void) {
  if (IS_BW_PLATFORM) return s_dark ? GColorBlack : GColorWhite;
  return GColorWhite;
}

// --- Math & round safe-area helpers ------------------------------------------
static int isqrt_i(int n) {
  if (n <= 0) return 0;
  int x = n;
  int y = (x + 1) / 2;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2;
  }
  return x;
}

// Horizontal inset required for a box spanning y0..y1 to stay inside a circular display.
static int round_inset(int y0, int y1, int size) {
  if (!S_round) return 0;
  int r = size / 2;
  int a = y0 - r; if (a < 0) a = -a;
  int b = y1 - r; if (b < 0) b = -b;
  int d = a > b ? a : b;
  if (d >= r) return r;
  int half = isqrt_i(r * r - d * d);
  return r - half;
}

static GSize text_size(const char *text, GFont font, int max_w) {
  return graphics_text_layout_get_content_size_with_attributes(
      text, font, GRect(0, 0, max_w, 80),
      GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
}

static int text_w(const char *text, GFont font) {
  return text_size(text, font, 1000).w;
}

static void draw_text_line(GContext *ctx, const char *text, GFont font, GRect box,
                           GTextAlignment align, GColor color, GTextAttributes *attr) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, font, box, GTextOverflowModeTrailingEllipsis, align, attr);
}

static void draw_text_wrap(GContext *ctx, const char *text, GFont font, GRect box,
                           GTextAlignment align, GColor color, GTextAttributes *attr) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, font, box, GTextOverflowModeWordWrap, align, attr);
}

// --- Geometric vector primitives (zero rounded corners, zero per-frame alloc) -
// Right-pointing filled chevron/arrow (indicates "toward destination").
static void draw_right_arrow(GContext *ctx, int x, int cy, int size, GColor color) {
  int half = size / 2;
  if (half < 3) half = 3;
  graphics_context_set_fill_color(ctx, color);
  // Crisp pixel-stepped right triangle (avoids heap gpath_create per frame)
  for (int row = -half; row <= half; row++) {
    int abs_r = row < 0 ? -row : row;
    int span = ((half - abs_r) * (size - 1)) / half;
    if (span < 1) span = 1;
    graphics_fill_rect(ctx, GRect(x, cy + row, span, 1), 0, GCornerNone);
  }
}

// Sharp geometric pin glyph (square head with inner cutout + vertical stem).
static void draw_pin_glyph(GContext *ctx, int x, int cy, int size, GColor fg, GColor bg) {
  int head = (size * 2) / 3;
  if (head < 6) head = 6;
  int top = cy - size / 2;
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(x, top, head, head), 0, GCornerNone);
  // inner square cutout
  int hole = head / 3;
  if (hole < 2) hole = 2;
  int hoff = (head - hole) / 2;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, GRect(x + hoff, top + hoff, hole, hole), 0, GCornerNone);
  // stem pointing down
  int stem_w = head >= 8 ? 2 : 1;
  int stem_h = size - head;
  if (stem_h < 3) stem_h = 3;
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(x + (head - stem_w) / 2, top + head, stem_w, stem_h), 0, GCornerNone);
}

// Crisp thick-stroke square-cornered bus icon (zero rounded corners, no stacked circles).
static void draw_bus_icon(GContext *ctx, GRect box, GColor fg, GColor bg) {
  int w = box.size.w, h = box.size.h;
  int sw = w / 10;
  if (sw < 2) sw = 2;
  int wheel_h = sw + 1;
  int wheel_w = sw * 2;
  int body_h = h - wheel_h;

  // Outer solid chassis + inner cutout => crisp uniform stroke width on all PebbleOS SDKs
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(box.origin.x, box.origin.y, w, body_h), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, GRect(box.origin.x + sw, box.origin.y + sw, w - 2 * sw, body_h - 2 * sw), 0, GCornerNone);

  // Two windshield panes
  int inner_x = box.origin.x + sw;
  int inner_w = w - 2 * sw;
  int pad = sw;
  int win_y = box.origin.y + sw + pad;
  int win_h = body_h * 30 / 100;
  int win_gap = sw;
  int win_w = (inner_w - 2 * pad - win_gap) / 2;
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(inner_x + pad, win_y, win_w, win_h), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(inner_x + pad + win_w + win_gap, win_y, win_w, win_h), 0, GCornerNone);

  // Horizontal bumper / belt line
  int belt_y = box.origin.y + body_h * 62 / 100;
  graphics_fill_rect(ctx, GRect(inner_x + pad, belt_y, inner_w - 2 * pad, sw), 0, GCornerNone);

  // Small rectangular headlights inside lower body
  int lamp_s = sw + 1;
  int lamp_y = box.origin.y + body_h - sw - pad - lamp_s;
  if (lamp_y <= belt_y + sw) lamp_y = belt_y + sw + 1;
  graphics_fill_rect(ctx, GRect(inner_x + pad, lamp_y, lamp_s, lamp_s), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(inner_x + inner_w - pad - lamp_s, lamp_y, lamp_s, lamp_s), 0, GCornerNone);

  // Two distinct rectangular tires below chassis
  int wheel_y = box.origin.y + body_h;
  graphics_fill_rect(ctx, GRect(box.origin.x + sw, wheel_y, wheel_w, wheel_h), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(box.origin.x + w - sw - wheel_w, wheel_y, wheel_w, wheel_h), 0, GCornerNone);
}

// Sharp-cornered route/status chip with true vertical centering.
static int draw_chip(GContext *ctx, int x, int y, int h, const char *text, GFont font,
                     int font_px, GColor bg, GColor fg, int pad_x) {
  int tw = text_w(text, font);
  int w = tw + pad_x * 2;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, GRect(x, y, w, h), 0, GCornerNone);
  // Pebble bitmap fonts include top leading (~20% of nominal px); center cap-height visually
  int ty = y + (h - font_px) / 2 - (font_px >= 24 ? 4 : (font_px >= 18 ? 3 : 2));
  draw_text_line(ctx, text, font, GRect(x, ty, w, font_px + 6), GTextAlignmentCenter, fg, NULL);
  return w;
}

static void fmt_hhmm(char *buf, size_t n, time_t t) {
  struct tm *tm = localtime(&t);
  snprintf(buf, n, "%02d:%02d", tm->tm_hour, tm->tm_min);
}

static int find_pin_in_stop(int stop_i) {
  if (!s_pin[0]) return -1;
  const Stop *st = &STOPS[stop_i];
  for (int i = 0; i < st->nbus; i++) {
    if (strcmp(st->buses[i].route, s_pin) == 0) return i;
  }
  return -1;
}

static const Bus *cur_bus(bool *pin_miss) {
  const Stop *st = &STOPS[s_stopI];
  if (s_pin[0] && s_pin_miss_view) {
    *pin_miss = true;
    return &st->buses[0];
  }
  *pin_miss = false;
  return &st->buses[s_busI];
}

// --- Screen 1: Locating / Start (on-demand card, not blocking splash) --------
static void draw_start(GContext *ctx, GRect b) {
  GColor bg = col_bandbg();
  GColor titlec = IS_BW_PLATFORM ? col_fg() : (s_dark ? GColorWhite : GColorBlack);
  GColor subc = col_muted_on_surface();
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int iconW = S_big ? 44 : 34, iconH = S_big ? 50 : 40;
  int titleH = S_bandSmPx * 2 + 8;
  int subH = S_topPx * 2 + 6;
  int totalH = iconH + 8 + titleH + 8 + subH;
  int y = (b.size.h - totalH) / 2;

  draw_bus_icon(ctx, GRect((b.size.w - iconW) / 2, y, iconW, iconH), col_accent(), bg);
  y += iconH + 8;

  int ins1 = round_inset(y, y + titleH, b.size.w) + 8;
  draw_text_wrap(ctx, "Tim diem dung gan nhat", F_bandSm,
                 GRect(ins1, y, b.size.w - 2 * ins1, titleH + 4),
                 GTextAlignmentCenter, titlec, s_round_flow);
  y += titleH + 8;

  char sub[96];
  snprintf(sub, sizeof(sub), "GPS ±8 m · %s", STOPS[s_stopI].name);
  int ins2 = round_inset(y, y + subH, b.size.w) + 10;
  draw_text_wrap(ctx, sub, F_meta,
                 GRect(ins2, y, b.size.w - 2 * ins2, subH + 4),
                 GTextAlignmentCenter, subc, s_round_flow);
}

// --- Screen 4: End of Service ------------------------------------------------
static void draw_end(GContext *ctx, GRect b) {
  GColor bg = col_bg();
  GColor titlec = IS_BW_PLATFORM ? col_fg() : (s_dark ? COL_DARKACCENT : GColorWhite);
  GColor subc = IS_BW_PLATFORM ? col_fg() : GColorWhite;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int iconW = S_big ? 44 : 34, iconH = S_big ? 50 : 40;
  int titleH = S_bandSmPx + 8;
  int subH = S_topPx * 2 + 6;
  int totalH = iconH + 8 + titleH + 8 + subH;
  int y = (b.size.h - totalH) / 2;

  draw_bus_icon(ctx, GRect((b.size.w - iconW) / 2, y, iconW, iconH), titlec, bg);
  y += iconH + 8;

  int ins1 = round_inset(y, y + titleH, b.size.w) + 8;
  draw_text_line(ctx, "Het xe hom nay", F_bandSm,
                 GRect(ins1, y, b.size.w - 2 * ins1, titleH + 4),
                 GTextAlignmentCenter, titlec, s_round_flow);
  y += titleH + 8;

  int ins2 = round_inset(y, y + subH, b.size.w) + 10;
  draw_text_wrap(ctx, "Chuyen dau 05:00 ngay mai", F_top,
                 GRect(ins2, y, b.size.w - 2 * ins2, subH + 4),
                 GTextAlignmentCenter, subc, s_round_flow);
}

// --- Screen 2: Nearest Stops (Name-first hierarchy, round safe-area insets) --
static void draw_stops(GContext *ctx, GRect b) {
  const GColor bgc = col_bandbg();
  const GColor fgc = IS_BW_PLATFORM ? col_fg() : (s_dark ? GColorWhite : GColorBlack);
  const GColor mutc = col_muted_on_surface();
  graphics_context_set_fill_color(ctx, bgc);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  // Top bar: safe-cap two-line on ALL round watches (Gabbro + Chalk), left/right on rect
  if (S_round) {
    int y1 = S_big ? 16 : 12;
    int y2 = S_big ? 36 : 27;
    int ins1 = round_inset(y1 + 3, y1 + S_topPx, b.size.w) + 6;
    int ins2 = round_inset(y2 + 2, y2 + 15, b.size.w) + 6;
    draw_text_line(ctx, "Diem gan", F_topB, GRect(ins1, y1, b.size.w - 2 * ins1, S_topPx + 4),
                   GTextAlignmentCenter, fgc, NULL);
    draw_text_line(ctx, "±8 m · 3s", F_meta, GRect(ins2, y2, b.size.w - 2 * ins2, 18),
                   GTextAlignmentCenter, mutc, NULL);
  } else {
    int pad = S_smallRect ? 4 : 6;
    const char *status = S_smallRect ? "±8m · 3s" : "±8 m · 3s";
    int sw = text_w(status, F_meta) + 4;
    draw_text_line(ctx, "Diem gan", F_topB,
                   GRect(pad, 1, b.size.w - pad * 2 - sw, S_topH),
                   GTextAlignmentLeft, fgc, NULL);
    draw_text_line(ctx, status, F_meta,
                   GRect(b.size.w - pad - sw, S_big ? 4 : 1, sw, S_topH),
                   GTextAlignmentRight, mutc, NULL);
  }

  // Row geometry per platform class
  int listY0, selH, unselH, vis_count;
  if (S_round && S_big) {          // Gabbro 260x260
    listY0 = 58; selH = 58; unselH = 26; vis_count = NSTOPS;
  } else if (S_round) {            // Chalk 180x180 (4-row viewport stays inside safe chord)
    listY0 = 46; selH = 44; unselH = 21; vis_count = 4;
  } else if (S_smallRect) {        // Aplite / Basalt / Diorite / Flint 144x168
    listY0 = 22; selH = 46; unselH = 22; vis_count = NSTOPS;
  } else {                         // Emery 200x228
    listY0 = 28; selH = 62; unselH = 28; vis_count = NSTOPS;
  }

  int start_i = 0;
  if (vis_count < NSTOPS) {
    if (s_selStop >= vis_count) start_i = s_selStop - vis_count + 1;
    if (start_i + vis_count > NSTOPS) start_i = NSTOPS - vis_count;
  }

  int totalH = selH + (vis_count - 1) * unselH;
  int availH = b.size.h - listY0 - (S_round ? (S_big ? 32 : 24) : 4);
  int y = listY0 + (availH > totalH ? (availH - totalH) / 2 : 0);

  int name_px = S_big ? 18 : 14;
  int pad_x = S_smallRect ? 5 : 8;

  for (int vi = 0; vi < vis_count; vi++) {
    int i = start_i + vi;
    const Stop *st = &STOPS[i];
    bool sel = (i == s_selStop);
    int rowH = sel ? selH : unselH;

    // Full-bleed selection bar (sharp corners)
    if (sel) {
      graphics_context_set_fill_color(ctx, col_selbg());
      graphics_fill_rect(ctx, GRect(0, y, b.size.w, rowH), 0, GCornerNone);
    }

    int ins = round_inset(y, y + rowH, b.size.w);
    int lx = ins + pad_x;
    int rx = b.size.w - ins - pad_x;
    int inner_w = rx - lx;

    GColor name_c = sel ? col_selfg() : fgc;
    GColor dist_c = sel ? col_selfg() : mutc;

    // Distance right-aligned (secondary datum), Name left-aligned (primary datum, ellipsized)
    int dist_w = text_w(st->dist, F_meta) + 4;
    int name_w = inner_w - dist_w - 10;
    if (name_w < 24) name_w = 24;

    int line1_y = y + (sel ? (S_big ? 4 : 2) : ((rowH - name_px) / 2 - 2));
    int dist_y = line1_y + (S_big ? 3 : 0);

    draw_text_line(ctx, st->name, sel ? F_rowSel : F_row,
                   GRect(lx, line1_y, name_w, name_px + 5),
                   GTextAlignmentLeft, name_c, NULL);
    draw_text_line(ctx, st->dist, F_meta,
                   GRect(rx - dist_w, dist_y, dist_w, 18),
                   GTextAlignmentRight, dist_c, NULL);

    // Selected row bundles soonest bus (or pinned route if set!)
    if (sel) {
      int pin_idx = find_pin_in_stop(i);
      bool show_pin = (s_pin[0] != 0);
      bool pin_found = (pin_idx >= 0);
      const Bus *nb = pin_found ? &st->buses[pin_idx] : &st->buses[0];
      const char *route_label = show_pin ? s_pin : nb->route;

      int chip_px = S_big ? 18 : 14;
      int chipH = S_big ? 24 : 18;
      int sy = y + (S_big ? 30 : 22);
      int cx = lx;
      int cw = draw_chip(ctx, cx, sy, chipH, route_label, F_rowSel, chip_px,
                         col_selfg(), col_selbg(), S_big ? 6 : 4);
      cx += cw + 5;

      if (show_pin) {
        int pin_s = S_big ? 12 : 9;
        draw_pin_glyph(ctx, cx, sy + chipH / 2, pin_s, col_selfg(), col_selbg());
        cx += (pin_s * 2) / 3 + 5;
      }

      if (show_pin && !pin_found) {
        draw_text_line(ctx, "Khong co", F_meta,
                       GRect(cx, sy + (chipH - 14) / 2 - 2, rx - cx, 18),
                       GTextAlignmentLeft, col_selfg(), NULL);
      } else {
        int arr_s = S_big ? 10 : 8;
        draw_right_arrow(ctx, cx, sy + chipH / 2, arr_s, col_selfg());
        cx += arr_s + 5;

        char mins[16];
        snprintf(mins, sizeof(mins), "%dp", nb->min);
        int mw = text_w(mins, F_rowSel) + 2;
        int my = sy + (chipH - chip_px) / 2 - (S_big ? 3 : 2);
        draw_text_line(ctx, mins, F_rowSel, GRect(cx, my, mw + 4, chip_px + 6),
                       GTextAlignmentLeft, col_selfg(), NULL);

        // On large screens when unpinned and multiple routes serve the stop, show a quiet route preview
        if (S_big && !show_pin && st->nbus > 1) {
          char extra[24];
          if (st->nbus >= 3) snprintf(extra, sizeof(extra), "· %s, %s", st->buses[1].route, st->buses[2].route);
          else snprintf(extra, sizeof(extra), "· %s", st->buses[1].route);
          int ex = cx + mw + 6;
          if (rx - ex >= 36) {
            draw_text_line(ctx, extra, F_meta,
                           GRect(ex, sy + (chipH - 14) / 2 - 2, rx - ex, 18),
                           GTextAlignmentLeft, col_selfg(), NULL);
          }
        }
      }
    }
    y += rowH;
  }
}

// --- Screen 3: Bus Countdown (3 zones: top bar / hero / band) ----------------
static void draw_bus(GContext *ctx, GRect b) {
  bool pinMiss = false;
  const Bus *bus = cur_bus(&pinMiss);
  const Stop *st = &STOPS[s_stopI];
  bool noLive = (s_conn == CONN_NOLIVE) || pinMiss;
  bool arrived = (s_conn == CONN_ARRIVED) && !pinMiss;
  bool stale = (s_conn == CONN_STALE) && !pinMiss;
  bool isPinnedRoute = (s_pin[0] != 0) && (pinMiss || strcmp(bus->route, s_pin) == 0);

  GColor bg = col_bg();
  GColor fg = col_fg();
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  // --- Zone 1: Top bar (stop name + ETA/freshness/status on ALL 7 platforms) -
  char right[24];
  char tbuf[8];
  if (pinMiss) {
    snprintf(right, sizeof(right), "—");
  } else if (stale) {
    snprintf(right, sizeof(right), "Cu 2p");
  } else if (arrived) {
    snprintf(right, sizeof(right), "Bay gio");
  } else if (noLive) {
    snprintf(right, sizeof(right), S_smallRect ? "Chua co" : "Chua co xe");
  } else {
    fmt_hhmm(tbuf, sizeof(tbuf), time(NULL) + bus->min * 60);
    if (S_smallRect) snprintf(right, sizeof(right), "%s", tbuf);
    else snprintf(right, sizeof(right), "Den %s", tbuf);
  }

  if (S_round) {
    // Two centered lines inside the circular safe cap (BOTH Gabbro and Chalk!)
    int y1 = S_big ? 16 : 12;
    int y2 = S_big ? 36 : 27;
    int ins1 = round_inset(y1 + 3, y1 + S_topPx, b.size.w) + 6;
    draw_text_line(ctx, st->name, F_topB, GRect(ins1, y1, b.size.w - 2 * ins1, S_topPx + 4),
                   GTextAlignmentCenter, fg, NULL);
    if (stale) {
      int bh = 16;
      int bw = text_w(right, F_meta) + 10;
      draw_chip(ctx, (b.size.w - bw) / 2, y2 + 1, bh, right, F_meta, 14, fg, bg, 5);
    } else {
      int ins2 = round_inset(y2 + 2, y2 + 15, b.size.w) + 6;
      draw_text_line(ctx, right, F_meta, GRect(ins2, y2, b.size.w - 2 * ins2, 18),
                     GTextAlignmentCenter, fg, NULL);
    }
  } else {
    int pad = S_smallRect ? 4 : 6;
    int rw;
    if (stale) {
      int bh = S_big ? 18 : 16;
      rw = text_w(right, F_meta) + 10;
      draw_chip(ctx, b.size.w - pad - rw, S_big ? 4 : 2, bh, right, F_meta, 14, fg, bg, 5);
    } else {
      rw = text_w(right, F_meta) + 4;
      draw_text_line(ctx, right, F_meta,
                     GRect(b.size.w - pad - rw, S_big ? 4 : 2, rw, S_topH),
                     GTextAlignmentRight, fg, NULL);
    }
    int lw = b.size.w - pad * 2 - rw - 6;
    if (lw < 40) lw = 40;
    draw_text_line(ctx, st->name, F_topB, GRect(pad, 1, lw, S_topH),
                   GTextAlignmentLeft, fg, NULL);
  }

  // --- Zone 2: Hero countdown + crisp bus icon + quiet pagination pips -------
  char num[16];
  if (noLive) num[0] = 0;
  else if (arrived) snprintf(num, sizeof(num), "0p");
  else snprintf(num, sizeof(num), "%dp", bus->min);

  int midY0 = S_topH, midY1 = S_bandY;
  int midCY = (midY0 + midY1) / 2;
  bool showPips = (!pinMiss && st->nbus > 1);
  int pipReserve = showPips ? (S_big ? 8 : 10) : 0;
  int numW = noLive ? (S_heroPx * 5 / 4) : text_w(num, F_hero);
  int gap = S_round ? (S_big ? 18 : 8) : (S_smallRect ? 10 : 18);
  int groupW = numW + gap + S_iconW;
  int gx = (b.size.w - pipReserve - groupW) / 2;

  if (noLive) {
    graphics_context_set_fill_color(ctx, fg);
    graphics_fill_rect(ctx, GRect(gx, midCY - 3, numW, 6), 0, GCornerNone);
  } else {
    int ty = midCY - S_heroPx / 2 - (S_big ? 8 : 6);
    draw_text_line(ctx, num, F_hero, GRect(gx, ty, numW + 12, S_heroPx + 14),
                   GTextAlignmentLeft, fg, NULL);
  }
  draw_bus_icon(ctx, GRect(gx + numW + gap, midCY - S_iconH / 2, S_iconW, S_iconH), fg, bg);

  // Quiet vertical pagination pips along right edge when multiple buses exist
  if (!pinMiss && st->nbus > 1) {
    int n = st->nbus;
    int dot = S_big ? 4 : 3;
    int step = S_big ? 8 : 6;
    int ph = (n - 1) * step + dot;
    int py0 = midCY - ph / 2;
    int pip_x = b.size.w - round_inset(py0, py0 + ph, b.size.w) - dot - (S_round ? 6 : 4);
    for (int i = 0; i < n; i++) {
      int py = py0 + i * step;
      if (i == s_busI) {
        graphics_context_set_fill_color(ctx, fg);
        graphics_fill_rect(ctx, GRect(pip_x, py, dot, dot), 0, GCornerNone);
      } else {
        // Hollow 1px outline square (works cleanly in 1-bit B&W and 64-color)
        graphics_context_set_stroke_color(ctx, fg);
        graphics_draw_rect(ctx, GRect(pip_x, py, dot, dot));
      }
    }
  }

  // --- Zone 3: Band (bus-only, no km, clamped to safe chord) -----------------
  GColor bbg = col_bandbg();
  GColor bfg = col_bandfg();
  graphics_context_set_fill_color(ctx, bbg);
  graphics_fill_rect(ctx, GRect(0, S_bandY, b.size.w, b.size.h - S_bandY), 0, GCornerNone);

  // Restore clear 3-zone boundary when Hero and Band share the same background (B&W / dark)
  if (gcolor_equal(bg, bbg)) {
    int div_ins = round_inset(S_bandY, S_bandY + 2, b.size.w);
    graphics_context_set_fill_color(ctx, col_divider());
    graphics_fill_rect(ctx, GRect(div_ins, S_bandY, b.size.w - 2 * div_ins, 2), 0, GCornerNone);
  }

  int bandH = b.size.h - S_bandY - (S_round ? (S_big ? 16 : 10) : 4);
  int line1H = S_bandPx + 6;
  int line2H = S_big ? 20 : 16;
  bool hasLine2 = pinMiss || stale || (s_conn == CONN_NOLIVE) || arrived || (!noLive && bus->next2 > 0);
  int ruleGap = S_big ? 12 : 9;
  int totalH = line1H + (hasLine2 ? ruleGap + line2H : 0);
  int y1 = S_bandY + (bandH - totalH) / 2;
  if (y1 < S_bandY + 6) y1 = S_bandY + 6;

  const char *route = pinMiss ? s_pin : bus->route;
  const char *dest = pinMiss ? "—" : bus->dest;

  int ins1 = round_inset(y1, y1 + line1H, b.size.w) + (S_smallRect ? 4 : 6);
  int avail_w = b.size.w - 2 * ins1;

  int chip_pad = S_big ? 7 : 5;
  int cw = text_w(route, F_band) + chip_pad * 2;
  int pin_s = S_big ? 14 : 11;
  int pin_w = isPinnedRoute ? ((pin_s * 2) / 3 + 5) : 0;
  int arr_s = S_big ? 12 : 9;
  int gap_c = S_big ? 6 : 5;

  // Step destination font down one canonical rung if needed to avoid truncation
  GFont destF = F_band;
  int destPx = S_bandPx;
  int dw = text_w(dest, destF);
  int fixed_w = cw + gap_c + pin_w + arr_s + gap_c;
  if (fixed_w + dw > avail_w) {
    destF = F_bandSm;
    destPx = S_bandSmPx;
    dw = text_w(dest, destF);
  }
  int max_dw = avail_w - fixed_w;
  if (max_dw < 20) max_dw = 20;
  int shown_dw = dw > max_dw ? max_dw : dw;
  int gw = fixed_w + shown_dw;
  int gx2 = ins1 + (avail_w - gw) / 2;
  if (gx2 < ins1) gx2 = ins1;

  int cx = gx2;
  cx += draw_chip(ctx, cx, y1, line1H, route, F_band, S_bandPx, bfg, bbg, chip_pad);
  cx += gap_c;
  if (isPinnedRoute) {
    draw_pin_glyph(ctx, cx, y1 + line1H / 2, pin_s, bfg, bbg);
    cx += pin_w;
  }
  draw_right_arrow(ctx, cx, y1 + line1H / 2, arr_s, bfg);
  cx += arr_s + gap_c;

  int dy = y1 + (line1H - destPx) / 2 - (destPx >= 24 ? 4 : (destPx >= 18 ? 3 : 2));
  draw_text_line(ctx, dest, destF, GRect(cx, dy, max_dw + 2, destPx + 6),
                 GTextAlignmentLeft, bfg, NULL);

  if (hasLine2) {
    int y2 = y1 + line1H + ruleGap;
    int ins2 = round_inset(y2, y2 + line2H, b.size.w) + (S_smallRect ? 6 : 8);
    int rule_w = (b.size.w - 2 * ins2) * 3 / 4;
    if (rule_w < 40) rule_w = 40;
    graphics_context_set_fill_color(ctx, col_divider());
    graphics_fill_rect(ctx, GRect((b.size.w - rule_w) / 2, y2 - ruleGap / 2, rule_w, 1), 0, GCornerNone);

    int box_w = b.size.w - 2 * ins2;
    if (pinMiss) {
      char msg[40];
      snprintf(msg, sizeof(msg), "Khong co tuyen %s", s_pin);
      draw_text_line(ctx, msg, F_meta, GRect(ins2, y2, box_w, line2H + 4),
                     GTextAlignmentCenter, bfg, NULL);
    } else if (stale) {
      draw_text_line(ctx, "Du lieu 2 phut truoc", F_meta, GRect(ins2, y2, box_w, line2H + 4),
                     GTextAlignmentCenter, col_muted_on_surface(), NULL);
    } else if (s_conn == CONN_NOLIVE) {
      draw_text_line(ctx, S_smallRect ? "Moi ~15p" : "Chua co xe · moi ~15p", F_meta,
                     GRect(ins2, y2, box_w, line2H + 4), GTextAlignmentCenter, bfg, NULL);
    } else if (arrived) {
      draw_text_line(ctx, S_smallRect ? "Xe da den!" : "Xe da den diem dung", F_meta,
                     GRect(ins2, y2, box_w, line2H + 4), GTextAlignmentCenter, bfg, NULL);
    } else {
      const char *lab = "Sau do";
      char mins[12];
      snprintf(mins, sizeof(mins), "%dp", bus->next2);
      GFont subF = S_big ? F_bandSm : F_rowSel;
      int subPx = S_big ? 18 : 14;
      int lw = text_w(lab, F_meta);
      int rw = text_w(route, subF);
      int mw = text_w(mins, subF);
      int a2 = S_big ? 9 : 7;
      int tw = lw + 5 + rw + 4 + a2 + 4 + mw;
      int sx = ins2 + (box_w - tw) / 2;
      if (sx < ins2) sx = ins2;
      int ly = y2 + (S_big ? 2 : 0);
      int vy = y2 + (S_big ? -2 : 0);
      draw_text_line(ctx, lab, F_meta, GRect(sx, ly, lw + 4, line2H + 4), GTextAlignmentLeft, bfg, NULL);
      draw_text_line(ctx, route, subF, GRect(sx + lw + 5, vy, rw + 4, subPx + 6), GTextAlignmentLeft, bfg, NULL);
      draw_right_arrow(ctx, sx + lw + 5 + rw + 4, y2 + line2H / 2 - 1, a2, bfg);
      draw_text_line(ctx, mins, subF, GRect(sx + lw + 5 + rw + 4 + a2 + 4, vy, mw + 4, subPx + 6),
                     GTextAlignmentLeft, bfg, NULL);
    }
  }
}

static void prv_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  switch (s_screen) {
    case SCR_START: draw_start(ctx, b); break;
    case SCR_STOPS: draw_stops(ctx, b); break;
    case SCR_BUS:   draw_bus(ctx, b);   break;
    case SCR_END:   draw_end(ctx, b);   break;
  }
}

static void prv_update(void) {
  if (s_layer) layer_mark_dirty(s_layer);
}

static void prv_minute_tick(struct tm *tick_time, TimeUnits units_changed) {
  (void)tick_time;
  (void)units_changed;
  if (s_screen == SCR_BUS) prv_update();
}

static void rebuild_pin(void) {
  if (persist_exists(PERSIST_PIN_ROUTE)) persist_read_string(PERSIST_PIN_ROUTE, s_pin, sizeof(s_pin));
  else s_pin[0] = 0;
}

static void goto_bus_for_stop(int si) {
  s_stopI = si;
  s_busI = 0;
  s_conn = CONN_LIVE;
  s_pin_miss_view = false;
  if (s_pin[0]) {
    int idx = find_pin_in_stop(si);
    if (idx >= 0) s_busI = idx;
    else s_pin_miss_view = true;
  }
  s_screen = SCR_BUS;
}

static void up_handler(ClickRecognizerRef r, void *ctx) {
  (void)r; (void)ctx;
  if (s_screen == SCR_STOPS) {
    s_selStop = (s_selStop - 1 + NSTOPS) % NSTOPS;
  } else if (s_screen == SCR_BUS) {
    s_pin_miss_view = false;
    int n = STOPS[s_stopI].nbus;
    s_busI = (s_busI - 1 + n) % n;
  }
  prv_update();
}

static void down_handler(ClickRecognizerRef r, void *ctx) {
  (void)r; (void)ctx;
  if (s_screen == SCR_STOPS) {
    s_selStop = (s_selStop + 1) % NSTOPS;
  } else if (s_screen == SCR_BUS) {
    s_pin_miss_view = false;
    int n = STOPS[s_stopI].nbus;
    s_busI = (s_busI + 1) % n;
  }
  prv_update();
}

static void select_handler(ClickRecognizerRef r, void *ctx) {
  (void)r; (void)ctx;
  if (s_screen == SCR_START) {
    s_screen = SCR_STOPS;
  } else if (s_screen == SCR_STOPS) {
    goto_bus_for_stop(s_selStop);
  } else if (s_screen == SCR_BUS) {
    // Demo state cycle: live -> stale -> arrived -> no-live -> end
    if (s_pin_miss_view) { s_pin_miss_view = false; s_conn = CONN_LIVE; }
    else if (s_conn == CONN_LIVE) s_conn = CONN_STALE;
    else if (s_conn == CONN_STALE) s_conn = CONN_ARRIVED;
    else if (s_conn == CONN_ARRIVED) s_conn = CONN_NOLIVE;
    else s_screen = SCR_END;
  } else if (s_screen == SCR_END) {
    s_screen = SCR_BUS;
    s_conn = CONN_LIVE;
  }
  prv_update();
}

static void back_handler(ClickRecognizerRef r, void *ctx) {
  (void)r; (void)ctx;
  if (s_screen == SCR_BUS) {
    s_screen = SCR_STOPS;
    s_selStop = s_stopI;
  } else if (s_screen == SCR_END) {
    s_screen = SCR_BUS;
    s_conn = CONN_LIVE;
  } else if (s_screen == SCR_START) {
    s_screen = SCR_STOPS;
  } else {
    // On root STOPS screen, BACK exits cleanly to PebbleOS launcher
    window_stack_pop(true);
    return;
  }
  prv_update();
}

static void select_long_handler(ClickRecognizerRef r, void *ctx) {
  (void)r; (void)ctx;
  if (s_screen == SCR_BUS) {
    if (s_pin_miss_view) {
      persist_delete(PERSIST_PIN_ROUTE);
      s_pin[0] = 0;
      s_pin_miss_view = false;
    } else {
      const Bus *b = &STOPS[s_stopI].buses[s_busI];
      if (s_pin[0] && strcmp(s_pin, b->route) == 0) {
        persist_delete(PERSIST_PIN_ROUTE);
        s_pin[0] = 0;
      } else {
        snprintf(s_pin, sizeof(s_pin), "%s", b->route);
        persist_write_string(PERSIST_PIN_ROUTE, s_pin);
      }
    }
    vibes_short_pulse();
  } else if (s_screen == SCR_STOPS) {
    s_screen = SCR_START;
  }
  prv_update();
}

static void down_long_handler(ClickRecognizerRef r, void *ctx) {
  (void)r; (void)ctx;
  s_dark = !s_dark;
  prv_update();
}

static void click_config(void *ctx) {
  (void)ctx;
  window_single_click_subscribe(BUTTON_ID_UP, up_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, down_handler);
  window_single_click_subscribe(BUTTON_ID_SELECT, select_handler);
  window_single_click_subscribe(BUTTON_ID_BACK, back_handler);
  window_long_click_subscribe(BUTTON_ID_SELECT, 500, select_long_handler, NULL);
  window_long_click_subscribe(BUTTON_ID_DOWN, 500, down_long_handler, NULL);
}

static void prv_inbox(DictionaryIterator *iter, void *ctx) {
  (void)ctx;
  Tuple *t = dict_find(iter, MESSAGE_KEY_JSReady);
  if (t) APP_LOG(APP_LOG_LEVEL_INFO, "PKJS ready: %d", (int)t->value->int32);
  prv_update();
}

static void prv_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
#if defined(PBL_ROUND)
  S_round = true;
#else
  S_round = false;
#endif
  if (S_round) {
    if (b.size.w >= 260) {
      S_big = true; S_smallRect = false;
      S_topH = 56; S_bandY = 144; S_heroPx = 42; S_bandPx = 24; S_bandSmPx = 18; S_topPx = 18;
      S_iconW = 48; S_iconH = 54;
    } else {
      S_big = false; S_smallRect = false;
      S_topH = 44; S_bandY = 102; S_heroPx = 30; S_bandPx = 18; S_bandSmPx = 14; S_topPx = 14;
      S_iconW = 32; S_iconH = 38;
    }
  } else if (b.size.h < 200) {
    S_big = false; S_smallRect = true;
    S_topH = 22; S_bandY = 86; S_heroPx = 30; S_bandPx = 18; S_bandSmPx = 14; S_topPx = 14;
    S_iconW = 40; S_iconH = 46;
  } else {
    S_big = true; S_smallRect = false;
    S_topH = 26; S_bandY = 128; S_heroPx = 42; S_bandPx = 24; S_bandSmPx = 18; S_topPx = 18;
    S_iconW = 48; S_iconH = 54;
  }

  // Load ONLY the fonts bundled for this platform size class (protects Aplite 24 KB RAM).
  s_f_sm = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_14);
#if IS_BIG_PLATFORM
  s_f_mid  = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_18);
  s_f_midb = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_18_BOLD);
  s_f_lgb  = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_24_BOLD);
  s_f_hero = load_res_font(RESOURCE_ID_FONT_MONTSERRAT_42_BLACK);
  F_meta   = s_f_sm;
  F_top    = s_f_mid;
  F_topB   = s_f_midb;
  F_row    = s_f_mid;
  F_rowSel = s_f_midb;
  F_band   = s_f_lgb;
  F_bandSm = s_f_midb;
  F_hero   = s_f_hero;
#else
  s_f_mid  = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_14_BOLD);
  s_f_midb = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_18_BOLD);
  s_f_lgb  = NULL;
  s_f_hero = load_res_font(RESOURCE_ID_FONT_MONTSERRAT_30_BLACK);
  F_meta   = s_f_sm;
  F_top    = s_f_sm;
  F_topB   = s_f_mid;
  F_row    = s_f_sm;
  F_rowSel = s_f_mid;
  F_band   = s_f_midb;
  F_bandSm = s_f_mid;
  F_hero   = s_f_hero;
#endif

#if defined(PBL_ROUND)
  s_round_flow = graphics_text_attributes_create();
  graphics_text_attributes_enable_screen_text_flow(s_round_flow, 4);
#endif

  s_layer = layer_create(b);
  layer_set_update_proc(s_layer, prv_draw);
  layer_add_child(root, s_layer);
  window_set_click_config_provider(window, click_config);
  prv_update();
}

static void prv_window_unload(Window *window) {
  (void)window;
  layer_destroy(s_layer);
  if (s_round_flow) graphics_text_attributes_destroy(s_round_flow);
  fonts_unload_custom_font(s_f_sm);
  fonts_unload_custom_font(s_f_mid);
  fonts_unload_custom_font(s_f_midb);
  if (s_f_lgb) fonts_unload_custom_font(s_f_lgb);
  fonts_unload_custom_font(s_f_hero);
}

static void prv_init(void) {
  rebuild_pin();
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){
    .load = prv_window_load,
    .unload = prv_window_unload
  });
  window_stack_push(s_window, true);
  app_message_register_inbox_received(prv_inbox);
#if defined(PBL_PLATFORM_APLITE)
  app_message_open(128, 64);
#else
  app_message_open(512, 128);
#endif
  tick_timer_service_subscribe(MINUTE_UNIT, prv_minute_tick);
}

#if !defined(PBL_PLATFORM_APLITE)
static void prv_app_glance_cb(AppGlanceReloadSession *session, size_t limit, void *context) {
  if (limit < 1) return;
  const char *tmpl = (const char *)context;
  const Bus *bus = &STOPS[s_stopI].buses[s_busI];
  time_t expiry = time(NULL) + (bus->min + 1) * 60;
  const AppGlanceSlice slice = {
    .layout = {
      .icon = APP_GLANCE_SLICE_DEFAULT_ICON,
      .subtitle_template_string = tmpl,
    },
    .expiration_time = expiry,
  };
  app_glance_add_slice(session, slice);
}

static void prv_update_app_glance(void) {
  if (s_conn != CONN_LIVE || s_pin_miss_view) return;
  const Stop *st = &STOPS[s_stopI];
  const Bus *bus = &st->buses[s_busI];
  time_t eta = time(NULL) + bus->min * 60;
  char tmpl[64];
  snprintf(tmpl, sizeof(tmpl), "%s > {time_until(%ld):%%M}p · %s",
           bus->route, (long)eta, st->name);
  app_glance_reload(prv_app_glance_cb, tmpl);
}
#endif

static void prv_deinit(void) {
#if !defined(PBL_PLATFORM_APLITE)
  prv_update_app_glance();
#endif
  tick_timer_service_unsubscribe();
  app_message_deregister_callbacks();
  window_destroy(s_window);
}

int main(void) {
  prv_init();
  app_event_loop();
  prv_deinit();
}
