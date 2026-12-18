#include "hanoibus.h"
#include <string.h>

static Window *s_trk_win;
static Layer  *s_trk_layer;
static Layer  *s_title_clip_layer;

// Adaptive top-bar stop title + gentle horizontal marquee when overflowing
#ifndef PBL_PLATFORM_APLITE
static AppTimer *s_marquee_timer;
#endif
static GFont     s_title_font;
static int16_t   s_title_tw = 0;
static int16_t   s_title_arrow_x = 0;
static int16_t   s_title_arrow_y = 0;
static int16_t   s_marquee_offset = 0;
static int16_t   s_marquee_max = 0;
static uint8_t   s_marquee_phase = 0; // 0=hold start, 1=scrolling, 2=hold end

// Focus: 0 = Upcoming hero, 1..N-1 = Next up row index
static int s_focus_idx = 0;

// Smooth stock Pebble Animation for hero <-> compact multi-route collapse (0..100)
static int16_t s_collapse_pct = 0;
static int16_t s_collapse_from = 0;
static int16_t s_collapse_to = 0;
static Animation *s_collapse_anim;

// Alert & poll tracking
static bool s_alert_2m_fired = false;
static bool s_alert_0m_fired = false;
static bool s_pin_requested = false;
static int16_t s_poll_elapsed = 0;
static int16_t s_arrived_hold_sec = 0;

// Native ActionMenu + Stock Result Window ("Pinned" / "Saved")
static ActionMenu *s_trk_am;
static ActionMenuLevel *s_trk_am_root;
static Window *s_res_win;
static Layer  *s_res_layer;
static AppTimer *s_res_timer;
static bool s_res_is_save; // true = Saved, false = Pinned
static char s_res_title[24];
static char s_res_sub[48];

// Dynamic ActionMenu label buffers (must stay alive while menu is open)
static char s_am_pin_lbl[24];
static char s_am_out_lbl[36];
static char s_am_in_lbl[36];
static char s_am_all_lbl[28];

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

