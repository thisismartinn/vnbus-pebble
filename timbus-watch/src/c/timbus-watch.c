// TimBus VN — demo watchapp (PebbleOpenNav-style 3-zone layout).
// Demo data is hardcoded from a live TimBus capture (15 Dec 2026); the PKJS side is a
// stub (JSReady heartbeat) — real GPS/TimBus plumbing comes next. Buttons:
//   START:  SELECT -> stops (also auto-advances after ~2 s)
//   STOPS:  UP/DOWN choose stop, SELECT open it
//   BUS:    UP/DOWN cycle buses, SELECT cycles demo state (live/arrived/no-live),
//           long-SELECT pins/unpins current route as "my bus" (persisted), BACK -> stops
//   END:    SELECT -> bus screen
//   any:    long-DOWN toggles light/dark theme, BACK goes back one step
// Fonts (Pebble guideline sizes only): Renaissance for all text (14/18/24 cuts,
// bundled in resources/fonts) and Montserrat Black for the hero minutes
// (42 large / 30 small — the Gotham/Bitham hero slot). No system fonts.
#include <pebble.h>

#define COL_BLUE GColorFromHEX(0x0055AA)
#define COL_BRIGHTBLUE GColorFromHEX(0x5555AA)
#define COL_GRAY GColorFromHEX(0xAAAAAA)
#define PERSIST_PIN_ROUTE 1

typedef struct { const char *route, *dest, *km; int min, next2; bool back; } Bus;
typedef struct { const char *area, *dist, *name, *full; Bus buses[6]; int nbus; } Stop;

static const Stop STOPS[] = {
  { "Bach Khoa", "31 m", "64 Giai Phong", "DH Bach Khoa, 64 Giai Phong", {
    { "32",  "Giap Bat",        "4,4 km", 10, 24, false },
    { "03A", "Giap Bat",        "3,2 km", 13, 0,  false },
    { "28",  "Nuoc Ngam",       "8,4 km", 14, 0,  false },
    { "25",  "Giap Bat",        "9,6 km", 21, 0,  false },
    { "41",  "Giap Bat",        "6,2 km", 31, 0,  false } }, 5 },
  { "Bach Khoa", "6 m", "17 Giai Phong", "17 Giai Phong · DH Bach Khoa Ha Noi", {
    { "21A", "Yen Nghia", "", 9, 0, true },
    { "26",  "SVD Quoc gia", "3,2 km", 16, 0, true },
    { "21B", "Yen Nghia", "", 23, 0, true } }, 3 },
  { "Bach Khoa", "250 m", "Ta Quang Buu", "KTX Bach Khoa, Ta Quang Buu", {
    { "26", "SVD Quoc gia", "", 7, 0, false },
    { "31", "Giap Bat", "", 18, 0, false },
    { "23", "Nguyen Cong Tru", "", 26, 0, false } }, 3 },
  { "Phuong Mai", "320 m", "Phuong Mai", "Benh vien Lao Khoa TU, Phuong Mai", {
    { "23", "Nguyen Cong Tru", "", 6, 0, false },
    { "99", "Hoc vien Nong nghiep", "", 19, 0, false } }, 2 },
  { "Tran Dai Nghia", "410 m", "Tran Dai Nghia", "DH Kinh te Quoc dan, Tran Dai Nghia", {
    { "31", "Giap Bat", "", 12, 0, true },
    { "26", "SVD Quoc gia", "", 21, 0, true } }, 2 },
};
#define NSTOPS ((int)(sizeof(STOPS) / sizeof(STOPS[0])))

typedef enum { SCR_START, SCR_STOPS, SCR_BUS, SCR_END } Screen;
typedef enum { CONN_LIVE, CONN_ARRIVED, CONN_NOLIVE } Conn;

static Window *s_window;
static Layer *s_layer;
static AppTimer *s_timer;
static Screen s_screen = SCR_START;
static Conn s_conn = CONN_LIVE;
static int s_stopI = 0, s_selStop = 0, s_busI = 0, s_startSecs = 0;
static bool s_dark = false;
static char s_pin[8] = "";
static GTextAttributes *s_band_flow = NULL;

