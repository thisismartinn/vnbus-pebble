#include "hanoibus.h"
#include <string.h>

// =============================================================================
// 1. SavedRoutesWindow (start/saved + start/action-menu)
//    Shown on boot when >= 1 route is saved.
//    Row 0: "Find nearby..." -> jumps to FindWindow (/find).
//    Rows 1..N: Saved routes with Forward/Return arrows.
//      SELECT      -> CheckingWindow -> GPS-nearest stop for this route
//      Long-SELECT -> Native ActionMenu:
//                     Remove Forward (<dest>) / Remove route <X> / Remove Return (<dest>)
// =============================================================================

static Window *s_saved_win;
#ifdef PBL_PLATFORM_APLITE
static Layer *s_saved_layer;
#else
static MenuLayer *s_saved_menu;
#endif
static bool s_saved_am_open;
static char s_am_route[10];
static uint16_t s_saved_sel_row = 1;

static void saved_draw_header_rect(GContext *ctx, GRect b) {
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorBlack);
  GFont hf = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
#if defined(PBL_ROUND)
  const char *city_lbl = (g_app.active_city == HB_CITY_HCM) ? "HCMC" : "Hanoi";
  GFont cf = hb_is_large() ? g_app.f_18 : g_app.f_14;
  graphics_draw_text(ctx, city_lbl, cf,
                     GRect(0, b.origin.y + (hb_is_large() ? 30 : 16), b.size.w, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, "Saved routes", hf,
                     GRect(0, b.origin.y + (hb_is_large() ? 48 : 30), b.size.w, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
#elif !defined(PBL_PLATFORM_APLITE)
  const char *city_lbl = (g_app.active_city == HB_CITY_HCM) ? "HCMC" : "Hanoi";
  GFont cf = hb_is_large() ? g_app.f_18 : g_app.f_14;
  graphics_draw_text(ctx, "Saved routes", hf,
                     GRect(6, b.origin.y + (hb_is_large() ? 0 : 1), (b.size.w * 2) / 3, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, city_lbl, cf,
                     GRect(b.size.w / 2, b.origin.y + (hb_is_large() ? 5 : 4), b.size.w / 2 - 6, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
#else
  graphics_draw_text(ctx, "Saved routes", hf,
                     GRect(6, b.origin.y + 1, b.size.w - 12, 24),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
#endif
}

static void saved_draw_row_rect(GContext *ctx, GRect b, uint16_t row) {
  int16_t y0 = b.origin.y;
  bool sel = (row == s_saved_sel_row);
  GColor bg = sel ? hb_accent_color() : GColorWhite;
  GColor fg = sel ? GColorWhite : GColorBlack;

  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  int16_t inset = PBL_IF_ROUND_ELSE(hb_is_large() ? 40 : 24, hb_is_large() ? 8 : 5);
  int16_t arrow_sz = hb_is_large() ? 16 : 12;
  int16_t text_x = inset + arrow_sz + (hb_is_large() ? 8 : 5);

  if (row == 0) {
    // Row 0: Find nearby...
    GFont ff = hb_is_large() ? g_app.f_24 : g_app.f_18;
    int16_t fh = hb_is_large() ? 28 : 22;
    hb_draw_search_icon(ctx, GPoint(inset + arrow_sz / 2, y0 + b.size.h / 2), hb_is_large() ? 6 : 5, fg);
    graphics_context_set_text_color(ctx, fg);
    graphics_draw_text(ctx, "Find nearby...", ff,
                       GRect(text_x, y0 + (b.size.h - fh) / 2 - 2,
                             b.size.w - text_x - PBL_IF_ROUND_ELSE(24, 6), fh + 4),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    return;
  }

  int ridx = (int)row - 1;
  if (ridx < 0 || ridx >= g_app.saved_count) return;
  HbSavedRoute *sr = &g_app.saved[ridx];

  // Direction indicator (Forward ▲, Return ▼, or Both ▲▼)
  int16_t ax = inset;
  if (sr->dir_mask == HB_DIR_BOTH) {
    int16_t bh = hb_is_large() ? 24 : 20;
    hb_draw_both_arrows(ctx, GPoint(ax + (hb_is_large() ? 2 : 1), y0 + (b.size.h - bh) / 2), fg);
  } else {
    bool is_down = (sr->dir_mask == HB_DIR_INBOUND);
    hb_draw_arrow(ctx, GPoint(ax, y0 + (b.size.h - arrow_sz) / 2), arrow_sz, is_down, fg);
  }

  // Route badge (white on selected row, black on unselected row)
  GColor badge_bg = sel ? GColorWhite : GColorBlack;
  GColor badge_fg = sel ? hb_accent_color() : GColorWhite;
  int16_t badge_cy = y0 + (sel ? (hb_is_large() ? 25 : 20) : (b.size.h / 2));
  int16_t badge_w = 0;
  hb_draw_route_badge_small(ctx, text_x, badge_cy, sr->route, badge_bg, badge_fg, &badge_w);

  if (sel) {
    // Show nearest/last stop name subtitle right below badge with generous bottom breathing room
    const char *raw_sub = sr->last_stop[0] ? sr->last_stop : "Tap to locate nearest";
    const char *sub = raw_sub;
    bool is_opp = hb_strip_opposite_prefix(raw_sub, &sub);
    int16_t sub_y = y0 + (hb_is_large() ? 42 : 34);
    int16_t sub_x = text_x;
    if (is_opp) {
      int16_t opp_w = hb_is_large() ? 16 : 12;
      int16_t opp_y = sub_y + (hb_is_large() ? 9 : 6);
      hb_draw_opposite_icon(ctx, GPoint(sub_x, opp_y), fg);
      sub_x += opp_w + (hb_is_large() ? 5 : 4);
    }
    graphics_context_set_text_color(ctx, fg);
    GFont sf = hb_is_large() ? g_app.f_24 : g_app.f_18;
    graphics_draw_text(ctx, sub, sf,
                       GRect(sub_x, sub_y,
                             b.size.w - sub_x - PBL_IF_ROUND_ELSE(24, 6), hb_is_large() ? 28 : 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
}

static bool s_saved_empty_transition = false;

static void saved_am_action_cb(uintptr_t action) {
  if (action == 1) {
    hb_saved_remove_dir(s_am_route, HB_DIR_OUTBOUND);
  } else if (action == 2) {
    hb_saved_remove_dir(s_am_route, HB_DIR_INBOUND);
  } else if (action == 3) {
    hb_saved_remove_all(s_am_route);
  }
  if (!hb_saved_has_any()) {
    s_saved_empty_transition = true;
  }
}

static void saved_am_closed_cb(void) {
  s_saved_am_open = false;
  if (s_saved_empty_transition && !hb_saved_has_any()) {
    // No saved routes left -> push /find and remove SavedRoutesWindow so BACK exits cleanly
    s_saved_empty_transition = false;
    hb_find_window_push(true);
    hb_saved_window_remove();
  }
}

static void open_saved_route_menu(const HbSavedRoute *sr) {
  snprintf(s_am_route, sizeof(s_am_route), "%s", sr->route);
  hb_am_begin(3);
  hb_am_add_remove_route_items(sr, saved_am_action_cb, 1, 2, 3);
  s_saved_am_open = hb_am_open(saved_am_closed_cb);
}

#ifdef PBL_PLATFORM_APLITE
static void saved_layer_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  saved_draw_header_rect(ctx, GRect(0, 0, b.size.w, 24));
  int16_t y = 24;
  uint16_t total = (uint16_t)(1 + g_app.saved_count);
  for (uint16_t row = 0; row < total; row++) {
    int16_t h = (row == 0) ? 32 : ((row == s_saved_sel_row) ? 60 : 30);
    saved_draw_row_rect(ctx, GRect(0, y, b.size.w, h), row);
    y += h;
  }
}

static void saved_aplite_up(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_saved_sel_row > 0) {
    s_saved_sel_row--;
    if (s_saved_layer) layer_mark_dirty(s_saved_layer);
  }
}

static void saved_aplite_down(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_saved_sel_row < g_app.saved_count) {
    s_saved_sel_row++;
    if (s_saved_layer) layer_mark_dirty(s_saved_layer);
  }
}

static void saved_aplite_select(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_saved_sel_row == 0) {
    hb_find_window_push(false);
    return;
  }
  int ridx = (int)s_saved_sel_row - 1;
  if (ridx < 0 || ridx >= g_app.saved_count) return;
  HbSavedRoute *sr = &g_app.saved[ridx];
  hb_checking_window_push(sr->route, sr->dir_mask);
}

static void saved_aplite_long_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_saved_sel_row == 0) return;
  int ridx = (int)s_saved_sel_row - 1;
  if (ridx < 0 || ridx >= g_app.saved_count) return;
  open_saved_route_menu(&g_app.saved[ridx]);
}

static void saved_aplite_click_cfg(void *ctx) {
  (void)ctx;
  window_single_click_subscribe(BUTTON_ID_UP, saved_aplite_up);
  window_single_click_subscribe(BUTTON_ID_DOWN, saved_aplite_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, saved_aplite_select);
  window_long_click_subscribe(BUTTON_ID_SELECT, 500, saved_aplite_long_click, NULL);
}

static void saved_win_appear(Window *w) {
  (void)w;
  if (!hb_saved_has_any() && !s_saved_am_open && !s_saved_empty_transition) {
    hb_find_window_push(false);
    hb_saved_window_remove();
  }
}

static void saved_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  s_saved_sel_row = (g_app.saved_count > 0) ? 1 : 0;
  s_saved_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_saved_layer, saved_layer_draw);
  layer_add_child(root, s_saved_layer);
  window_set_click_config_provider(w, saved_aplite_click_cfg);
}

static void saved_win_unload(Window *w) {
  (void)w;
  if (s_saved_layer) {
    layer_destroy(s_saved_layer);
    s_saved_layer = NULL;
  }
  window_destroy(s_saved_win);
  s_saved_win = NULL;
}

void hb_saved_window_push(bool animated) {
  (void)animated;
  if (!s_saved_win) {
    s_saved_win = window_create();
    window_set_background_color(s_saved_win, GColorWhite);
    window_set_window_handlers(s_saved_win, (WindowHandlers) {
      .load = saved_win_load,
      .appear = saved_win_appear,
      .unload = saved_win_unload
    });
  }
  if (!window_stack_contains_window(s_saved_win)) {
    window_stack_push(s_saved_win, false);
  }
}

void hb_saved_window_remove(void) {
  if (s_saved_win && window_stack_contains_window(s_saved_win)) {
    window_stack_remove(s_saved_win, false);
  }
}

void hb_saved_window_reload(void) {
  if (s_saved_sel_row > g_app.saved_count) {
    s_saved_sel_row = g_app.saved_count;
  }
  if (s_saved_layer) layer_mark_dirty(s_saved_layer);
}
#else
static uint16_t saved_num_rows_cb(MenuLayer *ml, uint16_t section, void *ctx) {
  (void)ml; (void)section; (void)ctx;
  return (uint16_t)(1 + g_app.saved_count);
}

static int16_t saved_header_height_cb(MenuLayer *ml, uint16_t section, void *ctx) {
  (void)ml; (void)section; (void)ctx;
  return PBL_IF_ROUND_ELSE(hb_is_large() ? 80 : 54, hb_is_large() ? 30 : 24);
}

static void saved_draw_header_cb(GContext *ctx, const Layer *cell_layer, uint16_t section, void *ctx_ptr) {
  (void)section; (void)ctx_ptr;
  saved_draw_header_rect(ctx, layer_get_bounds(cell_layer));
}

static int16_t saved_cell_height_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  bool is_sel = (s_saved_sel_row == idx->row);
  if (idx->row == 0) {
    return PBL_IF_ROUND_ELSE(hb_is_large() ? 38 : 30, hb_is_large() ? 42 : 32);
  }
  if (is_sel) {
    return hb_is_large() ? 78 : 60;
  }
  return hb_is_large() ? 38 : 30;
}

static void saved_draw_row_cb(GContext *ctx, const Layer *cell_layer, MenuIndex *idx, void *ctx_ptr) {
  (void)ctx_ptr;
  saved_draw_row_rect(ctx, layer_get_bounds(cell_layer), idx->row);
}

static void saved_select_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  if (idx->row == 0) {
    hb_find_window_push(true);
    return;
  }
  int ridx = (int)idx->row - 1;
  if (ridx < 0 || ridx >= g_app.saved_count) return;
  HbSavedRoute *sr = &g_app.saved[ridx];
  hb_checking_window_push(sr->route, sr->dir_mask);
}

