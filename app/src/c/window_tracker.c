#include "hanoibus.h"
#include <string.h>

static Window *s_trk_win;
static Layer  *s_trk_layer;
#ifndef PBL_PLATFORM_APLITE
static Layer  *s_title_clip_layer;

// Adaptive top-bar stop title + gentle horizontal marquee when overflowing
static AppTimer *s_marquee_timer;
static GFont     s_title_font;
static int16_t   s_title_tw = 0;
static int16_t   s_title_arrow_x = 0;
static int16_t   s_title_arrow_y = 0;
static int16_t   s_title_arrow_sz = 13;  // drawn size, matched to the title font's cap height
static bool      s_title_is_opp = false;
static int16_t   s_title_opp_x = 0;
static int16_t   s_title_opp_y = 0;
static int16_t   s_marquee_offset = 0;
static int16_t   s_marquee_max = 0;
static uint8_t   s_marquee_phase = 0; // 0=hold start, 1=scrolling, 2=hold end
#endif

// Focus: 0 = Upcoming hero, 1..N-1 = Next up row index
static int s_focus_idx = 0;

// Smooth stock Pebble Animation for hero <-> compact multi-route collapse (0..100)
static int16_t s_collapse_pct = 0;
#ifndef PBL_PLATFORM_APLITE
static int16_t s_collapse_from = 0;
static int16_t s_collapse_to = 0;
static Animation *s_collapse_anim;
#endif

// Alert & poll tracking
static bool s_alert_2m_fired = false;
static bool s_alert_0m_fired = false;
static bool s_pin_requested = false;
static int16_t s_poll_elapsed = 0;
static int16_t s_arrived_hold_sec = 0;
static char s_dismissed_route[10];
static time_t s_dismissed_ts = 0;
static int32_t s_last_stop_id = -1;

#ifndef PBL_PLATFORM_APLITE
// Brief top-bar confirmation: the bus icon flips to an inverted tile (opposite-stop jump)
static bool s_flash = false;
static AppTimer *s_flash_timer = NULL;
static time_t s_last_quick = 0;
// The opposite-stop shortcut only fire when the list rests at the top ("Upcoming") or the
// bottom of "Next up", and not within 700 ms of a scroll step, so fast scrolling can't trigger them.
static bool s_scroll_settle = false;
static AppTimer *s_settle_timer = NULL;
static void settle_cb(void *d) { (void)d; s_scroll_settle = false; s_settle_timer = NULL; }
static void scroll_touched(void) {
  s_scroll_settle = true;
  if (s_settle_timer) app_timer_cancel(s_settle_timer);
  s_settle_timer = app_timer_register(700, settle_cb, NULL);
}
static bool shortcut_allowed(void) {
  if (g_app.tracker_loading || s_scroll_settle) return false;
  return s_focus_idx == 0 || s_focus_idx >= g_app.eta_count - 1;
}

static void flash_off_cb(void *d) {
  (void)d;
  s_flash = false;
  s_flash_timer = NULL;
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}
static void flash_start(void) {
  s_flash = true;
  if (s_flash_timer) app_timer_cancel(s_flash_timer);
  s_flash_timer = app_timer_register(700, flash_off_cb, NULL);
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}
void hb_tracker_notify_no_opposite(void) {
  if (!s_trk_win || !window_stack_contains_window(s_trk_win)) return;
  vibes_double_pulse();
  flash_start();
}
#else
void hb_tracker_notify_no_opposite(void) {}
#endif
static int8_t s_last_clock_min = -1;
static bool s_hero_confirmed_near = false;

// Native ActionMenu + Stock Result Window ("Pinned" / "Saved")
static Window *s_res_win;
static Layer  *s_res_layer;
static AppTimer *s_res_timer;
static bool s_res_is_save; // true = Saved, false = Pinned
#ifdef PBL_PLATFORM_APLITE
static char s_res_title[16];
static char s_res_sub[32];
static char s_am_pin_lbl[20];
#else
static char s_res_title[24];
static char s_res_sub[48];
static char s_am_pin_lbl[24];
#endif

static const uint32_t s_arrived_pattern[] = { 180, 100, 180, 100, 260 };

static bool is_pin_or_save_miss(void) {
  const char *wanted = g_app.pinned_route[0] ? g_app.pinned_route
                      : (g_app.active_filter_route[0] ? g_app.active_filter_route : NULL);
  if (!wanted || g_app.tracker_loading || g_app.eta_count == 0) return false;
  for (int i = 0; i < g_app.eta_count; i++) {
    if (strcmp(g_app.etas[i].route, wanted) == 0) return false;
  }
  return true;
}

static const char *hero_route_code(void) {
  if (is_pin_or_save_miss()) {
    return g_app.pinned_route[0] ? g_app.pinned_route : g_app.active_filter_route;
  }
  return (g_app.eta_count > 0) ? g_app.etas[0].route : "";
}

static void format_clock(char *buf, size_t len) {
  time_t now = time(NULL);
  struct tm *t = localtime(&now);
  if (!t) {
    snprintf(buf, len, "--:--");
    return;
  }
  if (clock_is_24h_style()) {
    strftime(buf, len, "%H:%M", t);
  } else {
    int h = t->tm_hour % 12;
    if (h == 0) h = 12;
    snprintf(buf, len, "%d:%02d%s", h, t->tm_min, t->tm_hour >= 12 ? "PM" : "AM");
  }
}

// Data is old (offline or poll is 30 s overdue) -> show "~" before minutes
static bool s_last_stale = false;
static bool eta_is_stale(void) {
  int16_t poll = g_app.poll_sec >= 10 ? g_app.poll_sec : 20;
  return g_app.offline_failed || (time(NULL) - g_app.last_eta_sync) > (poll + 30);
}

static void format_eta_hero(int16_t sec, char *buf, size_t len) {
  if (sec <= 30) {
    snprintf(buf, len, "Arrived");
  } else {
    int mins = (sec + 30) / 60;
    if (mins < 1) mins = 1;
    snprintf(buf, len, "in %s%dm", eta_is_stale() ? "~" : "", mins);
  }
}

static void format_eta_short(int16_t sec, char *buf, size_t len) {
  if (sec <= 30) {
    snprintf(buf, len, "Now");
  } else {
    int mins = (sec + 30) / 60;
    if (mins < 1) mins = 1;
    snprintf(buf, len, "%dm", mins);
  }
}

// =============================================================================
// Stock Pebble Animation for Hero <-> Compact Multi-Route Transition
// =============================================================================

#ifndef PBL_PLATFORM_APLITE
static void collapse_anim_update(Animation *anim, const AnimationProgress progress) {
  (void)anim;
  int32_t delta = (int32_t)(s_collapse_to - s_collapse_from);
  s_collapse_pct = (int16_t)(s_collapse_from + (delta * (int32_t)progress) / ANIMATION_NORMALIZED_MAX);
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}

static void collapse_anim_teardown(Animation *anim) {
  (void)anim;
  s_collapse_pct = s_collapse_to;
  s_collapse_anim = NULL;
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}

static const AnimationImplementation s_collapse_impl = {
  .update = collapse_anim_update,
  .teardown = collapse_anim_teardown
};
#endif

static void animate_collapse_to(int16_t target_pct) {
#ifdef PBL_PLATFORM_APLITE
  s_collapse_pct = target_pct;
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
  return;
#else
  if (s_collapse_anim) {
    animation_unschedule(s_collapse_anim);
    animation_destroy(s_collapse_anim);
    s_collapse_anim = NULL;
  }
  if (s_collapse_pct == target_pct) {
    if (s_trk_layer) layer_mark_dirty(s_trk_layer);
    return;
  }
  s_collapse_from = s_collapse_pct;
  s_collapse_to = target_pct;
  s_collapse_anim = animation_create();
  animation_set_duration(s_collapse_anim, 200);
  animation_set_curve(s_collapse_anim, AnimationCurveEaseOut);
  animation_set_implementation(s_collapse_anim, &s_collapse_impl);
  animation_schedule(s_collapse_anim);
#endif
}

// =============================================================================
// Stock Pebble ActionMenu Result Window ("Pinned" / "Saved")
// =============================================================================

static void res_timer_cb(void *ctx) {
  (void)ctx;
  s_res_timer = NULL;
  if (s_res_win && window_stack_contains_window(s_res_win)) {
#ifdef PBL_PLATFORM_APLITE
    window_stack_remove(s_res_win, false);
#else
    window_stack_remove(s_res_win, true);
#endif
  }
}

