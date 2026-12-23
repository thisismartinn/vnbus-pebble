#include "hanoibus.h"
#include <string.h>

#if defined(PBL_ROUND)
// Integer square root for round-screen circular chord insets
static int16_t isqrt_i32(int32_t n) {
  if (n <= 0) return 0;
  int32_t x = n;
  int32_t y = (x + 1) / 2;
  while (y < x) {
    x = y;
    y = (x + n / x) / 2;
  }
  return (int16_t)x;
}
#endif

int16_t hb_round_inset(int16_t y, GRect bounds) {
#if defined(PBL_ROUND)
  int16_t r = bounds.size.w / 2;
  int16_t dy = y - (bounds.size.h / 2);
  if (dy < 0) dy = -dy;
  if (dy >= r) return r - 8;
  int16_t half_chord = isqrt_i32((int32_t)r * r - (int32_t)dy * dy);
  int16_t inset = r - half_chord + 8;
  return inset < 12 ? 12 : inset;
#else
  (void)y;
  (void)bounds;
  return 0;
#endif
}

void hb_draw_arrow(GContext *ctx, GPoint origin, int16_t size, bool down, GColor color) {
  graphics_context_set_fill_color(ctx, color);
  GPoint pts[3];
  if (down) {
    pts[0] = GPoint(origin.x, origin.y);
    pts[1] = GPoint(origin.x + size, origin.y);
    pts[2] = GPoint(origin.x + size / 2, origin.y + size - 1);
  } else {
    pts[0] = GPoint(origin.x, origin.y + size - 1);
    pts[1] = GPoint(origin.x + size / 2, origin.y);
    pts[2] = GPoint(origin.x + size, origin.y + size - 1);
  }
  GPathInfo info = { .num_points = 3, .points = pts };
  GPath *p = gpath_create(&info);
  if (p) {
    gpath_draw_filled(ctx, p);
    gpath_destroy(p);
  }
}

// Stop lane marker: plain up/down triangle. The dir byte carries bit0 = legacy down flag and bits1-4 =
// compass octant+1 of the travel direction at the stop (0=N..7=NW, 0 = unknown). With a bearing the
// octant is folded to up (NW,N,NE,E) or down (SE,S,SW,W), so two stops facing each other across a road
// always get one up and one down, whatever route serves them. Unknown bearing -> legacy flag.
bool hb_stop_dir_is_down(uint8_t dir) {
  uint8_t br = (dir >> 1) & 0x0F;
  if (br >= 1 && br <= 8) {
    uint8_t oct = br - 1;
    return !(oct == 7 || oct <= 2);
  }
  return (dir & 1) != 0;
}

void hb_draw_stop_dir(GContext *ctx, GPoint origin, int16_t size, uint8_t dir, GColor color) {
  bool down = hb_stop_dir_is_down(dir);
  hb_draw_arrow(ctx, GPoint(origin.x - 1, origin.y - 1), size + 2, down, color);
}

static bool s_chip_ring = false;
void hb_chip_ring(bool ring) { s_chip_ring = ring; }

void hb_draw_both_arrows(GContext *ctx, GPoint origin, GColor color) {
  int16_t sz = hb_is_large() ? 11 : 9;
  int16_t gap = hb_is_large() ? 13 : 11;
  hb_draw_arrow(ctx, GPoint(origin.x, origin.y), sz, false, color);
  hb_draw_arrow(ctx, GPoint(origin.x, origin.y + gap), sz, true, color);
}