static int S_topH, S_bandY, S_heroPx, S_bandPx, S_topPx, S_iconW, S_iconH;
static bool S_big = false, S_round = false, S_smallRect = false;
static GFont F_topB, F_top, F_hero, F_band, F_bandSm, F_unit, F_distSel, F_dist, F_nameSel, F_name;
static GFont s_f14, s_f14b, s_f18, s_f18b, s_f24b, s_m30, s_m42;
static GFont load_res_font(uint32_t res_id) { return fonts_load_custom_font(resource_get_handle(res_id)); }

static bool is_bw(void) {
#if defined(PBL_PLATFORM_APLITE) || defined(PBL_PLATFORM_DIORITE) || defined(PBL_PLATFORM_FLINT)
  return true;
#else
  return false;
#endif
}
static GColor col_bg(void)     { return is_bw() ? (s_dark ? GColorBlack : GColorWhite) : (s_dark ? GColorBlack : COL_BLUE); }
static GColor col_fg(void)     { return is_bw() ? (s_dark ? GColorWhite : GColorBlack) : GColorWhite; }
static GColor col_bandbg(void) { return is_bw() ? (s_dark ? GColorBlack : GColorWhite) : (s_dark ? GColorBlack : GColorWhite); }
static GColor col_bandfg(void) {
  if (is_bw()) return s_dark ? GColorWhite : GColorBlack;
  return s_dark ? COL_GRAY : GColorBlack;
}
static GColor col_accent(void) {
  if (is_bw()) return s_dark ? GColorWhite : GColorBlack;
  return s_dark ? COL_BRIGHTBLUE : COL_BLUE;
}
static GColor col_selbg(void) {
  if (is_bw()) return s_dark ? GColorWhite : GColorBlack;
  return COL_BLUE;
}
static GColor col_selfg(void) {
  if (is_bw()) return s_dark ? GColorBlack : GColorWhite;
  return GColorWhite;
}

static void draw_text(GContext *ctx, const char *text, GFont font, GRect box, GTextAlignment align, GColor color, GTextAttributes *attr) {
  graphics_context_set_text_color(ctx, color);
  graphics_draw_text(ctx, text, font, box, GTextOverflowModeWordWrap, align, attr);
}
static int text_w(GContext *ctx, const char *text, GFont font) {
  (void)ctx;
  return graphics_text_layout_get_content_size_with_attributes(text, font, GRect(0, 0, 1000, 60),
      GTextOverflowModeWordWrap, GTextAlignmentLeft, NULL).w;
}
static void draw_tri(GContext *ctx, GPoint c, int size, bool up, GColor color) {
  GPoint pts[3];
  if (up) { pts[0] = GPoint(0, -size/2); pts[1] = GPoint(-size/2, size/2); pts[2] = GPoint(size/2, size/2); }
  else    { pts[0] = GPoint(0, size/2); pts[1] = GPoint(-size/2, -size/2); pts[2] = GPoint(size/2, -size/2); }
  GPathInfo info = { .num_points = 3, .points = pts };
  GPath *path = gpath_create(&info);
  gpath_move_to(path, c);
  graphics_context_set_fill_color(ctx, color);
  gpath_draw_filled(ctx, path);
  gpath_destroy(path);
}
static void draw_bus_icon(GContext *ctx, GRect box, GColor color) {
  int w = box.size.w, h = box.size.h, sw = w / 12;
  if (sw < 2) sw = 2;
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_fill_color(ctx, color);
  GRect body = GRect(box.origin.x + sw, box.origin.y + sw, w - 2*sw, h - 2*sw);
  graphics_draw_round_rect(ctx, body, (w < h ? w : h) / 6);
  int winY = body.origin.y + sw * 2, winH = body.size.h / 4, winW = (body.size.w - 3*sw) / 2;
  graphics_fill_rect(ctx, GRect(body.origin.x + sw, winY, winW, winH), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(body.origin.x + 2*sw + winW, winY, winW, winH), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(body.origin.x + sw, body.origin.y + body.size.h * 2 / 3, body.size.w - 2*sw, sw), 0, GCornerNone);
  int cy = body.origin.y + body.size.h - sw * 2;
  graphics_fill_circle(ctx, GPoint(body.origin.x + sw * 2, cy), sw);
  graphics_fill_circle(ctx, GPoint(body.origin.x + body.size.w - sw * 2, cy), sw);
  graphics_fill_circle(ctx, GPoint(body.origin.x + sw * 2, box.origin.y + h - 2), sw);
  graphics_fill_circle(ctx, GPoint(body.origin.x + body.size.w - sw * 2, box.origin.y + h - 2), sw);
}
static int draw_chip(GContext *ctx, int x, int y, int h, const char *text, GFont font, GColor bg, GColor fg) {
  int w = text_w(ctx, text, font) + 12;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, GRect(x, y, w, h), 0, GCornerNone);
  draw_text(ctx, text, font, GRect(x, y - 2, w, h + 4), GTextAlignmentCenter, fg, NULL);
  return w;
}
static void fmt_hhmm(char *buf, size_t n, time_t t) {
  struct tm *tm = localtime(&t);
  snprintf(buf, n, "%02d:%02d", tm->tm_hour, tm->tm_min);
}

