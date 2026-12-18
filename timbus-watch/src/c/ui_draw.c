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

void hb_draw_both_arrows(GContext *ctx, GPoint origin, GColor color) {
  hb_draw_arrow(ctx, GPoint(origin.x, origin.y), 8, false, color);
  hb_draw_arrow(ctx, GPoint(origin.x, origin.y + 10), 8, true, color);
}

// Crisp vector "↔" (Đối diện / opposite side) glyph — guaranteed zero missing-glyph boxes on all fonts
void hb_draw_opposite_icon(GContext *ctx, int16_t x, int16_t cy, int16_t w, GColor color) {
  graphics_context_set_fill_color(ctx, color);
  int16_t head = (w >= 13) ? 4 : 3;
  // Horizontal shaft (2px thick)
  graphics_fill_rect(ctx, GRect(x + head - 1, cy - 1, w - 2 * head + 2, 2), 0, GCornerNone);
  // Left arrowhead
  GPoint lp[3] = {
    GPoint(x, cy),
    GPoint(x + head, cy - head),
    GPoint(x + head, cy + head)
  };
  GPathInfo li = { .num_points = 3, .points = lp };
  GPath *p1 = gpath_create(&li);
  if (p1) { gpath_draw_filled(ctx, p1); gpath_destroy(p1); }
  // Right arrowhead
  GPoint rp[3] = {
    GPoint(x + w - 1, cy),
    GPoint(x + w - 1 - head, cy - head),
    GPoint(x + w - 1 - head, cy + head)
  };
  GPathInfo ri = { .num_points = 3, .points = rp };
  GPath *p2 = gpath_create(&ri);
  if (p2) { gpath_draw_filled(ctx, p2); gpath_destroy(p2); }
}

// Exact 10x12 pixel-sharp bus icon traced from HanoiBus asterix/light track1
void hb_draw_mini_bus(GContext *ctx, GPoint o, GColor color) {
  graphics_context_set_fill_color(ctx, color);
  // Outer 10x11 frame (1px border)
  graphics_fill_rect(ctx, GRect(o.x, o.y, 10, 1), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x, o.y + 10, 10, 1), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x, o.y, 1, 11), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x + 9, o.y, 1, 11), 0, GCornerNone);
  // Split windshields
  graphics_fill_rect(ctx, GRect(o.x + 2, o.y + 2, 2, 3), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x + 5, o.y + 2, 3, 3), 0, GCornerNone);
  // Lower bumper/grill
  graphics_fill_rect(ctx, GRect(o.x + 2, o.y + 7, 6, 1), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x + 2, o.y + 8, 1, 1), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x + 7, o.y + 8, 1, 1), 0, GCornerNone);
  // Two wheels
  graphics_fill_rect(ctx, GRect(o.x + 1, o.y + 11, 2, 1), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(o.x + 7, o.y + 11, 2, 1), 0, GCornerNone);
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

// Magnifying glass icon for start/find & Saved routes "Find nearby..."
void hb_draw_search_icon(GContext *ctx, GPoint center, int16_t radius, GColor color) {
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_stroke_width(ctx, radius >= 16 ? 4 : (radius >= 10 ? 3 : 2));
  graphics_draw_circle(ctx, center, radius);
  // Subtle inner horizontal bar matching HanoiBus.fig search lens
  if (radius >= 8) {
    graphics_draw_line(ctx, GPoint(center.x - radius / 2, center.y),
                       GPoint(center.x + radius / 2, center.y));
  }
  int16_t offset = (radius * 7) / 10;
  int16_t handle = radius >= 16 ? 13 : (radius >= 10 ? 9 : 4);
  graphics_draw_line(ctx, GPoint(center.x + offset, center.y + offset),
                     GPoint(center.x + offset + handle, center.y + offset + handle));
}

// Branching-routes icon for start/saved/checking
void hb_draw_checking_icon(GContext *ctx, GPoint center, GColor color) {
  graphics_context_set_stroke_color(ctx, color);
  int16_t sw = hb_is_large() ? 3 : 2;
  int16_t ns = hb_is_large() ? 13 : 9;
  int16_t dx = hb_is_large() ? 22 : 16;
  int16_t dy = hb_is_large() ? 16 : 11;
  graphics_context_set_stroke_width(ctx, sw);
  GRect left = GRect(center.x - dx, center.y - ns / 2, ns, ns);
  GRect top  = GRect(center.x + dx - ns, center.y - dy - ns / 2, ns, ns);
  GRect bot  = GRect(center.x + dx - ns, center.y + dy - ns / 2, ns, ns);
  graphics_draw_rect(ctx, left);
  graphics_draw_rect(ctx, top);
  graphics_draw_rect(ctx, bot);
  graphics_draw_line(ctx, GPoint(left.origin.x + ns, center.y), GPoint(top.origin.x, center.y - dy));
  graphics_draw_line(ctx, GPoint(left.origin.x + ns, center.y), GPoint(bot.origin.x, center.y + dy));
}