// Option A — Stacked opposite-road ⇄ icon (16x14 large / 12x12 small), pixel-crisp & zero-heap
void hb_draw_opposite_icon(GContext *ctx, GPoint o, GColor color) {
  static const uint8_t s_opp_rects[][4] = {
#if PBL_DISPLAY_WIDTH >= 200
    // Top right-pointing arrow (16x14)
    { 0, 2, 14, 3 }, { 14, 3, 1, 1 }, { 10, 0, 2, 1 }, { 10, 1, 3, 1 }, { 10, 5, 3, 1 }, { 10, 6, 2, 1 },
    // Bottom left-pointing arrow
    { 2, 9, 14, 3 }, { 1, 10, 1, 1 }, { 4, 7, 2, 1 }, { 3, 8, 3, 1 }, { 3, 12, 3, 1 }, { 4, 13, 2, 1 }
#else
    // Top right-pointing arrow (12x12)
    { 0, 2, 12, 2 }, { 7, 0, 2, 1 }, { 8, 1, 3, 1 }, { 8, 4, 3, 1 }, { 7, 5, 2, 1 },
    // Bottom left-pointing arrow
    { 0, 8, 12, 2 }, { 3, 6, 2, 1 }, { 1, 7, 3, 1 }, { 1, 10, 3, 1 }, { 3, 11, 2, 1 }
#endif
  };
  graphics_context_set_fill_color(ctx, color);
  for (size_t i = 0; i < sizeof(s_opp_rects) / sizeof(s_opp_rects[0]); i++) {
    graphics_fill_rect(ctx, GRect(o.x + s_opp_rects[i][0], o.y + s_opp_rects[i][1],
                                  s_opp_rects[i][2], s_opp_rects[i][3]), 0, GCornerNone);
  }
}

// Exact 10x12 pixel-sharp bus icon traced from HanoiBus asterix/light track1
void hb_draw_mini_bus(GContext *ctx, GPoint o, GColor color) {
  static const uint8_t s_bus_rects[][4] = {
    { 0, 0, 10, 1 }, { 0, 10, 10, 1 }, { 0, 0, 1, 11 }, { 9, 0, 1, 11 },
    { 2, 2, 2, 3 },  { 5, 2, 3, 3 },   { 2, 7, 6, 1 },  { 2, 8, 1, 1 },
    { 7, 8, 1, 1 },  { 1, 11, 2, 1 },  { 7, 11, 2, 1 }
  };
  graphics_context_set_fill_color(ctx, color);
  for (size_t i = 0; i < sizeof(s_bus_rects) / sizeof(s_bus_rects[0]); i++) {
    graphics_fill_rect(ctx, GRect(o.x + s_bus_rects[i][0], o.y + s_bus_rects[i][1],
                                  s_bus_rects[i][2], s_bus_rects[i][3]), 0, GCornerNone);
  }
}

// Sharp 90-degree front-view bus icon for error / nobus screens
void hb_draw_hero_bus(GContext *ctx, GPoint center, GColor fg, GColor bg, bool alert_badge) {
  int16_t w = hb_is_large() ? 58 : 38;
  int16_t h = hb_is_large() ? 56 : 36;
  int16_t t = hb_is_large() ? 5 : 3;
  int16_t x = center.x - w / 2;
  int16_t y = center.y - h / 2;

  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(x, y, w, h), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, GRect(x + t, y + t, w - 2 * t, h - 2 * t), 0, GCornerNone);

  // Split windows
  int16_t win_w = (w - 5 * t) / 2;
  int16_t win_h = (h * 32) / 100;
  graphics_context_set_fill_color(ctx, fg);
  graphics_fill_rect(ctx, GRect(x + 2 * t, y + 2 * t, win_w, win_h), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(x + 3 * t + win_w, y + 2 * t, win_w, win_h), 0, GCornerNone);

  // Lower bumper bar + headlights
  int16_t grill_y = y + (h * 64) / 100;
  graphics_fill_rect(ctx, GRect(x + 2 * t, grill_y, w - 4 * t, t), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(x + 2 * t, grill_y + t + 3, t, t), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(x + w - 3 * t, grill_y + t + 3, t, t), 0, GCornerNone);

  // Wheels
  graphics_fill_rect(ctx, GRect(x + t, y + h, t * 2, t + 2), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(x + w - 3 * t, y + h, t * 2, t + 2), 0, GCornerNone);

  if (alert_badge) {
    int16_t bw = hb_is_large() ? 22 : 15;
    int16_t bx = x + w - bw / 2 - 2;
    int16_t by = y - 5;
    graphics_context_set_fill_color(ctx, fg);
    graphics_fill_rect(ctx, GRect(bx, by, bw, bw), 0, GCornerNone);
    graphics_context_set_text_color(ctx, bg);
    GFont af = hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold;
    graphics_draw_text(ctx, "!", af, GRect(bx, by - (hb_is_large() ? 2 : 2), bw, bw + 4),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  }
}