static void saved_select_long_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  if (idx->row == 0) return;
  int ridx = (int)idx->row - 1;
  if (ridx < 0 || ridx >= g_app.saved_count) return;
  open_saved_route_menu(&g_app.saved[ridx]);
}

static bool s_saved_reloading = false;

static void saved_apply_selection(MenuLayer *ml, uint16_t row) {
#if defined(PBL_ROUND)
  if (row <= 1) {
    menu_layer_set_selected_index(ml, MenuIndex(0, row), MenuRowAlignNone, false);
    scroll_layer_set_content_offset(menu_layer_get_scroll_layer(ml), GPointZero, false);
  } else {
    menu_layer_set_selected_index(ml, MenuIndex(0, row), MenuRowAlignCenter, false);
  }
#else
  menu_layer_set_selected_index(ml, MenuIndex(0, row), MenuRowAlignCenter, false);
#endif
}

static void saved_sel_changed_cb(MenuLayer *ml, MenuIndex new_idx, MenuIndex old_idx, void *ctx) {
  (void)ctx;
  if (s_saved_reloading || new_idx.row == old_idx.row) return;
  s_saved_reloading = true;
  s_saved_sel_row = new_idx.row;
  menu_layer_reload_data(ml);
  saved_apply_selection(ml, new_idx.row);
  s_saved_reloading = false;
}