// Flag icon for Pinned result window & Pinned header badge
void hb_draw_flag_icon(GContext *ctx, GPoint center, GColor color, bool mini) {
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_fill_color(ctx, color);
  if (mini) {
    if (hb_is_large()) {
      graphics_context_set_stroke_width(ctx, 2);
      graphics_draw_line(ctx, GPoint(center.x - 5, center.y - 7), GPoint(center.x - 5, center.y + 7));
      graphics_fill_rect(ctx, GRect(center.x - 4, center.y - 7, 11, 8), 0, GCornerNone);
    } else {
      graphics_context_set_stroke_width(ctx, 1);
      graphics_draw_line(ctx, GPoint(center.x - 4, center.y - 5), GPoint(center.x - 4, center.y + 5));
      graphics_fill_rect(ctx, GRect(center.x - 3, center.y - 5, 8, 6), 0, GCornerNone);
    }
    return;
  }
  int16_t sw = hb_is_large() ? 4 : 3;
  int16_t half_h = hb_is_large() ? 26 : 18;
  int16_t fw = hb_is_large() ? 34 : 24;
  int16_t fh = hb_is_large() ? 22 : 15;
  graphics_context_set_stroke_width(ctx, sw);
  int16_t px = center.x - fw / 2 + 2;
  graphics_draw_line(ctx, GPoint(px, center.y - half_h), GPoint(px, center.y + half_h));
  graphics_draw_rect(ctx, GRect(px, center.y - half_h, fw, fh));
  graphics_draw_line(ctx, GPoint(px + fw, center.y - half_h), GPoint(px + fw - 9, center.y - half_h + fh / 2));
  graphics_draw_line(ctx, GPoint(px + fw - 9, center.y - half_h + fh / 2), GPoint(px + fw, center.y - half_h + fh));
}

// Floppy/Save icon for Saved result window & Saved header badge
void hb_draw_save_icon(GContext *ctx, GPoint center, GColor color, bool mini) {
  graphics_context_set_stroke_color(ctx, color);
  graphics_context_set_fill_color(ctx, color);
  if (mini) {
    if (hb_is_large()) {
      graphics_context_set_stroke_width(ctx, 2);
      graphics_draw_rect(ctx, GRect(center.x - 6, center.y - 6, 13, 13));
      graphics_fill_rect(ctx, GRect(center.x - 3, center.y - 6, 7, 5), 0, GCornerNone);
    } else {
      graphics_context_set_stroke_width(ctx, 1);
      graphics_draw_rect(ctx, GRect(center.x - 4, center.y - 4, 9, 9));
      graphics_fill_rect(ctx, GRect(center.x - 2, center.y - 4, 5, 3), 0, GCornerNone);
    }
    return;
  }
  int16_t s = hb_is_large() ? 52 : 34;
  int16_t sw = hb_is_large() ? 4 : 3;
  int16_t x = center.x - s / 2;
  int16_t y = center.y - s / 2;
  graphics_context_set_stroke_width(ctx, sw);
  graphics_draw_rect(ctx, GRect(x, y, s, s));
  graphics_draw_rect(ctx, GRect(x + s / 5, y, s - (s * 2) / 5, s / 3));
  graphics_draw_rect(ctx, GRect(x + s / 5, y + (s * 2) / 3, s - (s * 2) / 5, s / 3));
}

// Small route badge: circular for <=3 chars, sharp 90-deg rectangle for 4+ chars (08BCT)
void hb_draw_route_badge_small(GContext *ctx, int16_t x, int16_t cy, const char *route,
                               GColor bg, GColor fg, int16_t *out_w) {
  size_t len = strlen(route);
  graphics_context_set_fill_color(ctx, bg);
  graphics_context_set_text_color(ctx, fg);

  if (len > 3) {
    GFont bf = hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold;
    int16_t bw = (int16_t)(len * (hb_is_large() ? 9 : 7) + 10);
    int16_t bh = hb_is_large() ? 24 : 18;
    if (bw < (hb_is_large() ? 46 : 38)) bw = hb_is_large() ? 46 : 38;
    graphics_fill_rect(ctx, GRect(x, cy - bh / 2, bw, bh), 0, GCornerNone);
    int16_t ty = hb_is_large() ? (cy - 12) : (cy - 9);
    graphics_draw_text(ctx, route, bf, GRect(x, ty, bw, bh + 4),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
    if (out_w) *out_w = bw;
  } else {
    int16_t r = hb_is_large() ? 14 : 11;
    graphics_fill_circle(ctx, GPoint(x + r, cy), r);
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
}

// Hero route badge: big circle for <=3 chars, sharp rectangle for 4+ chars
void hb_draw_route_badge_hero(GContext *ctx, GPoint center, int16_t radius,
                              const char *route, GColor bg, GColor fg) {
  size_t len = strlen(route);
  graphics_context_set_fill_color(ctx, bg);
  graphics_context_set_text_color(ctx, fg);

  if (len > 3) {
    int16_t bw = radius * 2 + 6;
    int16_t bh = (radius * 14) / 10;
    graphics_fill_rect(ctx, GRect(center.x - bw / 2, center.y - bh / 2, bw, bh), 0, GCornerNone);
    GFont bf = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
    int16_t ty = center.y - (hb_is_large() ? 15 : 12);
    graphics_draw_text(ctx, route, bf,
                       GRect(center.x - bw / 2, ty, bw, 30),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  } else {
    graphics_fill_circle(ctx, center, radius);
    GFont f = (len <= 2) ? g_app.f_badge : g_app.f_badge_med;
    int16_t th = (len <= 2) ? (hb_is_large() ? 38 : 32) : (hb_is_large() ? 28 : 26);
    int16_t ty = center.y - th / 2 - (len <= 2 ? 3 : (hb_is_large() ? 2 : 3));
    graphics_draw_text(ctx, route, f,
                       GRect(center.x - radius, ty, radius * 2, th),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  }
}