// Official pebble-dev/iconography icons/25px_Search.svg (octagonal chamfered lens + handle + glint)
void hb_draw_search_icon(GContext *ctx, GPoint center, int16_t radius, GColor color) {
#ifdef PBL_PLATFORM_APLITE
  int16_t lr = radius;
  GPoint lc = GPoint(center.x - lr / 3, center.y - lr / 3);
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, radius >= 10 ? 3 : 2);
  graphics_draw_circle(ctx, lc, lr);
  int16_t d = (lr * 7) / 10;
  graphics_draw_line(ctx, GPoint(lc.x + d, lc.y + d),
                     GPoint(lc.x + d + (radius >= 10 ? 11 : 5), lc.y + d + (radius >= 10 ? 11 : 5)));
}
#else
  bool hero = (radius >= 10);
  int16_t sz = hero ? (hb_is_large() ? 58 : 40) : (hb_is_large() ? 18 : 14);
  int16_t sw = hero ? (hb_is_large() ? 4 : 3) : 2;
  int16_t ox = center.x - sz / 2;
  int16_t oy = center.y - sz / 2;
  #define SX(v) (ox + ((v) * sz) / 25)
  #define SY(v) (oy + ((v) * sz) / 25)

  // Octagonal lens: (3,14)->(3,7)->(7,3)->(14,3)->(18,7)->(18,14)->(14,18)->(7,18)
  GPoint lens[8] = {
    GPoint(SX(3),  SY(14)),
    GPoint(SX(3),  SY(7)),
    GPoint(SX(7),  SY(3)),
    GPoint(SX(14), SY(3)),
    GPoint(SX(18), SY(7)),
    GPoint(SX(18), SY(14)),
    GPoint(SX(14), SY(18)),
    GPoint(SX(7),  SY(18))
  };
  GPathInfo li = { .num_points = 8, .points = lens };
  GPath *pl = gpath_create(&li);
  if (pl) {
    if (hero) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      gpath_draw_filled(ctx, pl);
    }
    graphics_context_set_stroke_color(ctx, color);
    graphics_context_set_stroke_width(ctx, sw);
    gpath_draw_outline(ctx, pl);
    gpath_destroy(pl);
  }

  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, sw);
  // Diagonal handle: (16,16)->(22,22)
  graphics_draw_line(ctx, GPoint(SX(16), SY(16)), GPoint(SX(22), SY(22)));

  if (hero) {
    // Official top-left lens glint: (6,8)->(8,6)->(11,6)
    graphics_draw_line(ctx, GPoint(SX(6), SY(8)), GPoint(SX(8), SY(6)));
    graphics_draw_line(ctx, GPoint(SX(8), SY(6)), GPoint(SX(11), SY(6)));
    // Official Pebble iconography accents: baseline (3,22)->(15,22) & spark (19,3)->(22,3)
    graphics_draw_line(ctx, GPoint(SX(3), SY(22)), GPoint(SX(15), SY(22)));
    graphics_draw_line(ctx, GPoint(SX(19), SY(3)), GPoint(SX(22), SY(3)));
  }

  #undef SX
  #undef SY
}
#endif

// PebbleOS graphics_draw_rect() always draws 1px regardless of stroke_width; use 4 filled edges for crisp thick strokes
static void draw_thick_rect(GContext *ctx, GRect r, int16_t t, GColor color) {
  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, GRect(r.origin.x, r.origin.y, r.size.w, t), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(r.origin.x, r.origin.y + r.size.h - t, r.size.w, t), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(r.origin.x, r.origin.y, t, r.size.h), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(r.origin.x + r.size.w - t, r.origin.y, t, r.size.h), 0, GCornerNone);
}

// Branching-routes icon for start/saved/checking
void hb_draw_checking_icon(GContext *ctx, GPoint center, GColor color) {
  int16_t sw = hb_is_large() ? 3 : 2;
  int16_t ns = hb_is_large() ? 14 : 10;
  int16_t dx = hb_is_large() ? 22 : 16;
  int16_t dy = hb_is_large() ? 16 : 11;
  GRect left = GRect(center.x - dx, center.y - ns / 2, ns, ns);
  GRect top  = GRect(center.x + dx - ns, center.y - dy - ns / 2, ns, ns);
  GRect bot  = GRect(center.x + dx - ns, center.y + dy - ns / 2, ns, ns);
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, sw);
  graphics_draw_line(ctx, GPoint(left.origin.x + ns, center.y), GPoint(top.origin.x, center.y - dy));
  graphics_draw_line(ctx, GPoint(left.origin.x + ns, center.y), GPoint(bot.origin.x, center.y + dy));
  draw_thick_rect(ctx, left, sw, color);
  draw_thick_rect(ctx, top, sw, color);
  draw_thick_rect(ctx, bot, sw, color);
}