static void saved_win_appear(Window *w) {
  (void)w;
  if (!hb_saved_has_any() && !s_saved_am_open && !s_saved_empty_transition) {
    // User removed the last saved route from Tracker and pressed Back -> replace with /find
    hb_find_window_push(false);
    hb_saved_window_remove();
  }
}

static void saved_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  s_saved_sel_row = (g_app.saved_count > 0) ? 1 : 0;
  s_saved_menu = menu_layer_create(b);
  menu_layer_set_normal_colors(s_saved_menu, GColorWhite, GColorBlack);
  menu_layer_set_highlight_colors(s_saved_menu, hb_accent_color(), GColorWhite);
  menu_layer_set_callbacks(s_saved_menu, NULL, (MenuLayerCallbacks) {
    .get_num_rows      = saved_num_rows_cb,
    .get_header_height = saved_header_height_cb,
    .draw_header       = saved_draw_header_cb,
    .get_cell_height   = saved_cell_height_cb,
    .draw_row          = saved_draw_row_cb,
    .select_click      = saved_select_cb,
    .select_long_click = saved_select_long_cb,
    .selection_changed = saved_sel_changed_cb
  });
  menu_layer_set_click_config_onto_window(s_saved_menu, w);
  layer_add_child(root, menu_layer_get_layer(s_saved_menu));
  if (g_app.saved_count > 0) {
    if (s_saved_sel_row > g_app.saved_count) s_saved_sel_row = g_app.saved_count;
    s_saved_reloading = true;
    menu_layer_reload_data(s_saved_menu);
    saved_apply_selection(s_saved_menu, s_saved_sel_row);
    s_saved_reloading = false;
  }
}

static void saved_win_unload(Window *w) {
  (void)w;
  if (s_saved_menu) {
    menu_layer_destroy(s_saved_menu);
    s_saved_menu = NULL;
  }
  window_destroy(s_saved_win);
  s_saved_win = NULL;
}

void hb_saved_window_push(bool animated) {
  if (!s_saved_win) {
    s_saved_win = window_create();
    window_set_background_color(s_saved_win, GColorWhite);
    window_set_window_handlers(s_saved_win, (WindowHandlers) {
      .load = saved_win_load,
      .appear = saved_win_appear,
      .unload = saved_win_unload
    });
  }
  if (!window_stack_contains_window(s_saved_win)) {
    window_stack_push(s_saved_win, animated);
  }
}

void hb_saved_window_remove(void) {
  if (s_saved_win && window_stack_contains_window(s_saved_win)) {
    window_stack_remove(s_saved_win, false);
  }
}

void hb_saved_window_reload(void) {
  if (s_saved_menu) {
    if (s_saved_sel_row > g_app.saved_count) {
      s_saved_sel_row = g_app.saved_count;
    }
    s_saved_reloading = true;
    menu_layer_reload_data(s_saved_menu);
    saved_apply_selection(s_saved_menu, s_saved_sel_row);
    s_saved_reloading = false;
  }
}
#endif

void hb_saved_window_on_city_changed(void) {
  if (!s_saved_win || !window_stack_contains_window(s_saved_win)) return;
  if (g_app.saved_count > 0) {
    s_saved_sel_row = 1;
    hb_saved_window_reload();
  } else if (window_stack_get_top_window() == s_saved_win) {
    hb_find_window_push(false);
    hb_saved_window_remove();
  }
}

// =============================================================================
// 2. FindWindow (start/find -> busstops)
//    Locates nearby stops via GPS with subtle stock Pebble search bob animation,
//    then reveals the native MenuLayer "Bus stops | N stops".
// =============================================================================

static Window *s_find_win;
static uint16_t s_stops_sel_row = 0;
#ifdef PBL_PLATFORM_APLITE
static Layer *s_find_layer;
#else
static Layer *s_find_loading_layer;
static MenuLayer *s_stops_menu;
static int16_t s_find_bob_dy;
static Animation *s_find_anim;

static void find_anim_update(Animation *anim, const AnimationProgress progress) {
  (void)anim;
  // Smooth gentle ±3px vertical bob (stock Pebble feel, never frantic)
  int32_t half = ANIMATION_NORMALIZED_MAX / 2;
  int32_t dist = (int32_t)progress < half ? (int32_t)progress : (ANIMATION_NORMALIZED_MAX - (int32_t)progress);
  s_find_bob_dy = (int16_t)(((dist * 6) / half) - 3);
  if (s_find_loading_layer) layer_mark_dirty(s_find_loading_layer);
}

static const AnimationImplementation s_find_anim_impl = {
  .update = find_anim_update
};

static void find_stop_anim(void) {
  if (s_find_anim) {
    animation_unschedule(s_find_anim);
    animation_destroy(s_find_anim);
    s_find_anim = NULL;
  }
}

static void find_start_anim(void) {
  find_stop_anim();
  s_find_anim = animation_create();
  animation_set_duration(s_find_anim, 1400);
  animation_set_curve(s_find_anim, AnimationCurveEaseInOut);
  animation_set_play_count(s_find_anim, ANIMATION_DURATION_INFINITE);
  animation_set_implementation(s_find_anim, &s_find_anim_impl);
  animation_schedule(s_find_anim);
}
#endif

static void find_loading_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t cx = b.size.w / 2;
  int16_t icon_y = (b.size.h * 26) / 100