static const Bus *cur_bus(bool *pin_miss) {
  const Stop *st = &STOPS[s_stopI];
  *pin_miss = false;
  if (s_pin[0]) {
    for (int i = 0; i < st->nbus; i++) if (strcmp(st->buses[i].route, s_pin) == 0) return &st->buses[i];
    *pin_miss = true;
  }
  return &st->buses[s_busI];
}

static void draw_start(GContext *ctx, GRect b) {
  GColor bg = is_bw() ? col_bg() : (s_dark ? GColorBlack : GColorWhite);
  GColor titlec = s_dark ? GColorWhite : GColorBlack;
  GColor subc = titlec;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  int iconW = S_big ? 44 : 36, iconH = S_big ? 52 : 42;
  int titleH = S_bandPx * 2 + 8, subH = S_topPx * 2 + 4;
  int totalH = iconH + 2 + titleH + 10 + subH;
  int y = (b.size.h - totalH) / 2;
  draw_bus_icon(ctx, GRect((b.size.w - iconW) / 2, y, iconW, iconH), col_accent());
  y += iconH + 2;
  draw_text(ctx, "Tim diem dung gan nhat", S_big ? F_band : F_distSel, GRect(10, y, b.size.w - 20, titleH + 6), GTextAlignmentCenter, titlec, NULL);
  y += titleH + 10;
  char sub[96];
  snprintf(sub, sizeof(sub), "GPS ±8 m · %s", STOPS[s_stopI].full);
  draw_text(ctx, sub, F_top, GRect(10, y, b.size.w - 20, subH + 6), GTextAlignmentCenter, subc, NULL);
}

static void draw_end(GContext *ctx, GRect b) {
  GColor bg = is_bw() ? col_bg() : (s_dark ? GColorBlack : COL_BLUE);
  GColor titlec = is_bw() ? col_fg() : (s_dark ? COL_BRIGHTBLUE : GColorWhite);
  GColor subc = is_bw() ? col_fg() : (s_dark ? GColorWhite : GColorWhite);
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  int iconW = S_big ? 44 : 36, iconH = S_big ? 52 : 42;
  int y = (b.size.h - (iconH + 2 + S_bandPx + 10 + S_topPx * 2)) / 2;
  draw_bus_icon(ctx, GRect((b.size.w - iconW) / 2, y, iconW, iconH), titlec);
  y += iconH + 2;
  draw_text(ctx, "Het xe hom nay", S_big ? F_band : F_distSel, GRect(10, y, b.size.w - 20, S_bandPx + 6), GTextAlignmentCenter, titlec, NULL);
  y += S_bandPx + 10;
  draw_text(ctx, "Chuyen dau 05:00 ngay mai", F_top, GRect(10, y, b.size.w - 20, S_topPx * 2 + 6), GTextAlignmentCenter, subc, NULL);
}