// Official PebbleOS Generic_pin two-tier waving flag (from pebble-dev/iconography Pebble_50x50_Generic_pin.svg)
void hb_draw_flag_icon(GContext *ctx, GPoint center, GColor color, bool mini) {
  if (mini) {
    graphics_context_set_fill_color(ctx, color);
    if (hb_is_large()) {
      graphics_fill_rect(ctx, GRect(center.x - 6, center.y - 7, 2, 15), 0, GCornerNone);
      GPoint pts[5] = {
        GPoint(center.x - 4, center.y - 7),
        GPoint(center.x + 8, center.y - 7),
        GPoint(center.x + 4, center.y - 2),
        GPoint(center.x + 8, center.y + 3),
        GPoint(center.x - 4, center.y + 3)
      };
      GPathInfo pi = { .num_points = 5, .points = pts };
      GPath *p = gpath_create(&pi);
      if (p) { gpath_draw_filled(ctx, p); gpath_destroy(p); }
    } else {
      graphics_fill_rect(ctx, GRect(center.x - 4, center.y - 5, 2, 11), 0, GCornerNone);
      GPoint pts[5] = {
        GPoint(center.x - 2, center.y - 5),
        GPoint(center.x + 6, center.y - 5),
        GPoint(center.x + 3, center.y - 1),
        GPoint(center.x + 6, center.y + 2),
        GPoint(center.x - 2, center.y + 2)
      };
      GPathInfo pi = { .num_points = 5, .points = pts };
      GPath *p = gpath_create(&pi);
      if (p) { gpath_draw_filled(ctx, p); gpath_destroy(p); }
    }
    return;
  }

  // Large/small result-window flag scaled from 50x50 canonical Pebble Generic_pin
#ifdef PBL_PLATFORM_APLITE
  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, GRect(center.x - 16, center.y - 18, 3, 36), 0, GCornerNone);
  draw_thick_rect(ctx, GRect(center.x - 13, center.y - 17, 28, 16), 3, color);
}
#else
  int16_t sz = hb_is_large() ? 58 : 42;
  int16_t sw = hb_is_large() ? 4 : 3;
  int16_t ox = center.x - sz / 2;
  int16_t oy = center.y - sz / 2;
  #define PX(v) (ox + ((v) * sz) / 50)
  #define PY(v) (oy + ((v) * sz) / 50)

  // 1. Upper banner (white fill + crisp stroke)
  GPoint upper[4] = {
    GPoint(PX(8),  PY(7)),
    GPoint(PX(30), PY(7)),
    GPoint(PX(30), PY(25)),
    GPoint(PX(8),  PY(25))
  };
  GPathInfo ui = { .num_points = 4, .points = upper };
  GPath *pu = gpath_create(&ui);
  if (pu) {
    graphics_context_set_fill_color(ctx, GColorWhite);
    gpath_draw_filled(ctx, pu);
    graphics_context_set_stroke_color(ctx, color);
    graphics_context_set_stroke_width(ctx, sw);
    gpath_draw_outline(ctx, pu);
    gpath_destroy(pu);
  }

  // 2. Lower swallowtail pennant overlapping cleanly
  GPoint lower[5] = {
    GPoint(PX(22), PY(16)),
    GPoint(PX(44), PY(16)),
    GPoint(PX(36), PY(25)),
    GPoint(PX(44), PY(34)),
    GPoint(PX(22), PY(34))
  };
  GPathInfo li = { .num_points = 5, .points = lower };
  GPath *pl = gpath_create(&li);
  if (pl) {
    graphics_context_set_fill_color(ctx, GColorWhite);
    gpath_draw_filled(ctx, pl);
    graphics_context_set_stroke_color(ctx, color);
    graphics_context_set_stroke_width(ctx, sw);
    gpath_draw_outline(ctx, pl);
    gpath_destroy(pl);
  }

  // 3. Fold shadow diagonal + flagpole
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, sw > 2 ? sw - 1 : 2);
  graphics_draw_line(ctx, GPoint(PX(22), PY(16)), GPoint(PX(30), PY(7)));
  graphics_context_set_stroke_width(ctx, sw);
  graphics_draw_line(ctx, GPoint(PX(8), PY(4)), GPoint(PX(8), PY(47)));

  #undef PX
  #undef PY
}
#endif