#ifndef PBL_PLATFORM_APLITE
      + s_find_bob_dy
#endif
      ;
  hb_draw_search_icon(ctx, GPoint(cx - 3, icon_y), hb_is_large() ? 20 : 12, hb_accent_color());

  graphics_context_set_text_color(ctx, GColorBlack);
  int16_t tx_y = (b.size.h * 43) / 100;
  GFont tf = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
  graphics_draw_text(ctx, "Finding bus\nstops nearby", tf,
                     GRect(10, tx_y, b.size.w - 20, hb_is_large() ? 66 : 56),
                     GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);

  char sub[64];
  if (g_app.gps_loc[0] && g_app.gps_acc_m > 0) {
    const char *loc_rest = g_app.gps_loc;
    bool is_opp = hb_strip_opposite_prefix(g_app.gps_loc, &loc_rest);
    snprintf(sub, sizeof(sub), "%s%s\n(GPS \xC2\xB1%d m)",
             is_opp ? "\xC4\x90" "D " : "", loc_rest, g_app.gps_acc_m);
  } else if (g_app.gps_acc_m > 0) {
    snprintf(sub, sizeof(sub), "GPS \xC2\xB1%d m", g_app.gps_acc_m);
  } else {
    snprintf(sub, sizeof(sub), "Waiting for GPS...");
  }
  GFont sf = hb_is_large() ? g_app.f_24 : g_app.f_14;
  graphics_draw_text(ctx, sub, sf,
                     GRect(12, tx_y + (hb_is_large() ? 64 : 52), b.size.w - 24, 56),
                     GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
}

static void stops_draw_header_rect(GContext *ctx, GRect b) {
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorBlack);

  char cnt_buf[16];
  snprintf(cnt_buf, sizeof(cnt_buf), "%d stops", g_app.stop_count);
  GFont hf = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
  GFont cf = hb_is_large() ? g_app.f_18 : g_app.f_14;