static void res_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t cx = b.size.w / 2;
  int16_t iy = (b.size.h * 33) / 100;
  if (s_res_is_save) {
    hb_draw_save_icon(ctx, GPoint(cx, iy), hb_accent_color(), false);
  } else {
    hb_draw_flag_icon(ctx, GPoint(cx, iy), hb_accent_color(), false);
  }

  graphics_context_set_text_color(ctx, GColorBlack);
  int16_t ty = (b.size.h * 52) / 100;
  GFont tf = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
  graphics_draw_text(ctx, s_res_title, tf,
                     GRect(10, ty, b.size.w - 20, 34),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  if (s_res_sub[0]) {
    GFont sf = hb_is_large() ? g_app.f_24 : g_app.f_14;
    graphics_draw_text(ctx, s_res_sub, sf,
                       GRect(12, ty + (hb_is_large() ? 36 : 30), b.size.w - 24, 58),
                       GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
  }
}

static void res_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  s_res_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_res_layer, res_draw);
  layer_add_child(root, s_res_layer);
  s_res_timer = app_timer_register(s_res_is_save ? 1600 : 1400, res_timer_cb, NULL);
}

static void res_win_unload(Window *w) {
  (void)w;
  if (s_res_timer) {
    app_timer_cancel(s_res_timer);
    s_res_timer = NULL;
  }
  if (s_res_layer) {
    layer_destroy(s_res_layer);
    s_res_layer = NULL;
  }
  window_destroy(s_res_win);
  s_res_win = NULL;
}

static Window *create_result_window(bool is_save, const char *title, const char *sub) {
  s_res_is_save = is_save;
  snprintf(s_res_title, sizeof(s_res_title), "%s", title ? title : "");
  snprintf(s_res_sub, sizeof(s_res_sub), "%s", sub ? sub : "");
  s_res_win = window_create();
  window_set_background_color(s_res_win, GColorWhite);
  window_set_window_handlers(s_res_win, (WindowHandlers) {
    .load = res_win_load,
    .unload = res_win_unload
  });
  return s_res_win;
}

// =============================================================================
// Tracker Canvas Drawing (asterix, obelix, getafix — Light Mode Only)
// =============================================================================

static void marquee_stop(void) {
#ifndef PBL_PLATFORM_APLITE
  if (s_marquee_timer) {
    app_timer_cancel(s_marquee_timer);
    s_marquee_timer = NULL;
  }
#endif
}

#ifndef PBL_PLATFORM_APLITE
static void marquee_tick_cb(void *ctx) {
  (void)ctx;
  s_marquee_timer = NULL;
  if (!s_title_clip_layer || s_marquee_max <= 0) return;

  if (s_marquee_phase == 0) {
    // Finished initial pause at start -> begin scrolling left
    s_marquee_phase = 1;
    s_marquee_offset = 2;
    if (s_marquee_offset >= s_marquee_max) {
      s_marquee_offset = s_marquee_max;
      s_marquee_phase = 2;
      s_marquee_timer = app_timer_register(1300, marquee_tick_cb, NULL);
    } else {
      s_marquee_timer = app_timer_register(55, marquee_tick_cb, NULL);
    }
  } else if (s_marquee_phase == 1) {
    s_marquee_offset += 2;
    if (s_marquee_offset >= s_marquee_max) {
      s_marquee_offset = s_marquee_max;
      s_marquee_phase = 2;
      s_marquee_timer = app_timer_register(1300, marquee_tick_cb, NULL);
    } else {
      s_marquee_timer = app_timer_register(55, marquee_tick_cb, NULL);
    }
  } else {
    // Finished pause at end -> reset cleanly back to start
    s_marquee_offset = 0;
    s_marquee_phase = 0;
    s_marquee_timer = app_timer_register(1500, marquee_tick_cb, NULL);
  }
  layer_mark_dirty(s_title_clip_layer);
}
#endif

#ifndef PBL_PLATFORM_APLITE
static void setup_title_marquee(void) {
  marquee_stop();
  s_marquee_offset = 0;
  s_marquee_max = 0;
  s_marquee_phase = 0;
  if (!s_trk_win || !s_title_clip_layer) return;

  GRect b = layer_get_bounds(window_get_root_layer(s_trk_win));
  int16_t bar_h = PBL_IF_ROUND_ELSE(hb_is_large() ? 48 : 38, hb_is_large() ? 28 : 22);
  (void)bar_h;
  GFont tf_big   = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
  GFont tf_small = hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold;

  const char *disp = g_app.active_stop_name;
  s_title_is_opp = hb_strip_opposite_prefix(g_app.active_stop_name, &disp);

  int16_t arrow_sz = hb_is_large() ? 15 : 13;
  int16_t opp_w = hb_is_large() ? 16 : 12;
  int16_t prefix_w = arrow_sz + 4 + (s_title_is_opp ? (opp_w + 4) : 0);
  int16_t clip_x, clip_y, clip_w, clip_h;

#if defined(PBL_ROUND)
  int16_t ty_big   = hb_is_large() ? 17 : 16;
  int16_t ty_small = hb_is_large() ? 21 : 18;
  // Real circular chord width at text cap-height so arrow + title never touch the bezel
  int16_t safe_inset = hb_round_inset(ty_big + 5, b);
  int16_t avail_w = b.size.w - 2 * safe_inset;
  int16_t max_tw = avail_w - prefix_w;
  if (max_tw < 44) max_tw = 44;

  GSize sz = graphics_text_layout_get_content_size(
      disp, tf_big, GRect(0, 0, 500, 32),
      GTextOverflowModeFill, GTextAlignmentLeft);
  if (sz.w <= max_tw) {
    s_title_font = tf_big;
    s_title_tw = sz.w;
    clip_y = ty_big;
    clip_h = hb_is_large() ? 27 : 21;
    s_title_arrow_sz = arrow_sz;
    s_title_arrow_y = ty_big + (hb_is_large() ? 17 : 13) - s_title_arrow_sz / 2;  // tuned against Time Round photos
    s_title_opp_y   = ty_big + (hb_is_large() ? 8 : 5);
  } else {
    s_title_font = tf_small;
    sz = graphics_text_layout_get_content_size(
        disp, tf_small, GRect(0, 0, 500, 28),
        GTextOverflowModeFill, GTextAlignmentLeft);
    s_title_tw = sz.w;
    clip_y = ty_small;
    clip_h = hb_is_large() ? 22 : 18;
    s_title_arrow_sz = hb_is_large() ? 12 : 10;
    s_title_arrow_y = ty_small + (hb_is_large() ? 14 : 11) - s_title_arrow_sz / 2;
    s_title_opp_y   = ty_small + (hb_is_large() ? 5 : 3);
  }

  if (s_title_tw <= max_tw) {
    int16_t total_w = prefix_w + s_title_tw;
    int16_t sx = (b.size.w - total_w) / 2;
    s_title_arrow_x = sx + (arrow_sz - s_title_arrow_sz) / 2;
    s_title_opp_x = sx + arrow_sz + 4;
    clip_x = sx + prefix_w;
    clip_w = s_title_tw + 2;
  } else {
    s_title_arrow_x = safe_inset + (arrow_sz - s_title_arrow_sz) / 2;
    s_title_opp_x = safe_inset + arrow_sz + 4;
    clip_x = safe_inset + prefix_w;
    clip_w = max_tw;
    s_marquee_max = s_title_tw - max_tw + 4;
  }
#else
  int16_t opp_h = hb_is_large() ? 14 : 12;
  s_title_arrow_x = 5;
  s_title_arrow_sz = arrow_sz;
  s_title_arrow_y = (bar_h - arrow_sz) / 2;
  s_title_opp_x = 5 + arrow_sz + 4;
  s_title_opp_y = (bar_h - opp_h) / 2;
  clip_x = 5 + prefix_w;
  int16_t max_tw = b.size.w - clip_x - 20; // 20px right for mini bus icon

  GSize sz = graphics_text_layout_get_content_size(
      disp, tf_big, GRect(0, 0, 500, 32),
      GTextOverflowModeFill, GTextAlignmentLeft);
  if (sz.w <= max_tw) {
    s_title_font = tf_big;
    s_title_tw = sz.w;
    clip_y = 0;
    clip_h = bar_h;
  } else {
    s_title_font = tf_small;
    s_title_arrow_sz = hb_is_large() ? 12 : 10;
    s_title_arrow_x = 5 + (arrow_sz - s_title_arrow_sz) / 2;
    s_title_arrow_y = (bar_h - s_title_arrow_sz) / 2 + (hb_is_large() ? 1 : 0);
    sz = graphics_text_layout_get_content_size(
        disp, tf_small, GRect(0, 0, 500, 28),
        GTextOverflowModeFill, GTextAlignmentLeft);
    s_title_tw = sz.w;
    clip_y = hb_is_large() ? 2 : 1;
    clip_h = bar_h - clip_y;
    if (s_title_tw > max_tw) {
      s_marquee_max = s_title_tw - max_tw + 4;
    }
  }
  clip_w = max_tw;
#endif

  layer_set_frame(s_title_clip_layer, GRect(clip_x, clip_y, clip_w, clip_h));
  layer_mark_dirty(s_title_clip_layer);
  if (s_marquee_max > 0) {
    s_marquee_timer = app_timer_register(1500, marquee_tick_cb, NULL);
  }
}