// Official pebble-dev/iconography 25px_Floppy_disk_generic.svg (chamfered top-right corner, shutter, label)
void hb_draw_save_icon(GContext *ctx, GPoint center, GColor color, bool mini) {
#ifdef PBL_PLATFORM_APLITE
  int16_t sz = mini ? 12 : 38;
  int16_t t = mini ? 1 : 3;
  int16_t ox = center.x - sz / 2;
  int16_t oy = center.y - sz / 2;
  draw_thick_rect(ctx, GRect(ox + 2, oy + 2, sz - 4, sz - 4), t, color);
  graphics_context_set_fill_color(ctx, color);
  graphics_fill_rect(ctx, GRect(ox + sz / 4, oy + 2, sz / 2, sz / 4), 0, GCornerNone);
  draw_thick_rect(ctx, GRect(ox + 4, oy + sz / 2 + 1, sz - 8, sz / 2 - 3), t, color);
}
#else
  int16_t sz = mini ? (hb_is_large() ? 16 : 12) : (hb_is_large() ? 58 : 42);
  int16_t sw = mini ? (hb_is_large() ? 2 : 1) : (hb_is_large() ? 4 : 3);
  int16_t ox = center.x - sz / 2;
  int16_t oy = center.y - sz / 2;
  #define FX(v) (ox + ((v) * sz) / 25)
  #define FY(v) (oy + ((v) * sz) / 25)

  // Outer chamfered floppy body: (4,22) -> (4,3) -> (19,3) -> (22,6) -> (22,22)
  GPoint body[5] = {
    GPoint(FX(4),  FY(22)),
    GPoint(FX(4),  FY(3)),
    GPoint(FX(19), FY(3)),
    GPoint(FX(22), FY(6)),
    GPoint(FX(22), FY(22))
  };
  GPathInfo bi = { .num_points = 5, .points = body };
  GPath *pb = gpath_create(&bi);
  if (pb) {
    if (!mini) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      gpath_draw_filled(ctx, pb);
    }
    graphics_context_set_stroke_color(ctx, color);
    graphics_context_set_stroke_width(ctx, sw);
    gpath_draw_outline(ctx, pb);
    gpath_destroy(pb);
  }

  // Top metal shutter: (8,3) -> (8,8) -> (17,8) -> (17,3)
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, sw);
  if (mini) {
    graphics_context_set_fill_color(ctx, color);
    graphics_fill_rect(ctx, GRect(FX(8), FY(3), FX(17) - FX(8), FY(9) - FY(3)), 0, GCornerNone);
  } else {
    graphics_draw_line(ctx, GPoint(FX(8),  FY(3)), GPoint(FX(8),  FY(8)));
    graphics_draw_line(ctx, GPoint(FX(8),  FY(8)), GPoint(FX(17), FY(8)));
    graphics_draw_line(ctx, GPoint(FX(17), FY(8)), GPoint(FX(17), FY(3)));
  }

  // Bottom paper label: (7,21) -> (7,13) -> (19,13) -> (19,21)
  graphics_draw_line(ctx, GPoint(FX(7),  FY(21)), GPoint(FX(7),  FY(13)));
  graphics_draw_line(ctx, GPoint(FX(7),  FY(13)), GPoint(FX(19), FY(13)));
  graphics_draw_line(ctx, GPoint(FX(19), FY(13)), GPoint(FX(19), FY(21)));

  #undef FX
  #undef FY
}
#endif