#if defined(PBL_ROUND)
  graphics_draw_text(ctx, cnt_buf, cf,
                     GRect(0, b.origin.y + 6, b.size.w, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, "Bus stops", hf,
                     GRect(0, b.origin.y + (hb_is_large() ? 24 : 20), b.size.w, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
#else
  graphics_draw_text(ctx, "Bus stops", hf,
                     GRect(6, b.origin.y + (hb_is_large() ? 0 : 1), b.size.w * 6 / 10, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, cnt_buf, cf,
                     GRect(b.size.w / 2, b.origin.y + (hb_is_large() ? 5 : 4), b.size.w / 2 - 6, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
#endif
}

#ifndef PBL_PLATFORM_APLITE
// Horizontal ping-pong marquee for long stop names on the highlighted Bus stops row
static int16_t s_stops_mq_offset = 0;
static int16_t s_stops_mq_max = 0;
static AppTimer *s_stops_mq_timer = NULL;
static uint8_t s_stops_mq_phase = 0; // 0=hold start, 1=scroll left, 2=hold end
#endif

static void stops_draw_row_rect(GContext *ctx, GRect b, uint16_t row) {
  if (row >= g_app.stop_count) return;
  int16_t y0 = b.origin.y;
  HbStop *s = &g_app.stops[row];
  bool sel = (row == s_stops_sel_row);

  GColor bg = sel ? hb_accent_color() : GColorWhite;
  GColor fg = sel ? GColorWhite : GColorBlack;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  // Unified left-aligned column across ALL rows (selected & unselected, round & rect)
  int16_t arrow_x = PBL_IF_ROUND_ELSE(hb_is_large() ? 40 : 24, hb_is_large() ? 8 : 5);
  int16_t arrow_sz = PBL_IF_ROUND_ELSE(hb_is_large() ? 22 : 15, hb_is_large() ? 20 : 15);
  int16_t text_x = arrow_x + arrow_sz + (hb_is_large() ? 8 : 5);
  int16_t right_inset = PBL_IF_ROUND_ELSE(hb_is_large() ? 26 : 18, hb_is_large() ? 6 : 4);

  const char *disp_name = s->name;
  bool is_opp = hb_strip_opposite_prefix(s->name, &disp_name);
  int16_t opp_w = hb_is_large() ? 16 : 12;
  int16_t opp_adv = is_opp ? (opp_w + (hb_is_large() ? 5 : 4)) : 0;
  int16_t name_x = text_x + opp_adv;
  int16_t name_avail_w = b.size.w - name_x - right_inset;

  // Consistent, full-size fonts (NEVER shrink down for long names!)
  GFont name_f;
  int16_t name_y;
  int16_t name_h;
  if (sel) {
    name_f = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
    name_y = y0 + PBL_IF_ROUND_ELSE(hb_is_large() ? 6 : 1, hb_is_large() ? 4 : 1);
    name_h = hb_is_large() ? 34 : 28;
  } else {
#if defined(PBL_ROUND)
    name_f = hb_is_large() ? g_app.f_28 : g_app.f_18;
    name_h = hb_is_large() ? 34 : 22;
    name_y = y0 + (b.size.h - name_h) / 2 - (hb_is_large() ? 2 : 1);
#else
    name_f = hb_is_large() ? g_app.f_24 : g_app.f_18;
    name_h = hb_is_large() ? 28 : 22;
    name_y = y0 + (b.size.h - name_h) / 2 - (hb_is_large() ? 2 : 1);
#endif
  }

  graphics_context_set_text_color(ctx, fg);
#ifndef PBL_PLATFORM_APLITE
  if (sel && s_stops_mq_max > 0) {
    // Draw full stop name shifted by marquee offset, then mask left/right margins cleanly
    graphics_draw_text(ctx, disp_name, name_f,
                       GRect(name_x - s_stops_mq_offset, name_y, name_avail_w + s_stops_mq_max + 16, name_h),
                       GTextOverflowModeFill, GTextAlignmentLeft, NULL);
    graphics_context_set_fill_color(ctx, bg);
    graphics_fill_rect(ctx, GRect(0, y0, name_x - 2, (name_y - y0) + name_h + 2), 0, GCornerNone);
    graphics_fill_rect(ctx, GRect(b.size.w - right_inset, y0, right_inset, (name_y - y0) + name_h + 2), 0, GCornerNone);
  } else
#endif
  {
    graphics_draw_text(ctx, disp_name, name_f,
                       GRect(name_x, name_y, name_avail_w, name_h),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }

  // Draw big bold direction triangle + inline opposite-road ⇄ icon ON TOP of the clean left column
  hb_draw_stop_dir(ctx, GPoint(arrow_x, y0 + (b.size.h - arrow_sz) / 2), arrow_sz - 1, s->dir, fg);
  if (is_opp) {
    int16_t opp_y;
    if (sel) {
      opp_y = name_y + (hb_is_large() ? 11 : 9);
    } else if (name_f == g_app.f_28) {
      opp_y = name_y + 11;
    } else if (name_f == g_app.f_24) {
      opp_y = name_y + 9;
    } else {
      opp_y = name_y + 6;
    }
    hb_draw_opposite_icon(ctx, GPoint(text_x, opp_y), fg);
  }

  if (sel) {
    // Sub-row: "60 m · (32) in 5m", "60 m · (107) Now", "228 m · No GPS", or "60 m · ..."
#ifdef PBL_PLATFORM_APLITE
    int16_t sub_y = y0 + 38;
#else
    int16_t sub_y = y0 + PBL_IF_ROUND_ELSE(hb_is_large() ? 60 : 41, hb_is_large() ? 53 : 41);
#endif
    GFont sub_f = PBL_IF_ROUND_ELSE(hb_is_large() ? g_app.f_24 : g_app.f_14, hb_is_large() ? g_app.f_18 : g_app.f_14);
    GFont eta_f = PBL_IF_ROUND_ELSE(hb_is_large() ? g_app.f_24_bold : g_app.f_14_bold, hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold);
    int16_t sub_yoff = (sub_f == g_app.f_24) ? 16 : ((sub_f == g_app.f_18) ? 11 : 8);
    int16_t sub_h = (sub_f == g_app.f_24) ? 28 : 22;

    char dist_buf[16];
    snprintf(dist_buf, sizeof(dist_buf), "%d m", s->dist_m);
    GSize dsz = graphics_text_layout_get_content_size(
        dist_buf, sub_f, GRect(0, 0, 84, sub_h),
        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    int16_t dx = text_x;
    graphics_context_set_text_color(ctx, GColorWhite);
    graphics_draw_text(ctx, dist_buf, sub_f,
                       GRect(dx, sub_y - sub_yoff, dsz.w + 4, sub_h),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

    int16_t dot_sz = hb_is_large() ? 3 : 2;
    int16_t dot_x = dx + dsz.w + (hb_is_large() ? 7 : 4);
    int16_t bx = dot_x + dot_sz + (hb_is_large() ? 7 : 4);

    if (s->next_route[0] && s->next_min >= 0) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(dot_x, sub_y - dot_sz / 2, dot_sz, dot_sz), 0, GCornerNone);

      int16_t bw = 0;
      hb_draw_route_badge_small(ctx, bx, sub_y, s->next_route, GColorWhite, hb_accent_color(), &bw);
      char eta_buf[16];
      if (s->next_min == 0) {
        snprintf(eta_buf, sizeof(eta_buf), "Now");
      } else {
        snprintf(eta_buf, sizeof(eta_buf), "in %dm", s->next_min);
      }
      graphics_context_set_text_color(ctx, GColorWhite);
      graphics_draw_text(ctx, eta_buf, eta_f,
                         GRect(bx + bw + (hb_is_large() ? 5 : 4), sub_y - sub_yoff,
                               b.size.w - (bx + bw + (hb_is_large() ? 5 : 4)) - right_inset, sub_h),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    } else if (s->next_min < 0) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(dot_x, sub_y - dot_sz / 2, dot_sz, dot_sz), 0, GCornerNone);
      graphics_context_set_text_color(ctx, GColorWhite);
      char hint_buf[18];
      if (s->next_min == -3) {
        if (s->next_route[0]) {
          snprintf(hint_buf, sizeof(hint_buf), "Opens %s", s->next_route);
        } else {
          snprintf(hint_buf, sizeof(hint_buf), "Closed");
        }
      } else if (s->next_min == -4) {
        snprintf(hint_buf, sizeof(hint_buf), "No bus now");
      } else if (s->next_min == -2) {
        snprintf(hint_buf, sizeof(hint_buf), "No GPS");
      } else {
        snprintf(hint_buf, sizeof(hint_buf), "...");
      }
      graphics_draw_text(ctx, hint_buf, sub_f,
                         GRect(bx, sub_y - sub_yoff,
                               b.size.w - bx - right_inset, sub_h),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    }
  }
}

#ifdef PBL_PLATFORM_APLITE
static void find_aplite_draw(Layer *layer, GContext *ctx) {
  if (g_app.stops_loading || g_app.stop_count == 0) {
    find_loading_draw(layer, ctx);
    return;
  }
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  stops_draw_header_rect(ctx, GRect(0, 0, b.size.w, 24));
  int16_t y = 24;
  for (uint16_t row = 0; row < g_app.stop_count; row++) {
    int16_t h = (row == s_stops_sel_row) ? 54 : 30;
    stops_draw_row_rect(ctx, GRect(0, y, b.size.w, h), row);
    y += h;
  }
}

static void find_aplite_up(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.stops_loading || g_app.stop_count == 0) return;
  if (s_stops_sel_row > 0) {
    s_stops_sel_row--;
    if (s_find_layer) layer_mark_dirty(s_find_layer);
  }
}

static void find_aplite_down(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.stops_loading || g_app.stop_count == 0) return;
  if (s_stops_sel_row + 1 < g_app.stop_count) {
    s_stops_sel_row++;
    if (s_find_layer) layer_mark_dirty(s_find_layer);
  }
}

static void find_aplite_select(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (g_app.stops_loading || g_app.stop_count == 0 || s_stops_sel_row >= g_app.stop_count) return;
  HbStop *s = &g_app.stops[s_stops_sel_row];
  hb_tracker_window_push(s->id, s->name, s->dir, NULL);
}

static void find_aplite_click_cfg(void *ctx) {
  (void)ctx;
  window_single_click_subscribe(BUTTON_ID_UP, find_aplite_up);
  window_single_click_subscribe(BUTTON_ID_DOWN, find_aplite_down);
  window_single_click_subscribe(BUTTON_ID_SELECT, find_aplite_select);
}

static bool s_find_deferred = false;
static bool s_find_defer_push = false;

static void find_win_appear(Window *w) {
  (void)w;
  if (s_find_defer_push) return;
  if (s_find_deferred || (g_app.stop_count == 0 && !g_app.stops_loading)) {
    s_find_deferred = false;
    hb_comm_request_find_stops();
    if (s_find_layer) layer_mark_dirty(s_find_layer);
  }
}

static void find_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  s_stops_sel_row = 0;
  s_find_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_find_layer, find_aplite_draw);
  layer_add_child(root, s_find_layer);
  window_set_click_config_provider(w, find_aplite_click_cfg);
}

static void find_win_unload(Window *w) {
  (void)w;
  if (s_find_layer) {
    layer_destroy(s_find_layer);
    s_find_layer = NULL;
  }
  window_destroy(s_find_win);
  s_find_win = NULL;
}

static void find_win_push_internal(bool defer_gps) {
  g_app.gps_loc[0] = '\0';
  g_app.gps_acc_m = 0;
  s_find_defer_push = defer_gps;
  s_find_deferred = false;
  if (defer_gps) {
    g_app.stops_loading = false;
  }
  if (!s_find_win) {
    s_find_win = window_create();
    window_set_background_color(s_find_win, GColorWhite);
    window_set_window_handlers(s_find_win, (WindowHandlers) {
      .load = find_win_load,
      .appear = find_win_appear,
      .unload = find_win_unload
    });
  }
  if (!window_stack_contains_window(s_find_win)) {
    window_stack_push(s_find_win, false);
  }
  s_find_defer_push = false;
  s_find_deferred = defer_gps;
  if (!defer_gps) {
    hb_comm_request_find_stops();
  }
}

void hb_find_window_push(bool animated) {
  (void)animated;
  find_win_push_internal(false);
}

void hb_find_window_push_deferred(void) {
  find_win_push_internal(true);
}

bool hb_find_window_is_open(void) {
  return s_find_win && window_stack_contains_window(s_find_win);
}

void hb_find_window_on_stops_ready(void) {
  s_stops_sel_row = 0;
  if (s_find_layer) layer_mark_dirty(s_find_layer);
}

void hb_find_window_refresh_stops(void) {
  if (s_find_layer && !g_app.stops_loading && g_app.stop_count > 0) {
    layer_mark_dirty(s_find_layer);
  }
}

void hb_find_window_redraw(void) {
  if (s_find_layer) layer_mark_dirty(s_find_layer);
}
#else
static uint16_t stops_num_rows_cb(MenuLayer *ml, uint16_t section, void *ctx) {
  (void)ml; (void)section; (void)ctx;
  return g_app.stop_count;
}

static int16_t stops_header_height_cb(MenuLayer *ml, uint16_t section, void *ctx) {
  (void)ml; (void)section; (void)ctx;
  return PBL_IF_ROUND_ELSE(hb_is_large() ? 54 : 42, hb_is_large() ? 30 : 24);
}

static void stops_draw_header_cb(GContext *ctx, const Layer *cell_layer, uint16_t section, void *ctx_ptr) {
  (void)section; (void)ctx_ptr;
  stops_draw_header_rect(ctx, layer_get_bounds(cell_layer));
}

static void stops_mq_stop(void) {
  if (s_stops_mq_timer) {
    app_timer_cancel(s_stops_mq_timer);
    s_stops_mq_timer = NULL;
  }
}

static void stops_mq_tick_cb(void *ctx) {
  (void)ctx;
  s_stops_mq_timer = NULL;
  if (!s_stops_menu || s_stops_mq_max <= 0) return;
  if (s_stops_mq_phase == 0) {
    s_stops_mq_phase = 1;
    s_stops_mq_offset = 2;
    if (s_stops_mq_offset >= s_stops_mq_max) {
      s_stops_mq_offset = s_stops_mq_max;
      s_stops_mq_phase = 2;
      s_stops_mq_timer = app_timer_register(1100, stops_mq_tick_cb, NULL);
    } else {
      s_stops_mq_timer = app_timer_register(55, stops_mq_tick_cb, NULL);
    }
  } else if (s_stops_mq_phase == 1) {
    s_stops_mq_offset += 2;
    if (s_stops_mq_offset >= s_stops_mq_max) {
      s_stops_mq_offset = s_stops_mq_max;
      s_stops_mq_phase = 2;
      s_stops_mq_timer = app_timer_register(1100, stops_mq_tick_cb, NULL);
    } else {
      s_stops_mq_timer = app_timer_register(55, stops_mq_tick_cb, NULL);
    }
  } else {
    s_stops_mq_offset = 0;
    s_stops_mq_phase = 0;
    s_stops_mq_timer = app_timer_register(1200, stops_mq_tick_cb, NULL);
  }
  layer_mark_dirty(menu_layer_get_layer(s_stops_menu));
}

static void stops_mq_setup(void) {
  stops_mq_stop();
  s_stops_mq_offset = 0;
  s_stops_mq_max = 0;
  s_stops_mq_phase = 0;
  if (!s_find_win || !s_stops_menu || s_stops_sel_row >= g_app.stop_count) return;
  GRect b = layer_get_bounds(window_get_root_layer(s_find_win));
  int16_t arrow_x = PBL_IF_ROUND_ELSE(hb_is_large() ? 40 : 24, hb_is_large() ? 8 : 5);
  int16_t arrow_sz = PBL_IF_ROUND_ELSE(hb_is_large() ? 22 : 15, hb_is_large() ? 20 : 15);
  int16_t text_x = arrow_x + arrow_sz + (hb_is_large() ? 8 : 5);
  int16_t right_inset = PBL_IF_ROUND_ELSE(hb_is_large() ? 26 : 18, hb_is_large() ? 6 : 4);
  const char *disp_name = g_app.stops[s_stops_sel_row].name;
  bool is_opp = hb_strip_opposite_prefix(disp_name, &disp_name);
  int16_t opp_adv = is_opp ? ((hb_is_large() ? 16 : 12) + (hb_is_large() ? 5 : 4)) : 0;
  int16_t avail_w = b.size.w - (text_x + opp_adv) - right_inset;
  GFont name_f = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
  GSize nsz = graphics_text_layout_get_content_size(
      disp_name, name_f, GRect(0, 0, 500, 36),
      GTextOverflowModeFill, GTextAlignmentLeft);
  if (nsz.w > avail_w) {
    s_stops_mq_max = nsz.w - avail_w + 6;
    s_stops_mq_timer = app_timer_register(1200, stops_mq_tick_cb, NULL);
  }
}

static int16_t stops_cell_height_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  bool is_sel = (s_stops_sel_row == idx->row);
#if defined(PBL_ROUND)
  if (hb_is_large()) return is_sel ? 86 : 42;
#endif
  if (is_sel) return hb_is_large() ? 76 : 58;
  return hb_is_large() ? 40 : 32;
}

static void stops_draw_row_cb(GContext *ctx, const Layer *cell_layer, MenuIndex *idx, void *ctx_ptr) {
  (void)ctx_ptr;
  stops_draw_row_rect(ctx, layer_get_bounds(cell_layer), idx->row);
}

static bool s_stops_reloading = false;

static void stops_select_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  if (idx->row >= g_app.stop_count) return;
  HbStop *s = &g_app.stops[idx->row];
  hb_tracker_window_push(s->id, s->name, s->dir, NULL);
}