static void draw_stops(GContext *ctx, GRect b) {
  const GColor bgc = is_bw() ? col_bg() : (s_dark ? GColorBlack : GColorWhite);
  const GColor fgc = is_bw() ? col_fg() : (s_dark ? GColorWhite : GColorBlack);
  graphics_context_set_fill_color(ctx, bgc);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  draw_text(ctx, "Diem gan", F_topB, GRect(4, 2, b.size.w / 2, S_topH), GTextAlignmentLeft, fgc, NULL);
  draw_text(ctx, "GPS ±8 m", F_top, GRect(b.size.w / 2, 2, b.size.w / 2 - 4, S_topH), GTextAlignmentRight, fgc, NULL);
  int listY0 = S_topH, listH = b.size.h - S_topH;
  int namePx = S_big ? 18 : 14, soonPx = S_big ? 18 : 14;
  int unselH = namePx + 10, selH = namePx + soonPx + 26;
  int totalH = selH + (NSTOPS - 1) * unselH;
  if (S_smallRect) { unselH = 24; selH = 46; totalH = selH + (NSTOPS - 1) * unselH; }
  int y = listY0 + (listH - totalH) / 2;
  if (y < listY0) y = listY0;
  for (int i = 0; i < NSTOPS; i++) {
    const Stop *st = &STOPS[i];
    bool sel = (i == s_selStop);
    int rowH = sel ? selH : unselH;
    if (sel) {
      graphics_context_set_fill_color(ctx, col_selbg());
      graphics_fill_rect(ctx, GRect(0, y, b.size.w, rowH), 0, GCornerNone);
    }
    GColor tc = sel ? col_selfg() : fgc;
    int xOff = S_round ? 18 : 6;
    GFont distF = sel ? (S_big ? F_distSel : F_nameSel) : (S_big ? F_dist : F_top);
    GFont nameF = sel ? (S_big ? F_topB : F_nameSel) : (S_big ? F_name : F_top);
    if (S_smallRect) {
      // centred single line: marker + distance + name
      int dw = text_w(ctx, st->dist, sel ? F_nameSel : F_top);
      int nw = text_w(ctx, st->name, nameF);
      int gw = dw + nw + 12 + (sel ? 18 : 0);
      int sx = (b.size.w - gw) / 2;
      draw_text(ctx, st->dist, sel ? F_nameSel : F_top, GRect(sx, y + 2, dw + 8, 20), GTextAlignmentLeft, tc, NULL);
      draw_text(ctx, st->name, nameF, GRect(sx + dw + 12, y + 2, b.size.w - sx - dw - 14, 20), GTextAlignmentLeft, tc, NULL);
    } else {
      draw_text(ctx, st->dist, distF, GRect(xOff + 20, y + 4, 64, S_big ? 26 : 20), GTextAlignmentLeft, tc, NULL);
      draw_text(ctx, st->name, nameF, GRect(xOff + 86, y + 5, b.size.w - xOff - 92, namePx + 6), GTextAlignmentLeft, tc, NULL);
    }
    if (sel) {
      const Bus *nb = &st->buses[0];
      int chipH = soonPx + 6;
      int sx;
      if (S_smallRect) {
        int cw0 = text_w(ctx, nb->route, F_nameSel) + 10;
        int mw = text_w(ctx, "10p", F_nameSel);
        sx = (b.size.w - (cw0 + 8 + soonPx + 8 + mw)) / 2;
      } else {
        sx = xOff + 86;
      }
      int sy = y + (S_smallRect ? 24 : namePx + 16);
      int cx = draw_chip(ctx, sx, sy, chipH, nb->route, F_nameSel, col_selfg(), col_selbg());
      draw_tri(ctx, GPoint(sx + cx + 6 + soonPx / 2, sy + chipH / 2), soonPx, !nb->back, col_selfg());
      char mins[16]; snprintf(mins, sizeof(mins), "%dp", nb->min);
      draw_text(ctx, mins, F_nameSel, GRect(sx + cx + 12 + soonPx, sy, 60, chipH + 4), GTextAlignmentLeft, col_selfg(), NULL);
      if (sel) {
        // redraw marker as a right-pointing triangle at the row's first line
        graphics_context_set_fill_color(ctx, col_selbg());
        graphics_fill_rect(ctx, GRect(xOff, y + 8, 12, 14), 0, GCornerNone);
        if (!S_smallRect) {
          GPoint pts[3] = { {0, -6}, {0, 6}, {8, 0} };
          GPathInfo info = { .num_points = 3, .points = pts };
          GPath *path = gpath_create(&info); gpath_move_to(path, GPoint(xOff + 3, y + 16));
          graphics_context_set_fill_color(ctx, col_selfg()); gpath_draw_filled(ctx, path); gpath_destroy(path);
        }
      }
    }
    y += rowH;
  }
}