static void title_clip_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, hb_accent_color());
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  if (!g_app.active_stop_name[0] || !s_title_font) return;

  const char *disp = g_app.active_stop_name;
  hb_strip_opposite_prefix(g_app.active_stop_name, &disp);

  graphics_context_set_text_color(ctx, GColorWhite);
  int16_t draw_w = (s_title_tw > b.size.w ? s_title_tw : b.size.w) + 8;
  graphics_draw_text(ctx, disp, s_title_font,
                     GRect(-s_marquee_offset, 0, draw_w, b.size.h + 4),
                     GTextOverflowModeFill, GTextAlignmentLeft, NULL);
}
#endif

static void draw_top_bar(GContext *ctx, GRect b, int16_t bar_h, GColor bar_bg, GColor bar_fg) {
  graphics_context_set_fill_color(ctx, bar_bg);
  graphics_fill_rect(ctx, GRect(0, 0, b.size.w, bar_h), 0, GCornerNone);

#if defined(PBL_ROUND)
  GPoint bus_o = GPoint(b.size.w / 2 - 5, 5);
#else
  GPoint bus_o = GPoint(b.size.w - 15, (bar_h - 12) / 2);
#endif
#ifndef PBL_PLATFORM_APLITE
  if (s_flash) {
    graphics_context_set_fill_color(ctx, bar_fg);
    graphics_fill_rect(ctx, GRect(bus_o.x - 3, bus_o.y - 2, 16, 16), 0, GCornerNone);
    hb_draw_mini_bus(ctx, bus_o, bar_bg);
  } else
#endif
  {
    hb_draw_mini_bus(ctx, bus_o, bar_fg);
  }
#ifdef PBL_PLATFORM_APLITE
  const char *disp = g_app.active_stop_name;
  bool opp = hb_strip_opposite_prefix(g_app.active_stop_name, &disp);
  bool short_nm = (strlen(disp) <= 10);
  int16_t asz = short_nm ? 13 : 10;
  hb_draw_stop_dir(ctx, GPoint(5 + (13 - asz) / 2, (bar_h - asz) / 2 + (short_nm ? 0 : 1)), asz - 2, g_app.active_stop_dir, bar_fg);
  if (opp) {
    hb_draw_opposite_icon(ctx, GPoint(22, (bar_h - 12) / 2), bar_fg);
  }
  if (disp[0]) {
    int16_t tx = 22 + (opp ? 16 : 0);
    bool short_name = (strlen(disp) <= 10);
    graphics_context_set_text_color(ctx, bar_fg);
    graphics_draw_text(ctx, disp, short_name ? g_app.f_18_bold : g_app.f_14_bold,
                       GRect(tx, short_name ? 0 : 1, b.size.w - tx - 20, bar_h),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
#else
  hb_draw_stop_dir(ctx, GPoint(s_title_arrow_x, s_title_arrow_y + (hb_stop_dir_is_down(g_app.active_stop_dir) ? 1 : 0)), s_title_arrow_sz - 2,
                   g_app.active_stop_dir, bar_fg);
  if (s_title_is_opp) {
    hb_draw_opposite_icon(ctx, GPoint(s_title_opp_x, s_title_opp_y), bar_fg);
  }
#endif
}

static void draw_loading_skeleton(GContext *ctx, GRect b, int16_t bar_h, int16_t div_y) {
#ifdef PBL_PLATFORM_APLITE
  (void)bar_h; (void)div_y;
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, "Loading...", g_app.f_18_bold,
                     GRect(0, b.size.h / 2 - 10, b.size.w, 24),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
#else
  bool color_hero = PBL_IF_COLOR_ELSE(true, false);
  GColor hero_bg = color_hero ? hb_accent_color() : GColorWhite;
  GColor hero_fg = color_hero ? GColorWhite : GColorBlack;

  graphics_context_set_fill_color(ctx, hero_bg);
  graphics_fill_rect(ctx, GRect(0, bar_h, b.size.w, div_y - bar_h), 0, GCornerNone);

  int16_t inset = PBL_IF_ROUND_ELSE(hb_is_large() ? 38 : 22, 6);
  char clk[12];
  format_clock(clk, sizeof(clk));
  graphics_context_set_text_color(ctx, hero_fg);
  graphics_draw_text(ctx, "Upcoming", hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold,
                     GRect(inset, bar_h + 2, 118, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, clk, hb_is_large() ? g_app.f_18 : g_app.f_14,
                     GRect(b.size.w - inset - 68, bar_h + (hb_is_large() ? 6 : 4), 68, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);

  int16_t rad = PBL_IF_ROUND_ELSE(hb_is_large() ? 34 : 22, hb_is_large() ? 33 : 22);
  int16_t cy = PBL_IF_ROUND_ELSE(hb_is_large() ? 113 : 83, hb_is_large() ? 90 : 69);
  int16_t cx = inset + rad + 8;
  graphics_context_set_fill_color(ctx, hero_fg);
  graphics_fill_circle(ctx, GPoint(cx, cy), rad);
  graphics_fill_rect(ctx, GRect(cx + rad + 10, cy - 12, b.size.w - (cx + rad + 10) - inset - 8, 12), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(cx + rad + 10, cy + 4, b.size.w - (cx + rad + 10) - inset - 22, 7), 0, GCornerNone);

  // Lower white skeleton
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, b.size.h - div_y), 0, GCornerNone);
  if (!PBL_IF_COLOR_ELSE(true, false)) {
    graphics_context_set_fill_color(ctx, GColorBlack);
    graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, 1), 0, GCornerNone);
  }

  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, "Next up", PBL_IF_ROUND_ELSE(hb_is_large() ? g_app.f_24_bold : g_app.f_14_bold, hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold),
                     GRect(inset, div_y + 4, 96, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  int16_t r1y = div_y + (hb_is_large() ? 50 : 34);
  graphics_fill_circle(ctx, GPoint(inset + 12, r1y), 11);
  graphics_fill_rect(ctx, GRect(inset + 30, r1y - 4, 62, 7), 0, GCornerNone);
#endif
}

static void tracker_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t bar_h = PBL_IF_ROUND_ELSE(hb_is_large() ? 48 : 38, hb_is_large() ? 28 : 22);
  // Equal top/bottom visual margins around [Upcoming + Route Hero] on all 7 platforms
  int16_t full_div_y = PBL_IF_ROUND_ELSE(hb_is_large() ? 160 : 114, hb_is_large() ? 130 : 98);
  int16_t compact_div_y = bar_h + (hb_is_large() ? 54 : 44);

  // Interpolated divider Y driven by stock Pebble Animation
  int16_t div_y = full_div_y - (int16_t)(((int32_t)(full_div_y - compact_div_y) * s_collapse_pct) / 100);
  bool compact = (s_collapse_pct >= 50);

  if (g_app.tracker_loading) {
    draw_top_bar(ctx, b, bar_h, hb_accent_color(), GColorWhite);
    draw_loading_skeleton(ctx, b, bar_h, full_div_y);
    return;
  }

  // On colour watches: full-bleed #0055AA hero when expanded; switches to crisp white when collapsed (multi-route)
  bool color_hero = PBL_IF_COLOR_ELSE(!compact, false);
  GColor hero_bg = color_hero ? hb_accent_color() : GColorWhite;
  GColor hero_fg = color_hero ? GColorWhite : GColorBlack;
  GColor badge_bg = color_hero ? GColorWhite : GColorBlack;
  GColor badge_fg = color_hero ? hb_accent_color() : GColorWhite;

  draw_top_bar(ctx, b, bar_h, hb_accent_color(), GColorWhite);

  // Hero zone background
  graphics_context_set_fill_color(ctx, hero_bg);
  graphics_fill_rect(ctx, GRect(0, bar_h, b.size.w, div_y - bar_h), 0, GCornerNone);

  // Subheader row: "Upcoming" / "Scheduled [clock]" / "Pinned [flag]" / "Saved [floppy]" + clock
  int16_t list_x = PBL_IF_ROUND_ELSE(hb_is_large() ? 38 : 22, 6);
  char clk[12];
  format_clock(clk, sizeof(clk));

  const char *h_route = hero_route_code();
  bool hero_ring = false;
  for (uint8_t hi = 0; hi < g_app.eta_count; hi++) {
    if (strcmp(g_app.etas[hi].route, h_route) == 0) {
      hero_ring = ((g_app.etas[hi].dir & HB_DIR_INBOUND) != 0);
      break;
    }
  }
  bool is_pinned = (g_app.pinned_route[0] != '\0' && strcmp(g_app.pinned_route, h_route) == 0);
  bool is_saved  = (hb_saved_find(h_route) >= 0);
  bool is_miss   = is_pin_or_save_miss();
  bool hero_sched = (!is_miss && g_app.eta_count > 0 && (g_app.etas[0].dir & HB_ETA_SCHEDULED) != 0);
  bool show_sched_title = hero_sched && !is_pinned && !is_saved && g_app.eta_count == 1;

  const char *lbl = is_pinned ? "Pinned" : (is_saved ? "Saved" : (show_sched_title ? "Scheduled" : "Upcoming"));
  GFont lbl_f = compact
      ? (hb_is_large() ? g_app.f_18 : g_app.f_14)
      : (hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold);
  GFont clk_f = PBL_IF_ROUND_ELSE(
      (hb_is_large() && !compact) ? g_app.f_24 : (!compact ? g_app.f_18 : (hb_is_large() ? g_app.f_18 : g_app.f_14)),
      hb_is_large() ? g_app.f_18 : (!compact ? g_app.f_18 : g_app.f_14));

  int16_t clk_w = (clk_f == g_app.f_24) ? 84 : 68;
  int16_t lbl_y = compact
      ? (bar_h + 1)
      : PBL_IF_ROUND_ELSE(bar_h - 1, bar_h + 1);
  graphics_context_set_text_color(ctx, hero_fg);
  graphics_draw_text(ctx, lbl, lbl_f,
                     GRect(list_x, lbl_y, 118, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  if (is_pinned || is_saved
#ifndef PBL_PLATFORM_APLITE
      || hero_sched
#endif
  ) {
    GSize lsz = graphics_text_layout_get_content_size(lbl, lbl_f, GRect(0, 0, 118, 28),
                                                      GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    int16_t ix = list_x + (hb_is_large() ? 12 : 10) + lsz.w;
    int16_t iy = lbl_y + (compact ? (hb_is_large() ? 11 : 9) : (hb_is_large() ? 15 : 12));
    int16_t clk_left = b.size.w - list_x - clk_w;
    if (is_pinned) {
      if (ix + 6 < clk_left) hb_draw_flag_icon(ctx, GPoint(ix, iy), hero_fg, true);
#ifndef PBL_PLATFORM_APLITE
      if (hero_sched) {
        ix += hb_is_large() ? 16 : 12;
        if (ix + 6 < clk_left) hb_draw_clock_icon(ctx, GPoint(ix, iy), hero_fg, compact);
      }
#endif
    } else if (is_saved) {
      if (ix + 6 < clk_left) hb_draw_save_icon(ctx, GPoint(ix, iy), hero_fg, true);
#ifndef PBL_PLATFORM_APLITE
      if (hero_sched) {
        ix += hb_is_large() ? 16 : 12;
        if (ix + 6 < clk_left) hb_draw_clock_icon(ctx, GPoint(ix, iy), hero_fg, compact);
      }
#endif
    }
#ifndef PBL_PLATFORM_APLITE
    else if (hero_sched) {
      if (ix + 6 < clk_left) hb_draw_clock_icon(ctx, GPoint(ix, iy), hero_fg, compact);
    }
#endif
  }
  int16_t clk_y;
  if (compact) {
    clk_y = bar_h + 1;
  } else if (lbl_f == g_app.f_24_bold && clk_f == g_app.f_18) {
    // Emery expanded: Gothic 24 Bold (baseline +23) vs Gothic 18 (baseline +17)
    clk_y = lbl_y + 6;
  } else {
    clk_y = lbl_y;
  }
  graphics_draw_text(ctx, clk, clk_f,
                     GRect(b.size.w - list_x - clk_w, clk_y, clk_w, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);

  if (g_app.eta_count > 0 || is_miss) {
    char eta_txt[20];
    char dest_txt[42];
    if (is_miss) {
      snprintf(eta_txt, sizeof(eta_txt), "Not here");
      snprintf(dest_txt, sizeof(dest_txt), "Opposite side");
    } else {
      format_eta_hero(g_app.etas[0].sec_left, eta_txt, sizeof(eta_txt));
      snprintf(dest_txt, sizeof(dest_txt), "to %s", g_app.etas[0].dest);
    }
    bool arrived = (!is_miss && g_app.eta_count > 0 && g_app.etas[0].sec_left <= 30);

    int16_t p = s_collapse_pct; // 0 = full hero, 100 = compact multi-route
    int16_t rad_full = PBL_IF_ROUND_ELSE(hb_is_large() ? 34 : 22, hb_is_large() ? 33 : 22);
    int16_t badge_hw = hb_hero_badge_half_w(rad_full, h_route);
    int16_t cy_full  = PBL_IF_ROUND_ELSE(hb_is_large() ? 113 : 83, hb_is_large() ? 90 : 69);
    int16_t cy_cmp   = bar_h + (hb_is_large() ? 37 : 31);
    int16_t hero_gap = hb_is_large() ? 12 : 8;

    // On Round, center the entire [Badge + ETA/Dest] hero pair horizontally (matching Figma concept)
    GFont ef_full = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
    GFont df_full = hb_is_large() ? g_app.f_24 : g_app.f_18;
    int16_t cx_full = list_x + badge_hw;
#if defined(PBL_ROUND)
    int16_t safe_side = hb_round_inset(cy_full, b) + 4;
    int16_t max_block_w = b.size.w - safe_side * 2;
    GSize e_meas = graphics_text_layout_get_content_size(eta_txt, ef_full, GRect(0, 0, 140, 36),
                                                         GTextOverflowModeFill, GTextAlignmentLeft);
    int16_t right_w = e_meas.w;
    if (!arrived) {
      GSize d_meas = graphics_text_layout_get_content_size(dest_txt, df_full, GRect(0, 0, 160, 28),
                                                           GTextOverflowModeFill, GTextAlignmentLeft);
      if (d_meas.w > right_w) right_w = d_meas.w;
    }
    int16_t max_right_w = max_block_w - badge_hw * 2 - hero_gap;
    if (right_w > max_right_w) right_w = max_right_w;
    if (right_w < 54) right_w = 54;
    int16_t block_w = badge_hw * 2 + hero_gap + right_w;
    cx_full = (b.size.w - block_w) / 2 + badge_hw;
    if (cx_full - badge_hw < safe_side) cx_full = safe_side + badge_hw;
#else
    cx_full = 6 + badge_hw;
#endif

#ifndef PBL_PLATFORM_APLITE
    // Smoothly interpolate badge radius & center during Upcoming <-> Multi-route animation
    int16_t rad_cmp  = hb_is_large() ? 15 : 11;
    int16_t cx_cmp   = list_x + rad_cmp;
    int16_t cur_rad = rad_full - (int16_t)(((int32_t)(rad_full - rad_cmp) * p) / 100);
    int16_t cur_cx  = cx_full  + (int16_t)(((int32_t)(cx_cmp - cx_full) * p) / 100);
    int16_t cur_cy  = cy_full  + (int16_t)(((int32_t)(cy_cmp - cy_full) * p) / 100);
#endif

    if (p == 100) {
      // Settled Compact 1-line hero (busstops/multi-route)
      int16_t bw = 0;
      hb_chip_ring(hero_ring);
      hb_draw_route_badge_small(ctx, list_x, cy_cmp, h_route, GColorBlack, GColorWhite, &bw);
      GFont ef = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
      GFont df = hb_is_large() ? g_app.f_24 : g_app.f_14;
      int16_t ex = list_x + bw + 6;
      GSize esz = graphics_text_layout_get_content_size(eta_txt, ef, GRect(0, 0, 96, 28),
                                                        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
      graphics_context_set_text_color(ctx, GColorBlack);
      graphics_draw_text(ctx, eta_txt, ef,
                         GRect(ex, cy_cmp - (hb_is_large() ? 16 : 12), esz.w + 4, hb_is_large() ? 26 : 20),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      int16_t dx = ex + esz.w + (hb_is_large() ? 5 : 4);
      int16_t dw = b.size.w - dx - list_x;
      if (!arrived && dw > 16) {
        int16_t dy_off = hb_is_large() ? 16 : 8;
        int16_t dh = hb_is_large() ? 26 : 16;
        if (hb_is_large()) {
          GSize dsz = graphics_text_layout_get_content_size(dest_txt, df, GRect(0, 0, 300, 28),
                                                            GTextOverflowModeFill, GTextAlignmentLeft);
          if (dsz.w > dw) {
            df = g_app.f_18;
            dy_off = 11;
            dh = 20;
          }
        }
        graphics_draw_text(ctx, dest_txt, df,
                           GRect(dx, cy_cmp - dy_off, dw, dh),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
    } else if (p == 0) {
      // Settled Enlarged Full Hero (track1, track2, arrived, pinned, saved, save-miss)
      hb_chip_ring(hero_ring);
      hb_draw_route_badge_hero(ctx, GPoint(cx_full, cy_full), rad_full, h_route, badge_bg, badge_fg);

      int16_t tx = cx_full + badge_hw + hero_gap;
      int16_t right_edge = PBL_IF_ROUND_ELSE(b.size.w - hb_round_inset(cy_full, b) - 4, b.size.w - 4);
      int16_t tw = right_edge - tx;
#ifndef PBL_PLATFORM_APLITE
      bool show_followup = (!is_miss && !hero_sched && g_app.eta_count > 0 &&
                            g_app.etas[0].sec_left <= 180 &&
                            g_app.hero_next_sec > g_app.etas[0].sec_left + 60);
#else
      const bool show_followup = false;
#endif
      graphics_context_set_text_color(ctx, hero_fg);
      int16_t ey = (arrived && !show_followup)
          ? (cy_full - (hb_is_large() ? 18 : 15))
          : (cy_full - (hb_is_large() ? 29 : 23));
      graphics_draw_text(ctx, eta_txt, ef_full, GRect(tx, ey, tw, hb_is_large() ? 34 : 28),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
#ifndef PBL_PLATFORM_APLITE
      if (arrived && show_followup) {
        char next_txt[20];
        int next_mins = (g_app.hero_next_sec + 30) / 60;
        if (next_mins < 1) next_mins = 1;
        snprintf(next_txt, sizeof(next_txt), "Next in %dm", next_mins);
        GFont nf = df_full;
        int16_t ny = cy_full + (hb_is_large() ? 2 : 1);
        int16_t nh = hb_is_large() ? 26 : 20;
        GSize nsz = graphics_text_layout_get_content_size(next_txt, nf, GRect(0, 0, 200, 28),
                                                          GTextOverflowModeFill, GTextAlignmentLeft);
        if (nsz.w > tw) {
          nf = hb_is_large() ? g_app.f_18 : g_app.f_14;
          ny = cy_full + (hb_is_large() ? 5 : 4);
          nh = hb_is_large() ? 20 : 16;
        }
        graphics_draw_text(ctx, next_txt, nf, GRect(tx, ny, tw, nh),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      } else
#endif
      if (!arrived) {
#ifndef PBL_PLATFORM_APLITE
        if (show_followup) {
          int gap_mins = (g_app.hero_next_sec - g_app.etas[0].sec_left + 30) / 60;
          if (gap_mins < 1) gap_mins = 1;
          char gap_txt[10];
          snprintf(gap_txt, sizeof(gap_txt), "+%dm", gap_mins);
          GFont gf = hb_is_large() ? g_app.f_18 : g_app.f_14;
          GSize esz = graphics_text_layout_get_content_size(eta_txt, ef_full, GRect(0, 0, 140, 34),
                                                            GTextOverflowModeFill, GTextAlignmentLeft);
          GSize gsz = graphics_text_layout_get_content_size(gap_txt, gf, GRect(0, 0, 80, 24),
                                                            GTextOverflowModeFill, GTextAlignmentLeft);
          int16_t gx = tx + esz.w + 4;
          if (gx + gsz.w <= right_edge) {
            int16_t gy = ey + (hb_is_large() ? 9 : 8);
            graphics_draw_text(ctx, gap_txt, gf, GRect(gx, gy, gsz.w + 2, hb_is_large() ? 22 : 18),
                               GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
          }
        }
#endif
        GFont df = df_full;
        int16_t dy = cy_full + (hb_is_large() ? 2 : 1);
        int16_t dh = hb_is_large() ? 26 : 20;
        GSize dsz = graphics_text_layout_get_content_size(dest_txt, df, GRect(0, 0, 300, 28),
                                                          GTextOverflowModeFill, GTextAlignmentLeft);
        if (dsz.w > tw) {
          df = hb_is_large() ? g_app.f_18 : g_app.f_14;
          dy = cy_full + (hb_is_large() ? 5 : 4);
          dh = hb_is_large() ? 20 : 16;
        }
        // Strict single-line height prevents wrapping onto a half-clipped 2nd line above the divider!
        graphics_draw_text(ctx, dest_txt, df,
                           GRect(tx, dy, tw, dh),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
    }
#ifndef PBL_PLATFORM_APLITE
    else {
      // Mid-transition morph frame (smoothly shrinks badge and glides ETA + destination into place)
      if (compact) {
        int16_t bw = 0;
        hb_chip_ring(hero_ring);
        hb_draw_route_badge_small(ctx, cur_cx - cur_rad, cur_cy, h_route, badge_bg, badge_fg, &bw);
      } else {
        hb_chip_ring(hero_ring);
        hb_draw_route_badge_hero(ctx, GPoint(cur_cx, cur_cy), cur_rad, h_route, badge_bg, badge_fg);
      }

      GFont ef = compact ? (hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold)
                         : (hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold);
      GFont df = hb_is_large() ? g_app.f_18 : g_app.f_14;

      int16_t tx_full = cx_full + badge_hw + hero_gap;
      int16_t tx_cmp  = cx_cmp + rad_cmp + 6;
      int16_t ex = tx_full + (int16_t)(((int32_t)(tx_cmp - tx_full) * p) / 100);
      int16_t ey_full = arrived ? (cy_full - (hb_is_large() ? 18 : 15)) : (cy_full - (hb_is_large() ? 29 : 23));
      int16_t ey_cmp  = cy_cmp  - (hb_is_large() ? 16 : 12);
      int16_t ey = ey_full + (int16_t)(((int32_t)(ey_cmp - ey_full) * p) / 100);

      GSize esz = graphics_text_layout_get_content_size(eta_txt, ef, GRect(0, 0, 96, 34),
                                                        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
      int16_t dx_cmp = tx_cmp + esz.w + (hb_is_large() ? 5 : 4);
      int16_t dy_full = cy_full + (hb_is_large() ? 5 : 4);
      int16_t dy_cmp  = cy_cmp  - (hb_is_large() ? 11 : 8);
      int16_t dx = tx_full + (int16_t)(((int32_t)(dx_cmp - tx_full) * p) / 100);
      int16_t dy = dy_full + (int16_t)(((int32_t)(dy_cmp - dy_full) * p) / 100);

      graphics_context_set_text_color(ctx, hero_fg);
      graphics_draw_text(ctx, eta_txt, ef, GRect(ex, ey, b.size.w - ex - 4, 34),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      int16_t dw = b.size.w - dx - list_x;
      if (!arrived && dw > 16) {
        graphics_draw_text(ctx, dest_txt, df, GRect(dx, dy, dw, hb_is_large() ? 20 : 16),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
    }
#endif
  }

  // Divider + Next up white lower zone (STRAIGHT vertical alignment on Round — zero warp!)
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, b.size.h - div_y), 0, GCornerNone);
  if (!color_hero) {
    graphics_context_set_fill_color(ctx, GColorBlack);
    graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, 1), 0, GCornerNone);
  }

  graphics_context_set_text_color(ctx, GColorBlack);
  GFont nuf = PBL_IF_ROUND_ELSE(
      hb_is_large() ? g_app.f_24_bold : g_app.f_14_bold,
      hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold);
  int16_t nuf_y = div_y + (hb_is_large() ? 4 : 3);
  graphics_draw_text(ctx, "Next up", nuf,
                     GRect(list_x, nuf_y, 104, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  // Draw Next up rows starting from index 1 (or 0 if pin/save miss so all live routes appear)
  int start_idx = is_miss ? 0 : 1;
  int row_h = PBL_IF_ROUND_ELSE(hb_is_large() ? 36 : 26, hb_is_large() ? 34 : 26);
  int row_gap = PBL_IF_ROUND_ELSE(hb_is_large() ? 6 : 3, hb_is_large() ? 5 : 4);
  int16_t sel_pad = PBL_IF_ROUND_ELSE(hb_is_large() ? 5 : 3, hb_is_large() ? 5 : 4);
  int row_stride = row_h + row_gap;
  int first_row = start_idx;
  if (s_focus_idx > start_idx + 1) {
    first_row = s_focus_idx - 1;
  }

  // Generous header gap + airy row spacing with natural bottom peek cue
  int16_t y = div_y + PBL_IF_ROUND_ELSE(hb_is_large() ? 36 : 22, hb_is_large() ? 28 : 21);
  int16_t y_full_limit = PBL_IF_ROUND_ELSE(b.size.h - 10, b.size.h);
  int16_t avail_h = (y_full_limit - y) - (s_focus_idx > 0 ? sel_pad * 2 : 0);
  int full_vis = (avail_h > 0) ? (avail_h / row_stride) : 1;
  if (full_vis < 1) full_vis = 1;
  int hidden_below = g_app.eta_count - (first_row + full_vis);
  if (hidden_below > 0) {
    char more_buf[16];
    snprintf(more_buf, sizeof(more_buf), "+%d more", hidden_below);
    GFont more_f = hb_is_large() ? g_app.f_18 : g_app.f_14;
    int16_t more_w = hb_is_large() ? 84 : 64;
    // Baseline-align "+N more" with "Next up" (G24B+4 -> G18+10 on gabbro; G18B+4 -> G18+4 on emery)
    int16_t more_y = div_y + PBL_IF_ROUND_ELSE(hb_is_large() ? 10 : 3, hb_is_large() ? 4 : 3);
    graphics_draw_text(ctx, more_buf, more_f,
                       GRect(b.size.w - list_x - more_w, more_y, more_w, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
  }

  int16_t y_peek_limit = b.size.h - 4;
  for (int i = first_row; i < g_app.eta_count && y < y_peek_limit; i++) {
    bool is_sel = (s_focus_idx > 0 && i == s_focus_idx);
    int16_t cur_h = is_sel ? (row_h + sel_pad * 2) : row_h;
    int16_t row_cy = y + cur_h / 2;
    GColor rbg = is_sel ? hb_accent_color() : GColorWhite;
    GColor rfg = is_sel ? GColorWhite : GColorBlack;
    GColor bbg = is_sel ? GColorWhite : GColorBlack;
    GColor bfg = is_sel ? hb_accent_color() : GColorWhite;

    if (is_sel) {
      graphics_context_set_fill_color(ctx, rbg);
      graphics_fill_rect(ctx, GRect(0, y, b.size.w, cur_h), 0, GCornerNone);
    }

    int16_t bw = 0;
#ifndef PBL_PLATFORM_APLITE
    bool row_sched = (g_app.etas[i].dir & HB_ETA_SCHEDULED) != 0;
#endif
    hb_chip_ring((g_app.etas[i].dir & HB_DIR_INBOUND) != 0);
    hb_draw_route_badge_small(ctx, list_x, row_cy, g_app.etas[i].route, bbg, bfg, &bw);

    const char *d_line = g_app.etas[i].dest;
    char e_short[10];
    format_eta_short(g_app.etas[i].sec_left, e_short, sizeof(e_short));

    graphics_context_set_text_color(ctx, rfg);
    GFont ndf = PBL_IF_ROUND_ELSE(hb_is_large() ? g_app.f_24 : g_app.f_18, g_app.f_18);
    GFont nef = PBL_IF_ROUND_ELSE(hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold, g_app.f_18_bold);
    int16_t tx = list_x + bw + (hb_is_large() ? 8 : 6);
    int16_t eta_w = (nef == g_app.f_24_bold) ? 46 : 38;
#ifndef PBL_PLATFORM_APLITE
    int16_t clk_r = hb_is_large() ? 5 : 4;
    int16_t sched_extra = row_sched ? (clk_r * 2 + 5) : 0;
    int16_t dw = b.size.w - tx - list_x - eta_w - sched_extra - 4;
#else
    int16_t dw = b.size.w - tx - list_x - eta_w - 4;
#endif
    if (dw > 16) {
      int16_t d_yoff = (ndf == g_app.f_24) ? 17 : 12;
      int16_t d_h = (ndf == g_app.f_24) ? 26 : 20;
      if (ndf == g_app.f_24) {
        GSize dsz = graphics_text_layout_get_content_size(d_line, ndf, GRect(0, 0, 300, 28),
                                                          GTextOverflowModeFill, GTextAlignmentLeft);
        if (dsz.w > dw) {
          ndf = g_app.f_18;
          d_yoff = 12;
          d_h = 20;
        }
      }
      graphics_draw_text(ctx, d_line, ndf,
                         GRect(tx, row_cy - d_yoff, dw, d_h),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    }
#ifndef PBL_PLATFORM_APLITE
    if (row_sched) {
      GSize esz = graphics_text_layout_get_content_size(e_short, nef, GRect(0, 0, eta_w, 28),
                                                        GTextOverflowModeFill, GTextAlignmentRight);
      int16_t clk_cx = (b.size.w - list_x) - esz.w - clk_r - 4;
      hb_draw_clock_icon(ctx, GPoint(clk_cx, row_cy), rfg, true);
    }
#endif
    int16_t e_yoff = (nef == g_app.f_24_bold) ? 17 : 12;
    int16_t e_h = (nef == g_app.f_24_bold) ? 26 : 20;
    graphics_draw_text(ctx, e_short, nef,
                       GRect(b.size.w - list_x - eta_w, row_cy - e_yoff, eta_w, e_h),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
    y += cur_h + row_gap;
  }
}

// =============================================================================
// Native Pebble ActionMenu on Tracker (SELECT on Upcoming)
// =============================================================================

static void trk_am_action_cb(uintptr_t act) {
  const char *rt = hero_route_code();

  if (act == 1) {
    // Refresh now
    s_poll_elapsed = 0;
    hb_comm_request_stop_eta(g_app.active_stop_id, true);
  } else if (act == 2) {
    // Pin / Unpin route (+ insert/delete Local Timeline Pin with BUS_PIN icon)
    if (g_app.pinned_route[0] && strcmp(g_app.pinned_route, rt) == 0) {
      hb_comm_request_timeline_unpin(rt);
      g_app.pinned_route[0] = '\0';
      s_pin_requested = false;
      hb_am_set_result_window(create_result_window(false, "Unpinned", "Timeline reminder\nremoved"));
    } else if (rt[0]) {
      snprintf(g_app.pinned_route, sizeof(g_app.pinned_route), "%s", rt);
      if (g_app.eta_count > 0) {
        s_pin_requested = true;
        hb_comm_request_timeline_pin(rt, g_app.active_stop_name, g_app.etas[0].dest, g_app.etas[0].sec_left);
      }
      hb_am_set_result_window(create_result_window(false, "Pinned", "Timeline reminder\nset"));
    }
  } else if (act == 3) {
    // Save this route (both ways: Forward + Return)
    if (rt[0]) {
      const char *od = (g_app.eta_count > 0 && g_app.etas[0].out_dest[0]) ? g_app.etas[0].out_dest : "Forward";
      const char *id = (g_app.eta_count > 0 && g_app.etas[0].in_dest[0])  ? g_app.etas[0].in_dest  : "Return";
      hb_saved_add_both(rt, od, id, g_app.active_stop_name);
      hb_am_set_result_window(create_result_window(true, "Saved", "Saved to Home\non both ways"));
    }
  } else if (act == 4) {
    hb_saved_remove_dir(rt, HB_DIR_OUTBOUND);
    if (!hb_saved_has_any() && hb_find_window_is_open()) {
      hb_saved_window_remove();
    }
  } else if (act == 5) {
    hb_saved_remove_dir(rt, HB_DIR_INBOUND);
    if (!hb_saved_has_any() && hb_find_window_is_open()) {
      hb_saved_window_remove();
    }
  } else if (act == 6) {
    hb_saved_remove_all(rt);
    if (!hb_saved_has_any() && hb_find_window_is_open()) {
      hb_saved_window_remove();
    }
  }
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}

static void open_tracker_action_menu(void) {
  const char *rt = hero_route_code();
  int sidx = hb_saved_find(rt);
  bool is_pinned = (rt[0] && strcmp(g_app.pinned_route, rt) == 0);

  hb_am_begin(5);
  hb_am_add("Refresh now", trk_am_action_cb, 1);

  if (rt[0]) {
    snprintf(s_am_pin_lbl, sizeof(s_am_pin_lbl), "%s (%s)", is_pinned ? "Unpin" : "Pin", rt);
    hb_am_add(s_am_pin_lbl, trk_am_action_cb, 2);

    if (sidx < 0) {
      hb_am_add("Save this route", trk_am_action_cb, 3);
    } else {
      hb_am_add_remove_route_items(&g_app.saved[sidx], trk_am_action_cb, 4, 5, 6);
    }
  }

  hb_am_open(NULL);
}

// =============================================================================
// Button Handlers (UP/DOWN scroll Next up + smooth collapse; SELECT promote/menu)
// =============================================================================

static void trk_down_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.tracker_loading || g_app.eta_count <= 1) return;
  if (s_focus_idx < g_app.eta_count - 1) {
    s_focus_idx++;
#ifndef PBL_PLATFORM_APLITE
    scroll_touched();
#endif
    animate_collapse_to(100);
  }
}

static void trk_up_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.tracker_loading) return;
  if (s_focus_idx > 0) {
    s_focus_idx--;
#ifndef PBL_PLATFORM_APLITE
    scroll_touched();
#endif
    animate_collapse_to(s_focus_idx == 0 ? 0 : 100);
  }
}

static void trk_select_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.tracker_loading) return;
  if (s_focus_idx > 0 && s_focus_idx < g_app.eta_count) {
    // Promote focused Next up bus into Upcoming hero and expand smoothly
    HbBusEta chosen = g_app.etas[s_focus_idx];
    for (int i = s_focus_idx; i > 0; i--) {
      g_app.etas[i] = g_app.etas[i - 1];
    }
    g_app.etas[0] = chosen;
#ifndef PBL_PLATFORM_APLITE
    g_app.hero_next_sec = 0;
#endif
    s_focus_idx = 0;
    s_alert_2m_fired = false;
    s_alert_0m_fired = false;
    s_pin_requested = false;
    s_arrived_hold_sec = 0;
    s_dismissed_route[0] = '\0';
    s_dismissed_ts = 0;
    s_hero_confirmed_near = (!(g_app.etas[0].dir & HB_ETA_SCHEDULED) && g_app.etas[0].sec_left <= 45);
    animate_collapse_to(0);
    return;
  }
  open_tracker_action_menu();
}

#ifndef PBL_PLATFORM_APLITE
// UP/DOWN use repeating clicks (instant scroll, hold-to-scroll) and the shortcuts are detected by hand so
// scrolling never waits for a double-tap / long-press timeout:
//  - hold UP at the top / hold DOWN at the bottom   -> jump to the opposite-side stop (2 s guard)
// A hold only counts if it STARTED at that edge, so holding to scroll to the end never fires it.
static bool s_hold_edge = false;

static void do_opposite_stop(void) {
  time_t now = time(NULL);
  if (now - s_last_quick < 2) return;
  s_last_quick = now;
  hb_comm_request_opposite_stop(g_app.active_stop_id);
  flash_start();
}

// Raw press/release events (the SDK's click counter is shared across quick presses, so it can't tell a
// second tap from a hold). One timer drives hold-to-scroll (first step after 500 ms, then every 150 ms) or,
// for a hold that began at the right edge, the opposite-stop jump after 800 ms.
static AppTimer *s_btn_timer = NULL;
static ButtonId s_btn_id = BUTTON_ID_UP;

static void btn_timer_cb(void *d) {
  (void)d;
  s_btn_timer = NULL;
  if (s_hold_edge) {
    do_opposite_stop();
    return;
  }
  if (s_btn_id == BUTTON_ID_UP) trk_up_click(NULL, NULL); else trk_down_click(NULL, NULL);
  s_btn_timer = app_timer_register(150, btn_timer_cb, NULL);
}

static void btn_timer_stop(void) {
  if (s_btn_timer) { app_timer_cancel(s_btn_timer); s_btn_timer = NULL; }
}

static void btn_timer_start(ButtonId id) {
  btn_timer_stop();
  s_btn_id = id;
  s_btn_timer = app_timer_register(s_hold_edge ? 800 : 500, btn_timer_cb, NULL);
}

static void trk_up_down(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  s_hold_edge = shortcut_allowed() && s_focus_idx == 0;
  trk_up_click(NULL, NULL);
  btn_timer_start(BUTTON_ID_UP);
}

static void trk_down_down(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  s_hold_edge = shortcut_allowed() && s_focus_idx >= g_app.eta_count - 1;
  trk_down_click(NULL, NULL);
  btn_timer_start(BUTTON_ID_DOWN);
}

static void trk_btn_up(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  btn_timer_stop();
}

#endif

static void trk_click_config(void *ctx) {
  (void)ctx;
#ifndef PBL_PLATFORM_APLITE  // aplite: 24 KB RAM budget, keep the original button map
  window_raw_click_subscribe(BUTTON_ID_UP, trk_up_down, trk_btn_up, NULL);
  window_raw_click_subscribe(BUTTON_ID_DOWN, trk_down_down, trk_btn_up, NULL);
#else
  window_single_click_subscribe(BUTTON_ID_UP, trk_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, trk_down_click);
#endif
  window_single_click_subscribe(BUTTON_ID_SELECT, trk_select_click);
}

static bool alerts_muted(void) {
#if PBL_API_EXISTS(quiet_time_is_active)
  return quiet_time_is_active();
#else
  return false;
#endif
}

#ifndef PBL_PLATFORM_APLITE
static char s_last_title[HB_STOP_NAME_LEN];
static bool s_tap_subscribed = false;

static void trk_tap_handler(AccelAxisType axis, int32_t direction) {
  (void)axis; (void)direction;
  if (!s_trk_win || g_app.tracker_loading) return;
  time_t now = time(NULL);
  if (now - s_last_quick < 3) return;
  s_last_quick = now;
  s_poll_elapsed = 0;
  hb_comm_request_stop_eta(g_app.active_stop_id, true);
  flash_start();
}

static void tap_set_active(bool active) {
  if (active && !s_tap_subscribed) {
    accel_tap_service_subscribe(trk_tap_handler);
    s_tap_subscribed = true;
  } else if (!active && s_tap_subscribed) {
    accel_tap_service_unsubscribe();
    s_tap_subscribed = false;
  }
}
#endif

static void trk_win_appear(Window *w) {
  (void)w;
  hb_tick_set_active(true);
#ifndef PBL_PLATFORM_APLITE
  tap_set_active(true);
  if (s_marquee_max > 0 && !s_marquee_timer) {
    s_marquee_offset = 0;
    s_marquee_phase = 0;
    if (s_title_clip_layer) layer_mark_dirty(s_title_clip_layer);
    s_marquee_timer = app_timer_register(1500, marquee_tick_cb, NULL);
  }
#endif
}

static void trk_win_disappear(Window *w) {
  (void)w;
#ifndef PBL_PLATFORM_APLITE
  tap_set_active(false);
  btn_timer_stop();
  if (s_flash_timer) { app_timer_cancel(s_flash_timer); s_flash_timer = NULL; }
  if (s_settle_timer) { app_timer_cancel(s_settle_timer); s_settle_timer = NULL; }
  s_flash = false;
  s_scroll_settle = false;
  s_hold_edge = false;
#endif
  hb_tick_set_active(false);
  marquee_stop();
}

static void trk_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  s_trk_layer = layer_create(b);
  layer_set_update_proc(s_trk_layer, tracker_draw);
  layer_add_child(root, s_trk_layer);

#ifndef PBL_PLATFORM_APLITE
  s_title_clip_layer = layer_create(GRect(0, 0, b.size.w, 28));
  layer_set_update_proc(s_title_clip_layer, title_clip_draw);
  layer_add_child(root, s_title_clip_layer);

  hb_strcopy(s_last_title, sizeof(s_last_title), g_app.active_stop_name);
  setup_title_marquee();
  tap_set_active(true);
#endif
  window_set_click_config_provider(w, trk_click_config);
  hb_tick_set_active(true);
}

static void trk_win_unload(Window *w) {
  (void)w;
  hb_tick_set_active(false);
  marquee_stop();
#ifndef PBL_PLATFORM_APLITE
  tap_set_active(false);
  btn_timer_stop();
  if (s_flash_timer) { app_timer_cancel(s_flash_timer); s_flash_timer = NULL; }
  if (s_settle_timer) { app_timer_cancel(s_settle_timer); s_settle_timer = NULL; }
  s_flash = false;
  s_scroll_settle = false;
  s_hold_edge = false;
  if (s_collapse_anim) {
    animation_unschedule(s_collapse_anim);
    animation_destroy(s_collapse_anim);
    s_collapse_anim = NULL;
  }
  // Update subtle AppGlance subtitle in Launcher on exit (Timeline Pin is ONLY created when user explicitly taps Pin)
  if (g_app.eta_count > 0 && !is_pin_or_save_miss() && g_app.etas[0].sec_left > 60) {
    hb_strcopy(g_app.glance_route, sizeof(g_app.glance_route), g_app.etas[0].route);
    hb_strcopy(g_app.glance_stop, sizeof(g_app.glance_stop), g_app.active_stop_name);
    g_app.glance_arrival_ts = time(NULL) + g_app.etas[0].sec_left;
    hb_update_app_glance();
  }
  if (s_title_clip_layer) {
    layer_destroy(s_title_clip_layer);
    s_title_clip_layer = NULL;
  }
  s_last_title[0] = '\0';
#endif
  if (s_trk_layer) {
    layer_destroy(s_trk_layer);
    s_trk_layer = NULL;
  }
  window_destroy(s_trk_win);
  s_trk_win = NULL;
}

static void tracker_open_common(int32_t stop_id, const char *stop_name, uint8_t stop_dir, const char *filter_route) {
  g_app.active_stop_id = stop_id;
  s_last_stop_id = stop_id;
  hb_strcopy(g_app.active_stop_name, sizeof(g_app.active_stop_name), stop_name);
  g_app.active_stop_dir = stop_dir;
  hb_strcopy(g_app.active_filter_route, sizeof(g_app.active_filter_route), filter_route);
  s_focus_idx = 0;
  s_collapse_pct = 0;
  s_alert_2m_fired = false;
  s_alert_0m_fired = false;
  s_pin_requested = false;
  s_poll_elapsed = 0;
  s_arrived_hold_sec = 0;
  s_dismissed_route[0] = '\0';
  s_dismissed_ts = 0;
  s_last_clock_min = -1;
  s_last_stale = false;
  s_hero_confirmed_near = false;

  if (!s_trk_win) {
    s_trk_win = window_create();
    window_set_background_color(s_trk_win, GColorWhite);
    window_set_window_handlers(s_trk_win, (WindowHandlers) {
      .load = trk_win_load,
      .appear = trk_win_appear,
      .disappear = trk_win_disappear,
      .unload = trk_win_unload
    });
  }
#ifdef PBL_PLATFORM_APLITE
  window_stack_push(s_trk_win, false);
#else
  window_stack_push(s_trk_win, true);
#endif
}

void hb_tracker_window_push(int32_t stop_id, const char *stop_name, uint8_t stop_dir, const char *filter_route) {
  g_app.active_stop_routes[0] = '\0';
  g_app.active_stop_empty_reason = HB_EMPTY_CLOSED;
  g_app.tracker_loading = true;
  g_app.eta_count = 0;
#ifndef PBL_PLATFORM_APLITE
  g_app.hero_next_sec = 0;
#endif
  g_app.poll_sec = 20;
  g_app.last_eta_sync = time(NULL);
  g_app.offline_failed = false;
  tracker_open_common(stop_id, stop_name, stop_dir, filter_route);
  hb_comm_request_stop_eta(stop_id, false);
}

void hb_tracker_open_from_checking(int32_t stop_id, const char *stop_name, uint8_t stop_dir) {
  hb_checking_window_close();
  tracker_open_common(stop_id, stop_name, stop_dir, g_app.checking_route);
  hb_tracker_on_eta_update();
}

void hb_tracker_on_eta_update(void) {
  if (!s_trk_win) return;

  // If 0 live buses at stop, show schedule- & operator-aware status screen
  if (g_app.eta_count == 0) {
    HbErrorKind err = HB_ERR_NO_BUS;
    if (g_app.active_stop_empty_reason == HB_EMPTY_NO_GPS) {
      err = HB_ERR_NO_LIVE_GPS;
    } else if (g_app.active_stop_empty_reason == HB_EMPTY_NO_BUS_NOW) {
      err = HB_ERR_NO_BUS_NOW;
    }
    hb_error_window_push(err, true);
    return;
  }

  if (g_app.active_stop_id != s_last_stop_id) {
    // Jumped to a different stop (opposite side): reset per-stop alert/focus state
    // before s_dismissed_route filtering so an arriving bus on the new stop is never hidden
    if (s_last_stop_id != -1) {
      s_focus_idx = 0;
      s_collapse_pct = 0;
      s_alert_2m_fired = false;
      s_alert_0m_fired = false;
      s_pin_requested = false;
      s_arrived_hold_sec = 0;
      s_dismissed_route[0] = '\0';
      s_dismissed_ts = 0;
    }
    s_last_stop_id = g_app.active_stop_id;
  }

  // Suppress a just-departed bus from flashing back as "Arrived" on the next poll
  if (s_dismissed_route[0] && g_app.eta_count > 1) {
    time_t now = time(NULL);
    if (now - s_dismissed_ts < 35) {
      for (int i = 0; i < g_app.eta_count; i++) {
        if (strcmp(g_app.etas[i].route, s_dismissed_route) == 0 && g_app.etas[i].sec_left <= 30) {
          for (int j = i; j < g_app.eta_count - 1; j++) g_app.etas[j] = g_app.etas[j + 1];
          g_app.eta_count--;
          break;
        }
      }
    } else {
      s_dismissed_route[0] = '\0';
    }
  }

  // Promote pinned or saved-filter route to index 0 automatically
  const char *pref = g_app.pinned_route[0] ? g_app.pinned_route
                    : (g_app.active_filter_route[0] ? g_app.active_filter_route : NULL);
  if (pref) {
    for (int i = 1; i < g_app.eta_count; i++) {
      if (strcmp(g_app.etas[i].route, pref) == 0) {
        HbBusEta hit = g_app.etas[i];
        for (int j = i; j > 0; j--) g_app.etas[j] = g_app.etas[j - 1];
        g_app.etas[0] = hit;
#ifndef PBL_PLATFORM_APLITE
        g_app.hero_next_sec = 0;
#endif
        break;
      }
    }
  }

  s_hero_confirmed_near = (g_app.eta_count > 0 &&
                           !(g_app.etas[0].dir & HB_ETA_SCHEDULED) &&
                           g_app.etas[0].sec_left <= 45);
  s_last_stale = eta_is_stale();

#ifndef PBL_PLATFORM_APLITE
  if (g_app.resume_last_stop && g_app.active_stop_id > 0 && g_app.active_stop_name[0]) {
    hb_storage_save_last_stop(g_app.active_stop_id, g_app.active_stop_name, g_app.active_stop_dir);
  }
#endif

  if (s_focus_idx >= g_app.eta_count) {
    s_focus_idx = 0;
    s_collapse_pct = 0;
  }
  s_poll_elapsed = 0;
#ifndef PBL_PLATFORM_APLITE
  if (strcmp(s_last_title, g_app.active_stop_name) != 0) {
    hb_strcopy(s_last_title, sizeof(s_last_title), g_app.active_stop_name);
    setup_title_marquee();
  }
#endif
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}

void hb_tracker_on_second_tick(void) {
  if (!s_trk_win || !window_stack_contains_window(s_trk_win)) return;
  if (g_app.tracker_loading) return;

  // Fallback to error/offline if Bluetooth disconnects or >2m pass without fresh poll
  time_t now = time(NULL);
  if (!g_app.bt_connected || (g_app.offline_failed && (now - g_app.last_eta_sync) >= 120)) {
    hb_error_window_push(HB_ERR_OFFLINE, false);
    return;
  }

  bool need_redraw = false;
  bool stale = eta_is_stale();
  if (stale != s_last_stale) {
    s_last_stale = stale;
    need_redraw = true;
  }
  struct tm *t = localtime(&now);
  if (t && t->tm_min != s_last_clock_min) {
    s_last_clock_min = (int8_t)t->tm_min;
    need_redraw = true;
  }

  // Local watch-clock countdown between auto-refresh polls; only redraw LCD when visible minute changes
  for (int i = 0; i < g_app.eta_count; i++) {
    int16_t s = g_app.etas[i].sec_left;
    if (i == 0 && !s_hero_confirmed_near && s <= 31) {
      // Hold at "in 1m" until a live poll confirms <= 45s (prevents false Arrived alerts at red lights)
    } else if (s > 0) {
      g_app.etas[i].sec_left = s - 1;
      if (s == 31 || (i == 0 && s == 181) || (s >= 90 && (s % 60) == 30)) {
        need_redraw = true;
      }
    }
  }
#ifndef PBL_PLATFORM_APLITE
  if (g_app.hero_next_sec > 0) {
    int16_t ns = g_app.hero_next_sec;
    g_app.hero_next_sec = ns - 1;
    if (g_app.eta_count > 0 && g_app.etas[0].sec_left <= 180 && ns >= 90 && (ns % 60) == 30) {
      need_redraw = true;
    }
  }
#endif

  // Haptic arrival cues on hero bus + auto-advance after 12s showing "Arrived"
  if (g_app.eta_count > 0 && !is_pin_or_save_miss()) {
    int16_t sec = g_app.etas[0].sec_left;
    bool hero_sched = (g_app.etas[0].dir & HB_ETA_SCHEDULED) != 0;
    int16_t lead_sec = (int16_t)(g_app.alert_lead_min * 60);
    if (!s_alert_2m_fired && sec > 30 && sec <= lead_sec) {
      s_alert_2m_fired = true;
      light_enable_interaction();
      if (!alerts_muted()) vibes_double_pulse();
    }
    if (!hero_sched) {
      if (!s_alert_0m_fired && sec <= 30) {
        s_alert_0m_fired = true;
        light_enable_interaction();
        if (!alerts_muted()) {
          VibePattern pat = { .durations = s_arrived_pattern, .num_segments = 5 };
          vibes_enqueue_custom_pattern(pat);
        }
      }
      if (sec <= 30) {
        s_arrived_hold_sec++;
        if (s_arrived_hold_sec >= 12 && g_app.eta_count > 1) {
          // Auto-roll to the next upcoming bus after 12s showing "Arrived"
          hb_strcopy(s_dismissed_route, sizeof(s_dismissed_route), g_app.etas[0].route);
          s_dismissed_ts = now;
          for (int i = 0; i < g_app.eta_count - 1; i++) g_app.etas[i] = g_app.etas[i + 1];
          g_app.eta_count--;
#ifndef PBL_PLATFORM_APLITE
          g_app.hero_next_sec = 0;
#endif
          s_hero_confirmed_near = (g_app.eta_count > 0 &&
                                   !(g_app.etas[0].dir & HB_ETA_SCHEDULED) &&
                                   g_app.etas[0].sec_left <= 45);
          if (s_focus_idx > 0) {
            s_focus_idx--;
            if (s_focus_idx == 0) animate_collapse_to(0);
          }
          s_alert_2m_fired = false;
          s_alert_0m_fired = false;
          s_arrived_hold_sec = 0;
          need_redraw = true;
        }
      } else {
        s_arrived_hold_sec = 0;
      }
    } else {
      s_arrived_hold_sec = 0;
    }
  }

  // Automatic background refresh poll (default on; tighter inside 4m boarding window)
  s_poll_elapsed++;
  int16_t target_poll = g_app.poll_sec >= 10 ? g_app.poll_sec : 20;
  if (g_app.eta_count > 0 && g_app.etas[0].sec_left <= 240 && target_poll > 15) {
    target_poll = 15;
  }
  if (s_poll_elapsed >= target_poll) {
    s_poll_elapsed = 0;
    hb_comm_request_stop_eta(g_app.active_stop_id, false);
  }

  if (need_redraw && s_trk_layer) layer_mark_dirty(s_trk_layer);
}