static void stops_sel_changed_cb(MenuLayer *ml, MenuIndex new_idx, MenuIndex old_idx, void *ctx) {
  (void)ctx;
  if (s_stops_reloading || new_idx.row == old_idx.row) return;
  s_stops_reloading = true;
  s_stops_sel_row = new_idx.row;
  menu_layer_reload_data(ml);
  menu_layer_set_selected_index(ml, new_idx, MenuRowAlignCenter, false);
  s_stops_reloading = false;
  stops_mq_setup();
}

static bool s_find_deferred = false;
static bool s_find_defer_push = false;

static void find_win_appear(Window *w) {
  (void)w;
  if (s_find_defer_push) return;
  if (s_find_deferred || (g_app.stop_count == 0 && !g_app.stops_loading)) {
    s_find_deferred = false;
    hb_comm_request_find_stops();
    if (s_find_loading_layer && s_stops_menu) {
      layer_set_hidden(s_find_loading_layer, false);
      layer_set_hidden(menu_layer_get_layer(s_stops_menu), true);
      find_start_anim();
    }
    return;
  }
  if (s_stops_menu && !layer_get_hidden(menu_layer_get_layer(s_stops_menu))) {
    stops_mq_setup();
  }
}

static void find_win_disappear(Window *w) {
  (void)w;
  find_stop_anim();
  stops_mq_stop();
}