// Small route badge: circular for <=3 chars, sharp 90-deg rectangle for 4+ chars (08BCT)
void hb_draw_route_badge_small(GContext *ctx, int16_t x, int16_t cy, const char *route,
                               GColor bg, GColor fg, int16_t *out_w) {
  size_t len = strlen(route);
  graphics_context_set_fill_color(ctx, bg);
  graphics_context_set_text_color(ctx, fg);

  if (len > 3) {
    GFont bf = hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold;
    int16_t bw = (int16_t)(len * (hb_is_large() ? 9 : 6) + (hb_is_large() ? 10 : 8));
    int16_t bh = hb_is_large() ? 24 : 18;
    if (bw < (hb_is_large() ? 46 : 34)) bw = hb_is_large() ? 46 : 34;
    graphics_fill_rect(ctx, GRect(x, cy - bh / 2, bw, bh), 0, GCornerNone);
    if (s_chip_ring) {
      graphics_context_set_fill_color(ctx, fg);
      graphics_fill_rect(ctx, GRect(x + 2, cy - bh / 2 + 2, bw - 4, bh - 4), 0, GCornerNone);
      graphics_context_set_text_color(ctx, bg);
    }
    int16_t ty = hb_is_large() ? (cy - 12) : (cy - 9);
    graphics_draw_text(ctx, route, bf, GRect(x, ty, bw, bh + 4),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    if (out_w) *out_w = bw;
  } else {
    int16_t r = hb_is_large() ? 15 : 11;
    graphics_fill_circle(ctx, GPoint(x + r, cy), r);
    if (s_chip_ring) {
      graphics_context_set_fill_color(ctx, fg);
      graphics_fill_circle(ctx, GPoint(x + r, cy), r - 2);
      graphics_context_set_text_color(ctx, bg);
    }
    GFont bf;
    int16_t ty;
    if (hb_is_large()) {
      bf = (len <= 2) ? g_app.f_24_bold : g_app.f_18_bold;
      ty = (len <= 2) ? (cy - 16) : (cy - 12);
    } else {
      bf = (len <= 2) ? g_app.f_18_bold : g_app.f_14_bold;
      ty = (len <= 2) ? (cy - 12) : (cy - 9);
    }
    graphics_draw_text(ctx, route, bf, GRect(x, ty, r * 2, 28),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    if (out_w) *out_w = r * 2;
  }
  s_chip_ring = false;
}

int16_t hb_hero_badge_half_w(int16_t radius, const char *route) {
  if (route && strlen(route) > 3) {
    return radius + (hb_is_large() ? 7 : 4);
  }
  return radius;
}

// Hero route badge: bold PebbleOS Bitham 42 Bold / 30 Black numerals inside circle (<=3 chars) or sharp rectangle (4+ chars)
void hb_draw_route_badge_hero(GContext *ctx, GPoint center, int16_t radius,
                              const char *route, GColor bg, GColor fg) {
  size_t len = strlen(route);
  graphics_context_set_fill_color(ctx, bg);
  graphics_context_set_text_color(ctx, fg);

  if (len > 3) {
    int16_t half_w = hb_hero_badge_half_w(radius, route);
    int16_t bw = half_w * 2;
    int16_t bh = (radius * 13) / 10;
    graphics_fill_rect(ctx, GRect(center.x - half_w, center.y - bh / 2, bw, bh), 0, GCornerNone);
    if (s_chip_ring) {
      graphics_context_set_fill_color(ctx, fg);
      graphics_fill_rect(ctx, GRect(center.x - half_w + 3, center.y - bh / 2 + 3, bw - 6, bh - 6), 0, GCornerNone);
      graphics_context_set_text_color(ctx, bg);
    }

    // Pick the largest bold font that fits comfortably inside the sharp hero rectangle
    GFont bf;
    int16_t ty;
    int16_t th;
#if PBL_DISPLAY_WIDTH >= 200
    int16_t max_w = bw - 6;
    GSize sz = graphics_text_layout_get_content_size(
        route, g_app.f_28_bold, GRect(0, 0, 140, 36),
        GTextOverflowModeFill, GTextAlignmentLeft);
    if (sz.w <= max_w) {
      bf = g_app.f_28_bold;
      ty = center.y - 18;
      th = 34;
    } else {
      sz = graphics_text_layout_get_content_size(
          route, g_app.f_24_bold, GRect(0, 0, 140, 32),
          GTextOverflowModeFill, GTextAlignmentLeft);
      if (sz.w <= max_w) {
        bf = g_app.f_24_bold;
        ty = center.y - 15;
        th = 30;
      } else {
        bf = g_app.f_18_bold;
        ty = center.y - 12;
        th = 24;
      }
    }
#elif defined(PBL_PLATFORM_APLITE)
    if (len <= 4) {
      bf = g_app.f_24_bold;
      ty = center.y - 15;
      th = 28;
    } else {
      bf = g_app.f_18_bold;
      ty = center.y - 12;
      th = 24;
    }
#else
    int16_t max_w = bw - 4;
    GSize sz = graphics_text_layout_get_content_size(
        route, g_app.f_24_bold, GRect(0, 0, 100, 30),
        GTextOverflowModeFill, GTextAlignmentLeft);
    if (sz.w <= max_w) {
      bf = g_app.f_24_bold;
      ty = center.y - 15;
      th = 28;
    } else {
      sz = graphics_text_layout_get_content_size(
          route, g_app.f_18_bold, GRect(0, 0, 100, 24),
          GTextOverflowModeFill, GTextAlignmentLeft);
      if (sz.w <= max_w) {
        bf = g_app.f_18_bold;
        ty = center.y - 12;
        th = 24;
      } else {
        bf = g_app.f_14_bold;
        ty = center.y - 9;
        th = 18;
      }
    }
#endif
    graphics_draw_text(ctx, route, bf,
                       GRect(center.x - half_w, ty, bw, th),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else {
    graphics_fill_circle(ctx, center, radius);
    if (s_chip_ring) {
      graphics_context_set_fill_color(ctx, fg);
      graphics_fill_circle(ctx, center, radius - 3);
      graphics_context_set_text_color(ctx, bg);
    }
    GFont f;
    int16_t ty;
    int16_t th;
#if PBL_DISPLAY_WIDTH >= 200
    // Round 2 (260x260) & Time 2 (200x228): big bold Bitham 42 for 2-digit numeric routes (e.g. 32, 90)
    // and Bitham 30 Black for 3-char routes (e.g. E05, 09A, 107) when they fit cleanly inside the circle
    bool digits = (len > 0);
    for (size_t i = 0; i < len; i++) {
      if (route[i] < '0' || route[i] > '9') { digits = false; break; }
    }
    if (len <= 2 && digits) {
      f = g_app.f_bitham_42;
      th = 48;
      ty = center.y - 26;
    } else if (len <= 2) {
      f = g_app.f_bitham_30;
      th = 38;
      ty = center.y - 21;
    } else {
      GSize sz = graphics_text_layout_get_content_size(
          route, g_app.f_bitham_30, GRect(0, 0, 120, 40),
          GTextOverflowModeFill, GTextAlignmentLeft);
      if (sz.w > 0 && sz.w <= radius * 2 - 2) {
        f = g_app.f_bitham_30;
        th = 38;
        ty = center.y - 21;
      } else {
        f = g_app.f_28_bold;
        th = 34;
        ty = center.y - 19;
      }
    }
#else
    // Pebble 2 Duo / Basalt / Chalk / Diorite / Aplite hero
    if (len <= 2) {
      f = g_app.f_28_bold;
      th = 34;
      ty = center.y - 19;
    } else {
      f = g_app.f_24_bold;
      th = 30;
      ty = center.y - 16;
    }
#endif
    graphics_draw_text(ctx, route, f,
                       GRect(center.x - radius, ty, radius * 2, th),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  }
  s_chip_ring = false;
}

#ifndef PBL_PLATFORM_APLITE
// Crisp zero-heap vector clock icon for scheduled (type=1) terminus departures
void hb_draw_clock_icon(GContext *ctx, GPoint center, GColor color, bool mini) {
  int16_t r = mini ? (hb_is_large() ? 5 : 4) : (hb_is_large() ? 6 : 5);
  int16_t sw = (!mini && hb_is_large()) ? 2 : 1;
  int16_t arm = r - 2;
  if (arm < 1) arm = 1;
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, sw);
  graphics_draw_circle(ctx, center, r);
  graphics_draw_line(ctx, center, GPoint(center.x, center.y - arm));
  graphics_draw_line(ctx, center, GPoint(center.x + arm, center.y));
}
#endif