static void draw_bus(GContext *ctx, GRect b) {
  bool pinMiss = false;
  const Bus *bus = cur_bus(&pinMiss);
  const Stop *st = &STOPS[s_stopI];
  bool noLive = (s_conn == CONN_NOLIVE) || pinMiss;
  bool arrived = (s_conn == CONN_ARRIVED) && !pinMiss;
  graphics_context_set_fill_color(ctx, col_bg());
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  // top bar
  char right[32];
  char tbuf[8];
  if (noLive && !pinMiss && s_conn == CONN_NOLIVE) { fmt_hhmm(tbuf, sizeof(tbuf), time(NULL)); snprintf(right, sizeof(right), "%s", tbuf); }
  else if (pinMiss) { fmt_hhmm(tbuf, sizeof(tbuf), time(NULL)); snprintf(right, sizeof(right), "%s", tbuf); }
  else if (arrived) { fmt_hhmm(tbuf, sizeof(tbuf), time(NULL)); snprintf(right, sizeof(right), "%s", tbuf); }
  else { fmt_hhmm(tbuf, sizeof(tbuf), time(NULL) + bus->min * 60); snprintf(right, sizeof(right), "Den %s", tbuf); }
  if (S_round && S_big) {
    draw_text(ctx, st->area, F_topB, GRect(0, 2, b.size.w, 20), GTextAlignmentCenter, col_fg(), NULL);
    draw_text(ctx, right, F_top, GRect(0, 23, b.size.w, 20), GTextAlignmentCenter, col_fg(), NULL);
  } else {
    draw_text(ctx, st->area, F_topB, GRect(4, 2, b.size.w / 2, S_topH), GTextAlignmentLeft, col_fg(), NULL);
    if (!S_smallRect) draw_text(ctx, right, F_top, GRect(b.size.w / 2, 2, b.size.w / 2 - 4, S_topH), GTextAlignmentRight, col_fg(), NULL);
  }
  // hero: minutes + unit + bus icon, centred as a group
  char num[16];
  if (noLive) { num[0] = 0; }
  else if (arrived) { snprintf(num, sizeof(num), "0"); }
  else { snprintf(num, sizeof(num), "%dp", bus->min); }
  int midY0 = S_topH, midY1 = S_bandY;
  int midCY = (midY0 + midY1) / 2;
  int numW = noLive ? S_heroPx * 3 / 2 : text_w(ctx, num, F_hero);
  int gap = S_round ? 14 : 20;
  int groupW = numW + gap + S_iconW;
  int gx = (b.size.w - groupW) / 2;
  if (noLive) { graphics_context_set_fill_color(ctx, col_fg()); graphics_fill_rect(ctx, GRect(gx, midCY - 3, numW, 6), 0, GCornerNone); }
  else draw_text(ctx, num, F_hero, GRect(gx, midCY - S_heroPx / 2 - 4, numW + 20, S_heroPx + 10), GTextAlignmentLeft, col_fg(), NULL);
  draw_bus_icon(ctx, GRect(gx + numW + gap, midCY - S_iconH / 2, S_iconW, S_iconH), col_fg());
  // band
  graphics_context_set_fill_color(ctx, col_bandbg());
  graphics_fill_rect(ctx, GRect(0, S_bandY, b.size.w, b.size.h - S_bandY), 0, GCornerNone);
  GColor bfg = col_bandfg(), bbg = col_bandbg();
  int bandH = b.size.h - S_bandY;
  int line1H = S_bandPx + 10;
  int line2H = S_big ? 22 : 18;
  bool hasLine2 = pinMiss || s_conn == CONN_NOLIVE || arrived || (!noLive && bus->next2 > 0);
  int totalH = line1H + (hasLine2 ? 10 + line2H : 0);
  int y1 = S_bandY + (bandH - totalH) / 2;
  const char *route = pinMiss ? "32" : bus->route;
  const char *dest = pinMiss ? "Giap Bat" : bus->dest;
  bool back = pinMiss ? false : bus->back;
  int chipH = line1H;
  const char *kmStr = (!pinMiss && !noLive && !arrived && bus->km[0] && !S_smallRect) ? bus->km : NULL;
  int cw = text_w(ctx, route, F_band) + 14;
  int dw2 = text_w(ctx, dest, F_band);
  int kmPx = S_big ? 18 : 14;
  int kmW = kmStr ? text_w(ctx, kmStr, F_bandSm) : 0;
  int arrowS = S_bandPx;
  int gw = cw + 8 + arrowS + 8 + dw2 + (kmStr ? 10 + kmW : 0);
  int gx2 = (b.size.w - gw) / 2;
  int chipw = draw_chip(ctx, gx2, y1, chipH, route, F_band, bfg, bbg);
  (void)chipw;
  draw_tri(ctx, GPoint(gx2 + cw + 8 + arrowS / 2, y1 + chipH / 2), arrowS, !back, bfg);
  draw_text(ctx, dest, F_band, GRect(gx2 + cw + 16 + arrowS, y1 + 2, dw2 + 12, chipH + 4), GTextAlignmentLeft, bfg, s_band_flow);
  if (kmStr) draw_text(ctx, kmStr, F_bandSm, GRect(gx2 + cw + 22 + arrowS + dw2, y1 + 2 + (S_bandPx - kmPx), kmW + 10, chipH + 4), GTextAlignmentLeft, bfg, s_band_flow);
  if (hasLine2) {
    int y2 = y1 + line1H + 10;
    graphics_context_set_fill_color(ctx, bfg);
    graphics_fill_rect(ctx, GRect(b.size.w / 5, y2 - 5, b.size.w * 3 / 5, 2), 0, GCornerNone);
    if (pinMiss) {
      draw_text(ctx, "Khong co xe 32", F_bandSm, GRect(0, y2, b.size.w, line2H + 4), GTextAlignmentCenter, bfg, NULL);
    } else if (s_conn == CONN_NOLIVE) {
      draw_text(ctx, "Chua co xe · moi ~15p", F_bandSm, GRect(0, y2, b.size.w, line2H + 4), GTextAlignmentCenter, bfg, NULL);
    } else if (arrived) {
      draw_text(ctx, "Vua den diem dung!", F_bandSm, GRect(0, y2, b.size.w, line2H + 4), GTextAlignmentCenter, bfg, NULL);
    } else {
      char lab[24]; snprintf(lab, sizeof(lab), "Sau do");
      char mins[16]; snprintf(mins, sizeof(mins), "%dp", bus->next2);
      int lw = text_w(ctx, lab, F_top), rw = text_w(ctx, route, F_bandSm), mw = text_w(ctx, mins, F_bandSm);
      int triS = S_big ? 14 : 11;
      int tw = lw + 8 + rw + 6 + triS + 6 + mw;
      int sx = (b.size.w - tw) / 2;
      draw_text(ctx, lab, F_top, GRect(sx, y2 + 3, lw + 8, line2H + 4), GTextAlignmentLeft, bfg, NULL);
      draw_text(ctx, route, F_bandSm, GRect(sx + lw + 8, y2 + 2, rw + 8, line2H + 4), GTextAlignmentLeft, bfg, NULL);
      draw_tri(ctx, GPoint(sx + lw + 14 + rw + triS / 2, y2 + line2H / 2), triS, !back, bfg);
      draw_text(ctx, mins, F_bandSm, GRect(sx + lw + 20 + rw + triS, y2 + 2, mw + 8, line2H + 4), GTextAlignmentLeft, bfg, NULL);
    }
  }
}