static void format_eta_hero(int16_t sec, char *buf, size_t len) {
  if (sec <= 30) {
    snprintf(buf, len, "Arrived");
  } else {
    int mins = (sec + 30) / 60;
    if (mins < 1) mins = 1;
    snprintf(buf, len, "in %dm", mins);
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

static void animate_collapse_to(int16_t target_pct) {
#ifdef PBL_PLATFORM_APLITE
  s_collapse_pct = target_pct;
  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
  return;
#endif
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
}

// =============================================================================
// Stock Pebble ActionMenu Result Window ("Pinned" / "Saved")
// =============================================================================

static void res_timer_cb(void *ctx) {
  (void)ctx;
  s_res_timer = NULL;
  if (s_res_win && window_stack_contains_window(s_res_win)) {
    window_stack_remove(s_res_win, true);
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
  bool is_opp = hb_strip_opposite_prefix(g_app.active_stop_name, &disp);
  int16_t opp_adv = is_opp ? (hb_is_large() ? 17 : 14) : 0;

  int16_t clip_x, clip_y, clip_w, clip_h;

#if defined(PBL_ROUND)
  int16_t ty_big   = hb_is_large() ? 17 : 16;
  int16_t ty_small = hb_is_large() ? 21 : 18;
  // Real circular chord width at text cap-height so arrow + title never touch the bezel
  int16_t safe_inset = hb_round_inset(ty_big + 5, b);
  int16_t avail_w = b.size.w - 2 * safe_inset;
  int16_t max_tw = avail_w - 13; // 13px reserved for vector direction arrow
  if (max_tw < 48) max_tw = 48;

  GSize sz = graphics_text_layout_get_content_size(
      disp, tf_big, GRect(0, 0, 500, 32),
      GTextOverflowModeFill, GTextAlignmentLeft);
  if (opp_adv + sz.w <= max_tw) {
    s_title_font = tf_big;
    s_title_tw = opp_adv + sz.w;
    clip_y = ty_big;
    clip_h = hb_is_large() ? 27 : 21;
    s_title_arrow_y = ty_big + (hb_is_large() ? 10 : 7);
  } else {
    s_title_font = tf_small;
    sz = graphics_text_layout_get_content_size(
        disp, tf_small, GRect(0, 0, 500, 28),
        GTextOverflowModeFill, GTextAlignmentLeft);
    s_title_tw = opp_adv + sz.w;
    clip_y = ty_small;
    clip_h = hb_is_large() ? 22 : 18;
    s_title_arrow_y = ty_small + (hb_is_large() ? 7 : 5);
  }

  if (s_title_tw <= max_tw) {
    int16_t total_w = 13 + s_title_tw;
    int16_t sx = (b.size.w - total_w) / 2;
    s_title_arrow_x = sx;
    clip_x = sx + 13;
    clip_w = s_title_tw + 2;
  } else {
    s_title_arrow_x = safe_inset;
    clip_x = safe_inset + 13;
    clip_w = max_tw;
    s_marquee_max = s_title_tw - max_tw + 4;
  }
#else
  int16_t max_tw = b.size.w - 38; // 18px left (arrow) + 20px right (mini bus icon)
  s_title_arrow_x = 5;
  s_title_arrow_y = (bar_h - 9) / 2;
  clip_x = 18;

  GSize sz = graphics_text_layout_get_content_size(
      disp, tf_big, GRect(0, 0, 500, 32),
      GTextOverflowModeFill, GTextAlignmentLeft);
  if (opp_adv + sz.w <= max_tw) {
    s_title_font = tf_big;
    s_title_tw = opp_adv + sz.w;
    clip_y = 0;
    clip_h = bar_h;
  } else {
    s_title_font = tf_small;
    sz = graphics_text_layout_get_content_size(
        disp, tf_small, GRect(0, 0, 500, 28),
        GTextOverflowModeFill, GTextAlignmentLeft);
    s_title_tw = opp_adv + sz.w;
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
#ifndef PBL_PLATFORM_APLITE
  if (s_marquee_max > 0) {
    s_marquee_timer = app_timer_register(1500, marquee_tick_cb, NULL);
  }
#endif
}

static void title_clip_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, hb_accent_color());
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  if (!g_app.active_stop_name[0] || !s_title_font) return;

  const char *disp = g_app.active_stop_name;
  bool is_opp = hb_strip_opposite_prefix(g_app.active_stop_name, &disp);
  int16_t opp_w = is_opp ? (hb_is_large() ? 13 : 10) : 0;
  int16_t opp_adv = is_opp ? (opp_w + 4) : 0;

  if (is_opp) {
    int16_t cy = (s_title_font == g_app.f_24_bold) ? 15 : ((s_title_font == g_app.f_18_bold) ? 11 : 9);
    hb_draw_opposite_icon(ctx, -s_marquee_offset, cy, opp_w, GColorWhite);
  }

  graphics_context_set_text_color(ctx, GColorWhite);
  int16_t draw_w = (s_title_tw > b.size.w ? s_title_tw : b.size.w) + 8;
  graphics_draw_text(ctx, disp, s_title_font,
                     GRect(-s_marquee_offset + opp_adv, 0, draw_w, b.size.h + 4),
                     GTextOverflowModeFill, GTextAlignmentLeft, NULL);
}

static void draw_top_bar(GContext *ctx, GRect b, int16_t bar_h, GColor bar_bg, GColor bar_fg) {
  graphics_context_set_fill_color(ctx, bar_bg);
  graphics_fill_rect(ctx, GRect(0, 0, b.size.w, bar_h), 0, GCornerNone);

#if defined(PBL_ROUND)
  hb_draw_mini_bus(ctx, GPoint(b.size.w / 2 - 5, 5), bar_fg);
#else
  hb_draw_mini_bus(ctx, GPoint(b.size.w - 15, (bar_h - 12) / 2), bar_fg);
#endif
  hb_draw_arrow(ctx, GPoint(s_title_arrow_x, s_title_arrow_y), 9, g_app.active_stop_dir != 0, bar_fg);
}

static void draw_loading_skeleton(GContext *ctx, GRect b, int16_t bar_h, int16_t div_y) {
  bool color_hero = PBL_IF_COLOR_ELSE(true, false);
  GColor hero_bg = color_hero ? hb_accent_color() : GColorWhite;
  GColor hero_fg = color_hero ? GColorWhite : GColorBlack;

  graphics_context_set_fill_color(ctx, hero_bg);
  graphics_fill_rect(ctx, GRect(0, bar_h, b.size.w, div_y - bar_h), 0, GCornerNone);

  int16_t inset = hb_round_inset(bar_h + 12, b);
  char clk[12];
  format_clock(clk, sizeof(clk));
  graphics_context_set_text_color(ctx, hero_fg);
  graphics_draw_text(ctx, "Upcoming", hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold,
                     GRect(inset + 6, bar_h + 1, 118, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, clk, hb_is_large() ? g_app.f_18 : g_app.f_14,
                     GRect(b.size.w - inset - 68, bar_h + (hb_is_large() ? 5 : 4), 62, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);

  int16_t rad = hb_is_large() ? 29 : 23;
  int16_t cy = bar_h + (div_y - bar_h) / 2 + 12;
  int16_t cx = inset + rad + 8;
  graphics_context_set_fill_color(ctx, hero_fg);
  graphics_fill_circle(ctx, GPoint(cx, cy), rad);
  graphics_fill_rect(ctx, GRect(cx + rad + 10, cy - 12, b.size.w - (cx + rad + 10) - inset - 14, 12), 0, GCornerNone);
  graphics_fill_rect(ctx, GRect(cx + rad + 10, cy + 4, b.size.w - (cx + rad + 10) - inset - 28, 7), 0, GCornerNone);

  // Lower white skeleton
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, b.size.h - div_y), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, 1), 0, GCornerNone);

  int16_t ni = hb_round_inset(div_y + 12, b);
  graphics_context_set_text_color(ctx, GColorBlack);
  graphics_draw_text(ctx, "Next up", hb_is_large() ? g_app.f_18 : g_app.f_14,
                     GRect(ni + 6, div_y + 1, 80, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  int16_t r1y = div_y + 34;
  int16_t ni1 = hb_round_inset(r1y, b);
  graphics_fill_circle(ctx, GPoint(ni1 + 15, r1y), 10);
  graphics_fill_rect(ctx, GRect(ni1 + 32, r1y - 4, 62, 7), 0, GCornerNone);
}

static void tracker_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t bar_h = PBL_IF_ROUND_ELSE(hb_is_large() ? 48 : 38, hb_is_large() ? 28 : 22);
  // Enlarged Hero zone so primary ETA stands out boldly while Next up shows ~2.5 rows (natural scroll cue)
  int16_t full_div_y = PBL_IF_ROUND_ELSE(hb_is_large() ? 150 : 108, hb_is_large() ? 128 : 94);
  int16_t compact_div_y = bar_h + (hb_is_large() ? 52 : 42);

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

  // Subheader row: "Upcoming" / "Pinned [flag]" / "Saved [floppy]" + clock
  int16_t hi = hb_round_inset(bar_h + 12, b);
  char clk[12];
  format_clock(clk, sizeof(clk));

  const char *h_route = hero_route_code();
  bool is_pinned = (g_app.pinned_route[0] != '\0' && strcmp(g_app.pinned_route, h_route) == 0);
  bool is_saved  = (hb_saved_find(h_route) >= 0);
  bool is_miss   = is_pin_or_save_miss();

  const char *lbl = is_pinned ? "Pinned" : (is_saved ? "Saved" : "Upcoming");
  GFont lbl_f = compact
      ? (hb_is_large() ? g_app.f_18 : g_app.f_14)
      : (hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold);
  GFont clk_f = hb_is_large() ? g_app.f_18 : g_app.f_14;

  graphics_context_set_text_color(ctx, hero_fg);
  graphics_draw_text(ctx, lbl, lbl_f,
                     GRect(hi + 6, bar_h + (compact ? 1 : 0), 118, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  if (is_pinned || is_saved) {
    GSize lsz = graphics_text_layout_get_content_size(lbl, lbl_f, GRect(0, 0, 118, 28),
                                                      GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    int16_t ix = hi + (hb_is_large() ? 18 : 15) + lsz.w;
    int16_t iy = bar_h + (compact ? (hb_is_large() ? 12 : 10) : (hb_is_large() ? 15 : 12));
    if (is_pinned) {
      hb_draw_flag_icon(ctx, GPoint(ix, iy), hero_fg, true);
    } else {
      hb_draw_save_icon(ctx, GPoint(ix, iy), hero_fg, true);
    }
  }
  graphics_draw_text(ctx, clk, clk_f,
                     GRect(b.size.w - hi - 66, bar_h + (compact ? 1 : (hb_is_large() ? 5 : 4)), 60, 22),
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

    int16_t p = s_collapse_pct; // 0 = full hero, 100 = compact multi-route
    int16_t rad_full = hb_is_large() ? 29 : 23;
    int16_t cy_full  = bar_h + (full_div_y - bar_h) / 2 + (hb_is_large() ? 12 : 10);
    int16_t cy_cmp   = bar_h + (hb_is_large() ? 36 : 30);
    int16_t cx_full  = hb_round_inset(cy_full, b) + rad_full + (hb_is_large() ? 7 : 6);

#ifndef PBL_PLATFORM_APLITE
    // Smoothly interpolate badge radius & center during Upcoming <-> Multi-route animation
    int16_t rad_cmp  = hb_is_large() ? 13 : 10;
    int16_t cx_cmp   = hb_round_inset(cy_cmp, b) + rad_cmp + 6;
    int16_t cur_rad = rad_full - (int16_t)(((int32_t)(rad_full - rad_cmp) * p) / 100);
    int16_t cur_cx  = cx_full  + (int16_t)(((int32_t)(cx_cmp - cx_full) * p) / 100);
    int16_t cur_cy  = cy_full  + (int16_t)(((int32_t)(cy_cmp - cy_full) * p) / 100);
#endif

    if (p == 100) {
      // Settled Compact 1-line hero (busstops/multi-route)
      int16_t ci = hb_round_inset(cy_cmp, b);
      int16_t bw = 0;
      hb_draw_route_badge_small(ctx, ci + 6, cy_cmp, h_route, GColorBlack, GColorWhite, &bw);
      GFont ef = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
      // On Emery (Time 2) & Gabbro (Round 2), destination steps down gracefully if long
      GFont df = hb_is_large() ? g_app.f_24 : g_app.f_14;
      int16_t ex = ci + 11 + bw;
      GSize esz = graphics_text_layout_get_content_size(eta_txt, ef, GRect(0, 0, 96, 28),
                                                        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
      graphics_context_set_text_color(ctx, GColorBlack);
      graphics_draw_text(ctx, eta_txt, ef,
                         GRect(ex, cy_cmp - (hb_is_large() ? 16 : 12), esz.w + 4, 28),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      int16_t dx = ex + esz.w + (hb_is_large() ? 5 : 4);
      int16_t dw = b.size.w - dx - ci - 4;
      if (dw > 16) {
        int16_t dy_off = hb_is_large() ? 16 : 8;
        if (hb_is_large()) {
          GSize dsz = graphics_text_layout_get_content_size(dest_txt, df, GRect(0, 0, 300, 28),
                                                            GTextOverflowModeFill, GTextAlignmentLeft);
          if (dsz.w > dw) {
            df = g_app.f_18;
            dy_off = 11;
          }
        }
        graphics_draw_text(ctx, dest_txt, df,
                           GRect(dx, cy_cmp - dy_off, dw, 28),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
    } else if (p == 0) {
      // Settled Enlarged Full Hero (track1, track2, arrived, pinned, saved, save-miss)
      hb_draw_route_badge_hero(ctx, GPoint(cx_full, cy_full), rad_full, h_route, badge_bg, badge_fg);

      int16_t tx = cx_full + rad_full + (hb_is_large() ? 11 : 8);
      int16_t tw = b.size.w - tx - hb_round_inset(cy_full, b) - 4;
      graphics_context_set_text_color(ctx, hero_fg);
      bool arrived = (!is_miss && g_app.etas[0].sec_left <= 30);
      GFont ef = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
      int16_t ey = arrived ? (cy_full - (hb_is_large() ? 18 : 15)) : (cy_full - (hb_is_large() ? 29 : 23));
      graphics_draw_text(ctx, eta_txt, ef, GRect(tx, ey, tw, 36),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      if (!arrived) {
        GFont df = hb_is_large() ? g_app.f_24 : g_app.f_18;
        int16_t dy = cy_full + (hb_is_large() ? 2 : 1);
        GSize dsz = graphics_text_layout_get_content_size(dest_txt, df, GRect(0, 0, 300, 28),
                                                          GTextOverflowModeFill, GTextAlignmentLeft);
        if (dsz.w > tw) {
          df = hb_is_large() ? g_app.f_18 : g_app.f_14;
          dy = cy_full + (hb_is_large() ? 5 : 4);
        }
        graphics_draw_text(ctx, dest_txt, df,
                           GRect(tx, dy, tw, 28),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
    }
#ifndef PBL_PLATFORM_APLITE
    else {
      // Mid-transition morph frame (smoothly shrinks badge and glides ETA + destination into place)
      if (compact) {
        int16_t bw = 0;
        hb_draw_route_badge_small(ctx, cur_cx - cur_rad, cur_cy, h_route, badge_bg, badge_fg, &bw);
      } else {
        hb_draw_route_badge_hero(ctx, GPoint(cur_cx, cur_cy), cur_rad, h_route, badge_bg, badge_fg);
      }

      GFont ef = compact ? (hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold)
                         : (hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold);
      GFont df = hb_is_large() ? g_app.f_18 : g_app.f_14;

      int16_t tx_full = cx_full + rad_full + (hb_is_large() ? 11 : 8);
      int16_t tx_cmp  = cx_cmp + rad_cmp + 5;
      int16_t ex = tx_full + (int16_t)(((int32_t)(tx_cmp - tx_full) * p) / 100);
      int16_t ey_full = cy_full - (hb_is_large() ? 29 : 23);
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
      int16_t dw = b.size.w - dx - hb_round_inset(cur_cy, b) - 4;
      if (dw > 16) {
        graphics_draw_text(ctx, dest_txt, df, GRect(dx, dy, dw, 28),
                           GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
      }
    }
#endif
  }

  // Divider + Next up white lower zone
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, b.size.h - div_y), 0, GCornerNone);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, GRect(0, div_y, b.size.w, 1), 0, GCornerNone);

  int16_t ni = hb_round_inset(div_y + 10, b);
  graphics_context_set_text_color(ctx, GColorBlack);
  GFont nuf = compact
      ? (hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold)
      : (hb_is_large() ? g_app.f_18 : g_app.f_14);
  graphics_draw_text(ctx, "Next up", nuf,
                     GRect(ni + 6, div_y + 1, 96, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  // Draw Next up rows starting from index 1 (or 0 if pin/save miss so all live routes appear)
  int start_idx = is_miss ? 0 : 1;
  int row_h = hb_is_large() ? 30 : 22;
  int first_row = start_idx;
  if (s_focus_idx > start_idx + 1) {
    first_row = s_focus_idx - 1;
  }

  // Allow rows to draw past bottom so row 3 peeks halfway (~2.5 rows) as a natural scroll-down cue!
  int16_t y = div_y + (hb_is_large() ? 23 : 17);
  int16_t y_full_limit = PBL_IF_ROUND_ELSE(b.size.h - 10, b.size.h);
  int full_vis = (y_full_limit - y) / (row_h + 2);
  if (full_vis < 1) full_vis = 1;
  int hidden_below = g_app.eta_count - (first_row + full_vis);
  if (hidden_below > 0) {
    char more_buf[16];
    snprintf(more_buf, sizeof(more_buf), "+%d more", hidden_below);
    graphics_draw_text(ctx, more_buf, g_app.f_14,
                       GRect(b.size.w - ni - 66, div_y + (hb_is_large() ? 4 : 1), 60, 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
  }

  int16_t y_peek_limit = b.size.h - 4;
  for (int i = first_row; i < g_app.eta_count && y < y_peek_limit; i++) {
    bool is_sel = (s_focus_idx > 0 && i == s_focus_idx);
    int16_t row_cy = y + row_h / 2;
    int16_t clamp_cy = row_cy > (b.size.h - 14) ? (b.size.h - 14) : row_cy;
    int16_t ri = hb_round_inset(clamp_cy, b);
    GColor rbg = is_sel ? hb_accent_color() : GColorWhite;
    GColor rfg = is_sel ? GColorWhite : GColorBlack;
    GColor bbg = is_sel ? GColorWhite : GColorBlack;
    GColor bfg = is_sel ? hb_accent_color() : GColorWhite;

    if (is_sel) {
      graphics_context_set_fill_color(ctx, rbg);
      graphics_fill_rect(ctx, GRect(0, y, b.size.w, row_h), 0, GCornerNone);
    }

    int16_t bw = 0;
    hb_draw_route_badge_small(ctx, ri + 5, row_cy, g_app.etas[i].route, bbg, bfg, &bw);

    const char *d_line = g_app.etas[i].dest;
    char e_short[10];
    format_eta_short(g_app.etas[i].sec_left, e_short, sizeof(e_short));

    graphics_context_set_text_color(ctx, rfg);
    GFont ndf = hb_is_large() ? g_app.f_18 : g_app.f_14;
    GFont nef = hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold;
    int16_t tx = ri + 10 + bw;
    int16_t eta_w = hb_is_large() ? 38 : 30;
    int16_t dw = b.size.w - tx - ri - eta_w - 4;
    if (dw > 16) {
      int16_t d_off = hb_is_large() ? 22 : 16;
      if (hb_is_large()) {
        GSize dsz = graphics_text_layout_get_content_size(d_line, ndf, GRect(0, 0, 300, 24),
                                                          GTextOverflowModeFill, GTextAlignmentLeft);
        if (dsz.w > dw) {
          ndf = g_app.f_14;
          d_off = 17;
        }
      }
      graphics_draw_text(ctx, d_line, ndf,
                         GRect(tx, y + (row_h - d_off) / 2 - 1, dw, 24),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    }
    graphics_draw_text(ctx, e_short, nef,
                       GRect(b.size.w - ri - eta_w - 4, y + (row_h - (hb_is_large() ? 22 : 16)) / 2 - 1, eta_w, 24),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
    y += row_h + 2;
  }
}

// =============================================================================
// Native Pebble ActionMenu on Tracker (SELECT on Upcoming)
// =============================================================================

static void trk_am_action_cb(ActionMenu *am, const ActionMenuItem *item, void *ctx) {
  (void)ctx;
  uintptr_t act = (uintptr_t)action_menu_item_get_action_data(item);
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
      action_menu_set_result_window(am, create_result_window(false, "Unpinned", "Timeline reminder\nremoved"));
    } else if (rt[0]) {
      snprintf(g_app.pinned_route, sizeof(g_app.pinned_route), "%s", rt);
      if (g_app.eta_count > 0) {
        s_pin_requested = true;
        hb_comm_request_timeline_pin(rt, g_app.active_stop_name, g_app.etas[0].dest, g_app.etas[0].sec_left);
      }
      action_menu_set_result_window(am, create_result_window(false, "Pinned", "Timeline reminder\nset"));
    }
  } else if (act == 3) {
    // Save this route (both ways: Outbound + Inbound)
    if (rt[0]) {
      const char *od = (g_app.eta_count > 0 && g_app.etas[0].out_dest[0]) ? g_app.etas[0].out_dest : "Outbound";
      const char *id = (g_app.eta_count > 0 && g_app.etas[0].in_dest[0])  ? g_app.etas[0].in_dest  : "Inbound";
      hb_saved_add_both(rt, od, id, g_app.active_stop_name);
      action_menu_set_result_window(am, create_result_window(true, "Saved", "Saved to Home\non both ways"));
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

static void trk_am_closed_cb(ActionMenu *am, const ActionMenuItem *performed, void *ctx) {
  (void)am; (void)performed; (void)ctx;
  if (s_trk_am_root) {
    action_menu_hierarchy_destroy(s_trk_am_root, NULL, NULL);
    s_trk_am_root = NULL;
  }
  s_trk_am = NULL;
}

static void open_tracker_action_menu(void) {
  const char *rt = hero_route_code();
  int sidx = hb_saved_find(rt);
  bool is_pinned = (rt[0] && strcmp(g_app.pinned_route, rt) == 0);

  s_trk_am_root = action_menu_level_create(5);
  action_menu_level_add_action(s_trk_am_root, "Refresh now", trk_am_action_cb, (void *)1);

  if (rt[0]) {
    snprintf(s_am_pin_lbl, sizeof(s_am_pin_lbl), "%s (%s)", is_pinned ? "Unpin" : "Pin", rt);
    action_menu_level_add_action(s_trk_am_root, s_am_pin_lbl, trk_am_action_cb, (void *)2);

    if (sidx < 0) {
      action_menu_level_add_action(s_trk_am_root, "Save this route", trk_am_action_cb, (void *)3);
    } else {
      HbSavedRoute *sr = &g_app.saved[sidx];
      if (sr->dir_mask & HB_DIR_OUTBOUND) {
#if PBL_DISPLAY_WIDTH <= 144
        snprintf(s_am_out_lbl, sizeof(s_am_out_lbl), "Remove Out (%s)",
                 sr->out_dest[0] ? sr->out_dest : "Out");
#else
        snprintf(s_am_out_lbl, sizeof(s_am_out_lbl), "Remove Outbound (%s)",
                 sr->out_dest[0] ? sr->out_dest : "Out");
#endif
        action_menu_level_add_action(s_trk_am_root, s_am_out_lbl, trk_am_action_cb, (void *)4);
      }
      if (sr->dir_mask & HB_DIR_INBOUND) {
#if PBL_DISPLAY_WIDTH <= 144
        snprintf(s_am_in_lbl, sizeof(s_am_in_lbl), "Remove In (%s)",
                 sr->in_dest[0] ? sr->in_dest : "In");
#else
        snprintf(s_am_in_lbl, sizeof(s_am_in_lbl), "Remove Inbound (%s)",
                 sr->in_dest[0] ? sr->in_dest : "In");
#endif
        action_menu_level_add_action(s_trk_am_root, s_am_in_lbl, trk_am_action_cb, (void *)5);
      }
      snprintf(s_am_all_lbl, sizeof(s_am_all_lbl), "Remove route %s", rt);
      action_menu_level_add_action(s_trk_am_root, s_am_all_lbl, trk_am_action_cb, (void *)6);
    }
  }

  ActionMenuConfig cfg = (ActionMenuConfig) {
    .root_level = s_trk_am_root,
    .colors = { .background = GColorBlack, .foreground = GColorWhite },
    .align = ActionMenuAlignCenter,
    .did_close = trk_am_closed_cb
  };
  s_trk_am = action_menu_open(&cfg);
}

// =============================================================================
// Button Handlers (UP/DOWN scroll Next up + smooth collapse; SELECT promote/menu)
// =============================================================================

static void trk_down_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.tracker_loading || g_app.eta_count <= 1) return;
  if (s_focus_idx < g_app.eta_count - 1) {
    s_focus_idx++;
    animate_collapse_to(100);
  }
}

static void trk_up_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.tracker_loading) return;
  if (s_focus_idx > 0) {
    s_focus_idx--;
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
    s_focus_idx = 0;
    s_alert_2m_fired = false;
    s_alert_0m_fired = false;
    s_pin_requested = false;
    animate_collapse_to(0);
    return;
  }
  open_tracker_action_menu();
}

static void trk_click_config(void *ctx) {
  (void)ctx;
  window_single_click_subscribe(BUTTON_ID_UP, trk_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, trk_down_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, trk_select_click);
}

static char s_last_title[HB_STOP_NAME_LEN];

static void trk_win_appear(Window *w) {
  (void)w;
#ifndef PBL_PLATFORM_APLITE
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
  marquee_stop();
}

static void trk_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  s_trk_layer = layer_create(b);
  layer_set_update_proc(s_trk_layer, tracker_draw);
  layer_add_child(root, s_trk_layer);

  s_title_clip_layer = layer_create(GRect(0, 0, b.size.w, 28));
  layer_set_update_proc(s_title_clip_layer, title_clip_draw);
  layer_add_child(root, s_title_clip_layer);

  hb_strcopy(s_last_title, sizeof(s_last_title), g_app.active_stop_name);
  setup_title_marquee();
  window_set_click_config_provider(w, trk_click_config);
}

static void trk_win_unload(Window *w) {
  (void)w;
  marquee_stop();
  if (s_collapse_anim) {
    animation_unschedule(s_collapse_anim);
    animation_destroy(s_collapse_anim);
    s_collapse_anim = NULL;
  }
#ifndef PBL_PLATFORM_APLITE
  // Update subtle AppGlance subtitle in Launcher on exit (Timeline Pin is ONLY created when user explicitly taps Pin)
  if (g_app.eta_count > 0 && !is_pin_or_save_miss() && g_app.etas[0].sec_left > 60) {
    hb_strcopy(g_app.glance_route, sizeof(g_app.glance_route), g_app.etas[0].route);
    hb_strcopy(g_app.glance_stop, sizeof(g_app.glance_stop), g_app.active_stop_name);
    g_app.glance_arrival_ts = time(NULL) + g_app.etas[0].sec_left;
    hb_update_app_glance();
  }
#endif
  if (s_title_clip_layer) {
    layer_destroy(s_title_clip_layer);
    s_title_clip_layer = NULL;
  }
  if (s_trk_layer) {
    layer_destroy(s_trk_layer);
    s_trk_layer = NULL;
  }
  s_last_title[0] = '\0';
  window_destroy(s_trk_win);
  s_trk_win = NULL;
}

void hb_tracker_window_push(int32_t stop_id, const char *stop_name, uint8_t stop_dir, const char *filter_route) {
  g_app.active_stop_id = stop_id;
  hb_strcopy(g_app.active_stop_name, sizeof(g_app.active_stop_name), stop_name);
  g_app.active_stop_routes[0] = '\0';
  g_app.active_stop_no_live = false;
  g_app.active_stop_dir = stop_dir;
  hb_strcopy(g_app.active_filter_route, sizeof(g_app.active_filter_route), filter_route);
  g_app.tracker_loading = true;
  g_app.eta_count = 0;
  g_app.poll_sec = 20;
  g_app.last_eta_sync = time(NULL);
  g_app.offline_failed = false;
  s_focus_idx = 0;
  s_collapse_pct = 0;
  s_alert_2m_fired = false;
  s_alert_0m_fired = false;
  s_pin_requested = false;
  s_poll_elapsed = 0;
  s_arrived_hold_sec = 0;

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
  window_stack_push(s_trk_win, true);
  hb_comm_request_stop_eta(stop_id, false);
}

void hb_tracker_open_from_checking(int32_t stop_id, const char *stop_name, uint8_t stop_dir) {
  hb_checking_window_close();
  g_app.active_stop_id = stop_id;
  hb_strcopy(g_app.active_stop_name, sizeof(g_app.active_stop_name), stop_name);
  g_app.active_stop_dir = stop_dir;
  hb_strcopy(g_app.active_filter_route, sizeof(g_app.active_filter_route), g_app.checking_route);
  s_focus_idx = 0;
  s_collapse_pct = 0;
  s_alert_2m_fired = false;
  s_alert_0m_fired = false;
  s_pin_requested = false;
  s_poll_elapsed = 0;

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
  window_stack_push(s_trk_win, true);
  hb_tracker_on_eta_update();
}

void hb_tracker_on_eta_update(void) {
  if (!s_trk_win) return;

  // If 0 live buses at stop, show No live GPS (daytime with served routes) or No bus for now
  if (g_app.eta_count == 0) {
    bool has_routes = (g_app.active_stop_routes[0] != '\0' || g_app.active_filter_route[0] != '\0');
    hb_error_window_push((g_app.active_stop_no_live && has_routes) ? HB_ERR_NO_LIVE_GPS : HB_ERR_NO_BUS, true);
    return;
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
        break;
      }
    }
  }

  if (s_focus_idx >= g_app.eta_count) {
    s_focus_idx = 0;
    s_collapse_pct = 0;
  }
  s_poll_elapsed = 0;
  if (strcmp(s_last_title, g_app.active_stop_name) != 0) {
    hb_strcopy(s_last_title, sizeof(s_last_title), g_app.active_stop_name);
    setup_title_marquee();
  }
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

  // Local watch-clock countdown between auto-refresh polls (5m -> 4m -> 3m)
  for (int i = 0; i < g_app.eta_count; i++) {
    if (g_app.etas[i].sec_left > 0) {
      g_app.etas[i].sec_left--;
    }
  }

  // Haptic arrival cues on hero bus
  if (g_app.eta_count > 0 && !is_pin_or_save_miss()) {
    int16_t sec = g_app.etas[0].sec_left;
    int16_t lead_sec = (int16_t)(g_app.alert_lead_min * 60);
    if (!s_alert_2m_fired && sec > 30 && sec <= lead_sec) {
      s_alert_2m_fired = true;
      vibes_double_pulse();
    }
    if (!s_alert_0m_fired && sec <= 30) {
      s_alert_0m_fired = true;
      VibePattern pat = { .durations = s_arrived_pattern, .num_segments = 5 };
      vibes_enqueue_custom_pattern(pat);
    }
    if (sec <= 0) {
      s_arrived_hold_sec++;
      if (s_arrived_hold_sec >= 45 && g_app.eta_count > 1) {
        // Auto-roll to next bus after 45s at stop
        for (int i = 0; i < g_app.eta_count - 1; i++) g_app.etas[i] = g_app.etas[i + 1];
        g_app.eta_count--;
        s_alert_2m_fired = false;
        s_alert_0m_fired = false;
        s_arrived_hold_sec = 0;
      }
    }
  }

  // Automatic background refresh poll (default on; tighter near arrival)
  s_poll_elapsed++;
  int16_t target_poll = g_app.poll_sec >= 10 ? g_app.poll_sec : 20;
  if (g_app.eta_count > 0 && g_app.etas[0].sec_left <= 180 && target_poll > 15) {
    target_poll = 15;
  }
  if (s_poll_elapsed >= target_poll) {
    s_poll_elapsed = 0;
    hb_comm_request_stop_eta(g_app.active_stop_id, false);
  }

  if (s_trk_layer) layer_mark_dirty(s_trk_layer);
}