static void find_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  GRect b = layer_get_bounds(root);
  s_stops_sel_row = 0;

  s_stops_menu = menu_layer_create(b);
  menu_layer_set_normal_colors(s_stops_menu, GColorWhite, GColorBlack);
  menu_layer_set_highlight_colors(s_stops_menu, hb_accent_color(), GColorWhite);
#if defined(PBL_ROUND)
  menu_layer_set_center_focused(s_stops_menu, true);
#endif
  menu_layer_set_callbacks(s_stops_menu, NULL, (MenuLayerCallbacks) {
    .get_num_rows      = stops_num_rows_cb,
    .get_header_height = stops_header_height_cb,
    .draw_header       = stops_draw_header_cb,
    .get_cell_height   = stops_cell_height_cb,
    .draw_row          = stops_draw_row_cb,
    .select_click      = stops_select_cb,
    .selection_changed = stops_sel_changed_cb
  });
  menu_layer_set_click_config_onto_window(s_stops_menu, w);
  layer_add_child(root, menu_layer_get_layer(s_stops_menu));

  s_find_loading_layer = layer_create(b);
  layer_set_update_proc(s_find_loading_layer, find_loading_draw);
  layer_add_child(root, s_find_loading_layer);

  bool show_loading = g_app.stops_loading || g_app.stop_count == 0;
  layer_set_hidden(s_find_loading_layer, !show_loading);
  layer_set_hidden(menu_layer_get_layer(s_stops_menu), show_loading);
  if (show_loading && !s_find_defer_push && !s_find_deferred) {
    find_start_anim();
  } else if (!show_loading) {
    stops_mq_setup();
  }
}

static void find_win_unload(Window *w) {
  (void)w;
  find_stop_anim();
  stops_mq_stop();
  if (s_find_loading_layer) {
    layer_destroy(s_find_loading_layer);
    s_find_loading_layer = NULL;
  }
  if (s_stops_menu) {
    menu_layer_destroy(s_stops_menu);
    s_stops_menu = NULL;
  }
  window_destroy(s_find_win);
  s_find_win = NULL;
}

static void find_win_push_internal(bool animated, bool defer_gps) {
  g_app.gps_loc[0] = '\0';
  g_app.gps_acc_m = 0;
  s_find_defer_push = defer_gps;
  s_find_deferred = false;
  if (defer_gps) {
    g_app.stops_loading = false;
  }
  if (!s_find_win) {
    s_find_win = window_create();
    window_set_background_color(s_find_win, GColorWhite);
    window_set_window_handlers(s_find_win, (WindowHandlers) {
      .load = find_win_load,
      .appear = find_win_appear,
      .disappear = find_win_disappear,
      .unload = find_win_unload
    });
  }
  if (!window_stack_contains_window(s_find_win)) {
    window_stack_push(s_find_win, animated);
  }
  s_find_defer_push = false;
  s_find_deferred = defer_gps;
  if (!defer_gps) {
    hb_comm_request_find_stops();
  }
}

void hb_find_window_push(bool animated) {
  find_win_push_internal(animated, false);
}

void hb_find_window_push_deferred(void) {
  find_win_push_internal(false, true);
}

bool hb_find_window_is_open(void) {
  return s_find_win && window_stack_contains_window(s_find_win);
}

void hb_find_window_on_stops_ready(void) {
  if (!s_find_win || !s_stops_menu || !s_find_loading_layer) return;
  find_stop_anim();
  s_stops_sel_row = 0;
  layer_set_hidden(s_find_loading_layer, true);
  layer_set_hidden(menu_layer_get_layer(s_stops_menu), false);
  menu_layer_reload_data(s_stops_menu);
  stops_mq_setup();
}

void hb_find_window_refresh_stops(void) {
  if (s_stops_menu && !layer_get_hidden(menu_layer_get_layer(s_stops_menu))) {
    layer_mark_dirty(menu_layer_get_layer(s_stops_menu));
  }
}

void hb_find_window_redraw(void) {
  if (s_find_loading_layer && !layer_get_hidden(s_find_loading_layer)) {
    layer_mark_dirty(s_find_loading_layer);
  }
}
#endif

// =============================================================================
// 3. CheckingWindow (start/saved/checking)
//    Shown while GPS resolves the closest bay for a saved route.
// =============================================================================

static Window *s_check_win;
static Layer *s_check_layer;