static void prv_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  switch (s_screen) {
    case SCR_START: draw_start(ctx, b); break;
    case SCR_STOPS: draw_stops(ctx, b); break;
    case SCR_BUS: draw_bus(ctx, b); break;
    case SCR_END: draw_end(ctx, b); break;
  }
}
static void prv_update(void) { if (s_layer) layer_mark_dirty(s_layer); }

static void prv_tick(void *data) {
  s_timer = NULL;
  if (s_screen == SCR_START && ++s_startSecs >= 6) s_screen = SCR_STOPS;
  prv_update();
  s_timer = app_timer_register(1000, prv_tick, NULL);
}

static void rebuild_pin(void) {
  if (persist_exists(PERSIST_PIN_ROUTE)) persist_read_string(PERSIST_PIN_ROUTE, s_pin, sizeof(s_pin));
  else s_pin[0] = 0;
}
static void goto_bus_for_stop(int si) {
  s_stopI = si; s_busI = 0; s_conn = CONN_LIVE;
  if (s_pin[0]) {
    for (int i = 0; i < STOPS[si].nbus; i++)
      if (strcmp(STOPS[si].buses[i].route, s_pin) == 0) { s_busI = i; break; }
  }
  s_screen = SCR_BUS;
}
static void up_handler(ClickRecognizerRef r, void *ctx) {
  if (s_screen == SCR_STOPS) s_selStop = (s_selStop - 1 + NSTOPS) % NSTOPS;
  else if (s_screen == SCR_BUS && !s_pin[0]) { int n = STOPS[s_stopI].nbus; s_busI = (s_busI - 1 + n) % n; }
  prv_update();
}
static void down_handler(ClickRecognizerRef r, void *ctx) {
  if (s_screen == SCR_STOPS) s_selStop = (s_selStop + 1) % NSTOPS;
  else if (s_screen == SCR_BUS && !s_pin[0]) { int n = STOPS[s_stopI].nbus; s_busI = (s_busI + 1) % n; }
  prv_update();
}
static void select_handler(ClickRecognizerRef r, void *ctx) {
  if (s_screen == SCR_START) s_screen = SCR_STOPS;
  else if (s_screen == SCR_STOPS) goto_bus_for_stop(s_selStop);
  else if (s_screen == SCR_BUS) {
    // Demo state cycle (real app: these states arrive from the phone)
    if (s_conn == CONN_LIVE) s_conn = CONN_ARRIVED;
    else if (s_conn == CONN_ARRIVED) s_conn = CONN_NOLIVE;
    else s_screen = SCR_END;
  } else if (s_screen == SCR_END) { s_screen = SCR_BUS; s_conn = CONN_LIVE; }
  prv_update();
}
static void back_handler(ClickRecognizerRef r, void *ctx) {
  if (s_screen == SCR_BUS) { s_screen = SCR_STOPS; s_selStop = s_stopI; }
  else if (s_screen == SCR_STOPS) s_screen = SCR_START;
  else if (s_screen == SCR_END) { s_screen = SCR_BUS; s_conn = CONN_LIVE; }
  prv_update();
}
static void select_long_handler(ClickRecognizerRef r, void *ctx) {
  if (s_screen == SCR_BUS) {
    const Bus *b = &STOPS[s_stopI].buses[s_busI];
    if (s_pin[0] && strcmp(s_pin, b->route) == 0) { persist_delete(PERSIST_PIN_ROUTE); s_pin[0] = 0; }
    else { snprintf(s_pin, sizeof(s_pin), "%s", b->route); persist_write_string(PERSIST_PIN_ROUTE, s_pin); }
    vibes_short_pulse();
  } else if (s_screen == SCR_STOPS) {
    s_screen = SCR_START;
  }
  prv_update();
}
static void down_long_handler(ClickRecognizerRef r, void *ctx) {
  s_dark = !s_dark;
  prv_update();
}
static void click_config(void *ctx) {
  window_single_click_subscribe(BUTTON_ID_UP, up_handler);
  window_single_click_subscribe(BUTTON_ID_DOWN, down_handler);
  window_single_click_subscribe(BUTTON_ID_SELECT, select_handler);
  window_single_click_subscribe(BUTTON_ID_BACK, back_handler);
  window_long_click_subscribe(BUTTON_ID_SELECT, 500, select_long_handler, NULL);
  window_long_click_subscribe(BUTTON_ID_DOWN, 500, down_long_handler, NULL);
}

static void prv_inbox(DictionaryIterator *iter, void *ctx) {
  Tuple *t = dict_find(iter, MESSAGE_KEY_JSReady);
  if (t) APP_LOG(APP_LOG_LEVEL_INFO, "PKJS ready: %d", (int)t->value->int32);
  prv_update();
}
static void prv_window_load(Window *window) {
  Layer *root = window_get_root_layer(window);
  GRect b = layer_get_bounds(root);
#if defined(PBL_ROUND)
  S_round = PBL_ROUND;
#else
  S_round = false;
#endif
  if (S_round) {
    if (b.size.w >= 260) { S_big = true;  S_topH = 45; S_bandY = 140; S_heroPx = 42; S_bandPx = 24; S_topPx = 18; S_iconW = 48; S_iconH = 56; }
    else               { S_big = false; S_topH = 31; S_bandY = 96;  S_heroPx = 30; S_bandPx = 18; S_topPx = 14; S_iconW = 33; S_iconH = 39; }
  } else if (b.size.h < 200) {
    S_big = false; S_smallRect = true; S_topH = 20; S_bandY = 85; S_heroPx = 30; S_bandPx = 18; S_topPx = 14; S_iconW = 44; S_iconH = 52;
  } else {
    S_big = true; S_topH = 24; S_bandY = 128; S_heroPx = 42; S_bandPx = 24; S_topPx = 18; S_iconW = 48; S_iconH = 56;
  }
  // Renaissance (text, canonical Pebble sizes 14/18/24) + Montserrat Black
  // (hero minutes, 42 large / 30 small). Loaded once; F_* are aliases.
  s_f14  = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_14);
  s_f14b = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_14_BOLD);
  s_f18  = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_18);
  s_f18b = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_18_BOLD);
  s_f24b = load_res_font(RESOURCE_ID_FONT_RENAISSANCE_24_BOLD);
  s_m42  = load_res_font(RESOURCE_ID_FONT_MONTSERRAT_42_BLACK);
  s_m30  = load_res_font(RESOURCE_ID_FONT_MONTSERRAT_30_BLACK);
  F_topB = S_big ? s_f18b : s_f14b;
  F_top  = S_big ? s_f18  : s_f14;
  F_hero = S_big ? s_m42  : s_m30;
  F_band = S_big ? s_f24b : s_f18b;
  F_bandSm = S_big ? s_f18b : s_f14b;
  F_unit = F_band;
  F_distSel = F_band;
  F_dist = S_big ? s_f18b : s_f14b;
  F_nameSel = F_topB;
  F_name = F_top;