static void draw_centered_copy(GContext *ctx, GRect b, const char *title, const char *sub, int16_t ty_pct) {
  graphics_context_set_text_color(ctx, GColorBlack);
  int16_t ty = (b.size.h * ty_pct) / 100;
  GFont tf = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
  graphics_draw_text(ctx, title, tf,
                     GRect(10, ty, b.size.w - 20, 34),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  GFont sf = hb_is_large() ? g_app.f_24 : g_app.f_14;
  graphics_draw_text(ctx, sub, sf,
                     GRect(14, ty + (hb_is_large() ? 36 : 30), b.size.w - 28, hb_is_large() ? 80 : 58),
                     GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
}

static void checking_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  hb_draw_checking_icon(ctx, GPoint(b.size.w / 2, (b.size.h * 30) / 100), hb_accent_color());
  draw_centered_copy(ctx, b, "Checking...", "Checking which stop\nis closest to location", 46);
}

static void check_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  s_check_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_check_layer, checking_draw);
  layer_add_child(root, s_check_layer);
}

static void check_win_unload(Window *w) {
  (void)w;
  if (s_check_layer) {
    layer_destroy(s_check_layer);
    s_check_layer = NULL;
  }
  window_destroy(s_check_win);
  s_check_win = NULL;
}

void hb_checking_window_push(const char *route, uint8_t dir_mask) {
  snprintf(g_app.checking_route, sizeof(g_app.checking_route), "%s", route ? route : "");
  g_app.checking_dir_mask = dir_mask;
  if (!s_check_win) {
    s_check_win = window_create();
    window_set_background_color(s_check_win, GColorWhite);
    window_set_window_handlers(s_check_win, (WindowHandlers) {
      .load = check_win_load,
      .unload = check_win_unload
    });
  }
  window_stack_push(s_check_win, true);
  hb_comm_request_find_route(g_app.checking_route, g_app.checking_dir_mask);
}

void hb_checking_window_close(void) {
  if (s_check_win && window_stack_contains_window(s_check_win)) {
    window_stack_remove(s_check_win, false);
  }
}

// =============================================================================
// 4. ErrorWindow (error/offline, error/not-available, error/nogps, nobus, nolive)
//    Press SELECT -> native Pebble ActionMenu with "Retry" (busstops/action-menu/retry).
// =============================================================================

static Window *s_err_win;
static Layer *s_err_layer;
static HbErrorKind s_err_kind;

static void err_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  hb_draw_hero_bus(ctx, GPoint(b.size.w / 2, (b.size.h * 28) / 100), hb_accent_color(), GColorWhite, true);

  const char *title = "Offline";
  char sub_buf[64];
  const char *sub   = "Check Bluetooth\nand the Pebble app";

  if (s_err_kind == HB_ERR_NOT_AVAILABLE) {
    title = "Not available";
    sub   = "Covers Hanoi &\nHo Chi Minh City";
  } else if (s_err_kind == HB_ERR_LOCATION_OFF) {
    title = "Location off";
    sub   = "Enable GPS\nin the Pebble app";
  } else if (s_err_kind == HB_ERR_NO_LIVE_GPS) {
    title = "No live GPS";
    sub   = "This bus stop doesn't\nsupport GPS tracking";
  } else if (s_err_kind == HB_ERR_NO_BUS_NOW) {
    title = "No bus nearby";
    if (g_app.active_filter_route[0]) {
      snprintf(sub_buf, sizeof(sub_buf), "No bus %s on\nroute right now", g_app.active_filter_route);
      sub = sub_buf;
    } else {
      sub = "No approaching buses\non route right now";
    }
  } else if (s_err_kind == HB_ERR_NO_BUS) {
    title = "No bus for now";
    bool has_colon = false;
    for (const char *p = g_app.active_stop_routes; *p; p++) {
      if (*p == ':') { has_colon = true; break; }
    }
    const char *resume = has_colon ? g_app.active_stop_routes : "5:00";
    if (g_app.active_filter_route[0]) {
      snprintf(sub_buf, sizeof(sub_buf), "Route %.9s closed.\nResumes at %.8s", g_app.active_filter_route, resume);
    } else {
      snprintf(sub_buf, sizeof(sub_buf), "Routes closed.\nResumes at %.8s", resume);
    }
    sub = sub_buf;
  }

  draw_centered_copy(ctx, b, title, sub, 47);
}

static void err_retry_cb(uintptr_t act) {
  if (s_err_win && window_stack_contains_window(s_err_win)) {
    window_stack_remove(s_err_win, true);
  }
  if (act == 2 && hb_saved_has_any()) {
    hb_saved_window_push(true);
    return;
  }
  if (g_app.active_stop_id > 0) {
    if (s_err_kind == HB_ERR_NO_LIVE_GPS || s_err_kind == HB_ERR_NO_BUS || s_err_kind == HB_ERR_NO_BUS_NOW) {
      hb_tracker_window_push(g_app.active_stop_id, g_app.active_stop_name,
                             g_app.active_stop_dir, g_app.active_filter_route);
    } else {
      g_app.offline_failed = false;
      g_app.last_eta_sync = time(NULL);
      hb_comm_request_stop_eta(g_app.active_stop_id, true);
    }
  } else {
    hb_comm_request_find_stops();
  }
}

static void err_select_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  hb_am_begin(2);
  hb_am_add("Retry", err_retry_cb, 1);
  if (hb_saved_has_any()) {
    hb_am_add("Saved routes", err_retry_cb, 2);
  }
  hb_am_open(NULL);
}

static void err_click_config(void *ctx) {
  (void)ctx;
  window_single_click_subscribe(BUTTON_ID_SELECT, err_select_click);
}

static void err_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  s_err_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_err_layer, err_draw);
  layer_add_child(root, s_err_layer);
  window_set_click_config_provider(w, err_click_config);
}

static void err_win_unload(Window *w) {
  (void)w;
  if (s_err_layer) {
    layer_destroy(s_err_layer);
    s_err_layer = NULL;
  }
  window_destroy(s_err_win);
  s_err_win = NULL;
}

void hb_error_window_push(HbErrorKind kind, bool replace_top) {
  s_err_kind = kind;
  if (s_err_win && window_stack_contains_window(s_err_win)) {
    if (s_err_layer) layer_mark_dirty(s_err_layer);
    return;
  }
  if (replace_top) {
    window_stack_pop(false);
  }
  s_err_win = window_create();
  window_set_background_color(s_err_win, GColorWhite);
  window_set_window_handlers(s_err_win, (WindowHandlers) {
    .load = err_win_load,
    .unload = err_win_unload
  });
  window_stack_push(s_err_win, true);
}