#ifdef PBL_ROUND
  if (S_big) { s_band_flow = graphics_text_attributes_create(); graphics_text_attributes_enable_screen_text_flow(s_band_flow, 4); }
#endif
  s_layer = layer_create(b);
  layer_set_update_proc(s_layer, prv_draw);
  layer_add_child(root, s_layer);
  window_set_click_config_provider(window, click_config);
  prv_update();
}
static void prv_window_unload(Window *window) {
  layer_destroy(s_layer);
  if (s_band_flow) graphics_text_attributes_destroy(s_band_flow);
  fonts_unload_custom_font(s_f14);
  fonts_unload_custom_font(s_f14b);
  fonts_unload_custom_font(s_f18);
  fonts_unload_custom_font(s_f18b);
  fonts_unload_custom_font(s_f24b);
  fonts_unload_custom_font(s_m30);
  fonts_unload_custom_font(s_m42);
}
static void prv_init(void) {
  rebuild_pin();
  s_window = window_create();
  window_set_window_handlers(s_window, (WindowHandlers){ .load = prv_window_load, .unload = prv_window_unload });
  window_stack_push(s_window, true);
  app_message_register_inbox_received(prv_inbox);
  app_message_open(512, 128);
  s_timer = app_timer_register(1000, prv_tick, NULL);
}
static void prv_deinit(void) {
  if (s_timer) app_timer_cancel(s_timer);
  app_message_deregister_callbacks();
  window_destroy(s_window);
}
int main(void) { prv_init(); app_event_loop(); prv_deinit(); }
