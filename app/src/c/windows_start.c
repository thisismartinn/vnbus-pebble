#include "hanoibus.h"
#include <string.h>

// =============================================================================
// 1. SavedRoutesWindow (start/saved + start/action-menu)
//    Shown on boot when >= 1 route is saved.
//    Row 0: "Find nearby..." -> jumps to FindWindow (/find).
//    Rows 1..N: Saved routes with Outbound/Inbound arrows.
//      SELECT      -> CheckingWindow -> GPS-nearest stop for this route
//      Long-SELECT -> Native ActionMenu:
//                     Remove Outbound (<dest>) / Remove route <X> / Remove Inbound (<dest>)
// =============================================================================

static Window *s_saved_win;
static MenuLayer *s_saved_menu;
static ActionMenu *s_saved_am;
static ActionMenuLevel *s_saved_am_root;
static char s_am_route[10];
static char s_am_lbl_out[36];
static char s_am_lbl_all[28];
static char s_am_lbl_in[36];

static uint16_t saved_num_rows_cb(MenuLayer *ml, uint16_t section, void *ctx) {
  (void)ml; (void)section; (void)ctx;
  return (uint16_t)(1 + g_app.saved_count);
}

static int16_t saved_header_height_cb(MenuLayer *ml, uint16_t section, void *ctx) {
  (void)ml; (void)section; (void)ctx;
  return PBL_IF_ROUND_ELSE(44, hb_is_large() ? 30 : 24);
}

static void saved_draw_header_cb(GContext *ctx, const Layer *cell_layer, uint16_t section, void *ctx_ptr) {
  (void)section; (void)ctx_ptr;
  GRect b = layer_get_bounds(cell_layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorBlack);
  GFont hf = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
#if defined(PBL_ROUND)
  graphics_draw_text(ctx, "Saved routes", hf,
                     GRect(0, b.size.h - (hb_is_large() ? 30 : 22), b.size.w, 30),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
#else
  graphics_draw_text(ctx, "Saved routes", hf,
                     GRect(6, hb_is_large() ? 0 : 1, b.size.w - 12, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
#endif
}

static uint16_t s_saved_sel_row = 1;

static int16_t saved_cell_height_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  bool is_sel = (s_saved_sel_row == idx->row);
  if (idx->row == 0) {
    return hb_is_large() ? 42 : 32;
  }
  if (is_sel) {
    return hb_is_large() ? 64 : 50;
  }
  return hb_is_large() ? 38 : 30;
}

static void saved_draw_row_cb(GContext *ctx, const Layer *cell_layer, MenuIndex *idx, void *ctx_ptr) {
  (void)ctx_ptr;
  GRect b = layer_get_bounds(cell_layer);
  bool sel = (idx->row == s_saved_sel_row);
  GColor bg = sel ? hb_accent_color() : GColorWhite;
  GColor fg = sel ? GColorWhite : GColorBlack;

  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  int16_t inset = PBL_IF_ROUND_ELSE(sel ? 28 : 44, 6);

  if (idx->row == 0) {
    // Row 0: Find nearby...
    GFont ff = hb_is_large() ? g_app.f_24 : g_app.f_18;
    int16_t fh = hb_is_large() ? 28 : 22;
    hb_draw_search_icon(ctx, GPoint(inset + 8, b.size.h / 2 - 1), hb_is_large() ? 6 : 5, fg);
    graphics_context_set_text_color(ctx, fg);
    graphics_draw_text(ctx, "Find nearby...", ff,
                       GRect(inset + 22, (b.size.h - fh) / 2 - 2,
                             b.size.w - inset * 2 - 22, fh + 4),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    return;
  }

  int ridx = (int)idx->row - 1;
  if (ridx < 0 || ridx >= g_app.saved_count) return;
  HbSavedRoute *sr = &g_app.saved[ridx];

  // Direction indicator (Outbound ▲, Inbound ▼, or Both ▲▼)
  int16_t ax = inset;
  if (sr->dir_mask == HB_DIR_BOTH) {
    hb_draw_both_arrows(ctx, GPoint(ax, (b.size.h - 18) / 2), fg);
  } else {
    bool is_down = (sr->dir_mask == HB_DIR_INBOUND);
    hb_draw_arrow(ctx, GPoint(ax, (b.size.h - 9) / 2), 9, is_down, fg);
  }

  // Route badge (white on selected row, black on unselected row)
  GColor badge_bg = sel ? GColorWhite : GColorBlack;
  GColor badge_fg = sel ? hb_accent_color() : GColorWhite;
  int16_t badge_cy = sel ? (hb_is_large() ? 20 : 16) : (b.size.h / 2);
  int16_t badge_w = 0;
  hb_draw_route_badge_small(ctx, ax + 16, badge_cy, sr->route, badge_bg, badge_fg, &badge_w);

  if (sel) {
    // Show nearest/last stop name subtitle right below badge (with crisp vector ↔ if opposite)
    const char *raw_sub = sr->last_stop[0] ? sr->last_stop : "Tap to locate nearest";
    const char *sub = raw_sub;
    bool is_opp = hb_strip_opposite_prefix(raw_sub, &sub);
    int16_t opp_w = is_opp ? (hb_is_large() ? 13 : 10) : 0;
    int16_t opp_adv = is_opp ? (opp_w + 4) : 0;
    int16_t sub_y = hb_is_large() ? 33 : 29;
    if (is_opp) {
      hb_draw_opposite_icon(ctx, ax + 16, sub_y + (hb_is_large() ? 15 : 10), opp_w, fg);
    }
    graphics_context_set_text_color(ctx, fg);
    GFont sf = hb_is_large() ? g_app.f_24 : g_app.f_14;
    graphics_draw_text(ctx, sub, sf,
                       GRect(ax + 16 + opp_adv, sub_y,
                             b.size.w - (ax + 16 + opp_adv) - inset, hb_is_large() ? 28 : 18),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  }
}

static bool s_saved_empty_transition = false;

static void saved_am_action_cb(ActionMenu *am, const ActionMenuItem *item, void *ctx) {
  (void)am; (void)ctx;
  uintptr_t action = (uintptr_t)action_menu_item_get_action_data(item);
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

static void saved_am_closed_cb(ActionMenu *am, const ActionMenuItem *performed, void *ctx) {
  (void)am; (void)performed; (void)ctx;
  if (s_saved_am_root) {
    action_menu_hierarchy_destroy(s_saved_am_root, NULL, NULL);
    s_saved_am_root = NULL;
  }
  s_saved_am = NULL;
  if (s_saved_empty_transition && !hb_saved_has_any()) {
    // No saved routes left -> push /find and remove SavedRoutesWindow so BACK exits cleanly
    s_saved_empty_transition = false;
    hb_find_window_push(true);
    hb_saved_window_remove();
  }
}

static void open_saved_route_menu(const HbSavedRoute *sr) {
  snprintf(s_am_route, sizeof(s_am_route), "%s", sr->route);
  s_saved_am_root = action_menu_level_create(3);

  if (sr->dir_mask & HB_DIR_OUTBOUND) {
#if PBL_DISPLAY_WIDTH <= 144
    snprintf(s_am_lbl_out, sizeof(s_am_lbl_out), "Remove Out (%s)",
             sr->out_dest[0] ? sr->out_dest : "Out");
#else
    snprintf(s_am_lbl_out, sizeof(s_am_lbl_out), "Remove Outbound (%s)",
             sr->out_dest[0] ? sr->out_dest : "Out");
#endif
    action_menu_level_add_action(s_saved_am_root, s_am_lbl_out, saved_am_action_cb, (void *)1);
  }
  snprintf(s_am_lbl_all, sizeof(s_am_lbl_all), "Remove route %s", sr->route);
  action_menu_level_add_action(s_saved_am_root, s_am_lbl_all, saved_am_action_cb, (void *)3);
  if (sr->dir_mask & HB_DIR_INBOUND) {
#if PBL_DISPLAY_WIDTH <= 144
    snprintf(s_am_lbl_in, sizeof(s_am_lbl_in), "Remove In (%s)",
             sr->in_dest[0] ? sr->in_dest : "In");
#else
    snprintf(s_am_lbl_in, sizeof(s_am_lbl_in), "Remove Inbound (%s)",
             sr->in_dest[0] ? sr->in_dest : "In");
#endif
    action_menu_level_add_action(s_saved_am_root, s_am_lbl_in, saved_am_action_cb, (void *)2);
  }

  ActionMenuConfig cfg = (ActionMenuConfig) {
    .root_level = s_saved_am_root,
    .colors = {
      .background = GColorBlack,
      .foreground = GColorWhite,
    },
    .align = ActionMenuAlignCenter,
    .did_close = saved_am_closed_cb
  };
  s_saved_am = action_menu_open(&cfg);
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

static void saved_sel_changed_cb(MenuLayer *ml, MenuIndex new_idx, MenuIndex old_idx, void *ctx) {
  (void)ctx;
  if (s_saved_reloading || new_idx.row == old_idx.row) return;
  s_saved_reloading = true;
  s_saved_sel_row = new_idx.row;
  menu_layer_reload_data(ml);
  menu_layer_set_selected_index(ml, new_idx, MenuRowAlignCenter, false);
  s_saved_reloading = false;
}

static void saved_win_appear(Window *w) {
  (void)w;
  if (!hb_saved_has_any() && !s_saved_am && !s_saved_empty_transition) {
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
#if defined(PBL_ROUND)
  menu_layer_set_center_focused(s_saved_menu, true);
#endif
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
    s_saved_reloading = true;
    menu_layer_reload_data(s_saved_menu);
    menu_layer_set_selected_index(s_saved_menu, MenuIndex(0, 1), MenuRowAlignCenter, false);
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
    menu_layer_set_selected_index(s_saved_menu, MenuIndex(0, s_saved_sel_row), MenuRowAlignCenter, false);
    s_saved_reloading = false;
  }
}

// =============================================================================
// 2. FindWindow (start/find -> busstops)
//    Locates nearby stops via GPS with subtle stock Pebble search bob animation,
//    then reveals the native MenuLayer "Bus stops | N stops".
// =============================================================================

static Window *s_find_win;
static Layer *s_find_loading_layer;
static MenuLayer *s_stops_menu;
static int16_t s_find_bob_dy;
#ifndef PBL_PLATFORM_APLITE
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
#else
static void find_stop_anim(void) {}
static void find_start_anim(void) {}
#endif

static void find_loading_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t cx = b.size.w / 2;
  int16_t icon_y = (b.size.h * 26) / 100 + s_find_bob_dy;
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
  GRect b = layer_get_bounds(cell_layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  graphics_context_set_text_color(ctx, GColorBlack);

  char cnt_buf[16];
  snprintf(cnt_buf, sizeof(cnt_buf), "%d stops", g_app.stop_count);
  GFont hf = hb_is_large() ? g_app.f_24_bold : g_app.f_18_bold;
  GFont cf = hb_is_large() ? g_app.f_18 : g_app.f_14;
#if defined(PBL_ROUND)
  graphics_draw_text(ctx, cnt_buf, cf,
                     GRect(0, 6, b.size.w, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  graphics_draw_text(ctx, "Bus stops", hf,
                     GRect(0, hb_is_large() ? 24 : 20, b.size.w, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
#else
  graphics_draw_text(ctx, "Bus stops", hf,
                     GRect(6, hb_is_large() ? 0 : 1, b.size.w * 6 / 10, 28),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
  graphics_draw_text(ctx, cnt_buf, cf,
                     GRect(b.size.w / 2, hb_is_large() ? 5 : 4, b.size.w / 2 - 6, 22),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentRight, NULL);
#endif
}

static uint16_t s_stops_sel_row = 0;

static int16_t stops_cell_height_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  bool is_sel = (s_stops_sel_row == idx->row);
  if (is_sel) return hb_is_large() ? 72 : 54;
  return hb_is_large() ? 38 : 30;
}

static void stops_draw_row_cb(GContext *ctx, const Layer *cell_layer, MenuIndex *idx, void *ctx_ptr) {
  (void)ctx_ptr;
  if (idx->row >= g_app.stop_count) return;
  HbStop *s = &g_app.stops[idx->row];
  GRect b = layer_get_bounds(cell_layer);
  bool sel = (idx->row == s_stops_sel_row);

  GColor bg = sel ? hb_accent_color() : GColorWhite;
  GColor fg = sel ? GColorWhite : GColorBlack;
  graphics_context_set_fill_color(ctx, bg);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  graphics_context_set_text_color(ctx, fg);

  const char *disp_name = s->name;
  bool is_opp = hb_strip_opposite_prefix(s->name, &disp_name);
  int16_t opp_w = is_opp ? (hb_is_large() ? 14 : 11) : 0;
  int16_t opp_gap = is_opp ? 4 : 0;

#if defined(PBL_ROUND)
  if (!sel) {
    // Center unselected rows on Round with adaptive step-down so circular bezel never clips stop names
    int16_t max_w = b.size.w - 76 - opp_w - opp_gap;
    GFont uf = hb_is_large() ? g_app.f_24 : g_app.f_18;
    GSize tsz = graphics_text_layout_get_content_size(
        disp_name, uf, GRect(0, 0, 500, 32),
        GTextOverflowModeFill, GTextAlignmentLeft);
    if (tsz.w > max_w) {
      uf = hb_is_large() ? g_app.f_18 : g_app.f_14;
      tsz = graphics_text_layout_get_content_size(
          disp_name, uf, GRect(0, 0, max_w, 26),
          GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    }
    int16_t tw = tsz.w > max_w ? max_w : tsz.w;
    int16_t sx = (b.size.w - (14 + opp_w + opp_gap + tw)) / 2;
    int16_t th = (uf == g_app.f_24) ? 28 : ((uf == g_app.f_18) ? 22 : 18);
    hb_draw_arrow(ctx, GPoint(sx, (b.size.h - 9) / 2), 9, s->dir != 0, fg);
    if (is_opp) {
      hb_draw_opposite_icon(ctx, sx + 14, b.size.h / 2, opp_w, fg);
    }
    graphics_draw_text(ctx, disp_name, uf,
                       GRect(sx + 14 + opp_w + opp_gap, (b.size.h - th) / 2 - 2, tw + 4, th + 2),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    return;
  }
#endif

  int16_t inset = PBL_IF_ROUND_ELSE(28, 6);
  hb_draw_arrow(ctx, GPoint(inset, (b.size.h - 9) / 2), 9, s->dir != 0, fg);

  int16_t name_avail_w = b.size.w - inset * 2 - 15 - opp_w - opp_gap;
  GFont name_f = sel
      ? (hb_is_large() ? g_app.f_28_bold : g_app.f_18_bold)
      : (hb_is_large() ? g_app.f_24 : g_app.f_18);
  int16_t name_y = sel ? (hb_is_large() ? 2 : 3) : ((b.size.h - (hb_is_large() ? 28 : 22)) / 2 - 2);
  if (sel) {
    GSize nsz = graphics_text_layout_get_content_size(
        disp_name, name_f, GRect(0, 0, 500, 36),
        GTextOverflowModeFill, GTextAlignmentLeft);
    if (nsz.w > name_avail_w) {
      if (hb_is_large()) {
        name_f = g_app.f_24_bold;
        name_y = 5;
        nsz = graphics_text_layout_get_content_size(
            disp_name, name_f, GRect(0, 0, 500, 32),
            GTextOverflowModeFill, GTextAlignmentLeft);
        if (nsz.w > name_avail_w) {
          name_f = g_app.f_18_bold;
          name_y = 9;
        }
      } else {
        name_f = g_app.f_14_bold;
        name_y = 5;
      }
    }
  } else {
    GSize nsz = graphics_text_layout_get_content_size(
        disp_name, name_f, GRect(0, 0, 500, 32),
        GTextOverflowModeFill, GTextAlignmentLeft);
    if (nsz.w > name_avail_w) {
      name_f = hb_is_large() ? g_app.f_18 : g_app.f_14;
      name_y = (b.size.h - (hb_is_large() ? 22 : 18)) / 2 - 1;
    }
  }
  if (is_opp) {
    int16_t icon_cy = sel
        ? (name_y + ((name_f == g_app.f_28_bold) ? 18 : ((name_f == g_app.f_24_bold) ? 16 : ((name_f == g_app.f_18_bold) ? 12 : 10))))
        : (b.size.h / 2);
    hb_draw_opposite_icon(ctx, inset + 15, icon_cy, opp_w, fg);
  }
  graphics_draw_text(ctx, disp_name, name_f,
                     GRect(inset + 15 + opp_w + opp_gap, name_y, name_avail_w, hb_is_large() ? 34 : 24),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

  if (sel) {
    // Sub-row: "60 m · (32) in 5m", "60 m · (107) Now", "60 m · No live GPS", or "60 m · ..."
    int16_t sub_y = hb_is_large() ? 51 : 37;
    GFont sub_f = hb_is_large() ? g_app.f_18 : g_app.f_14;
    GFont eta_f = hb_is_large() ? g_app.f_18_bold : g_app.f_14_bold;
    char dist_buf[16];
    snprintf(dist_buf, sizeof(dist_buf), "%d m", s->dist_m);
    GSize dsz = graphics_text_layout_get_content_size(
        dist_buf, sub_f, GRect(0, 0, 64, 22),
        GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft);
    int16_t dx = inset + 15;
    graphics_draw_text(ctx, dist_buf, sub_f,
                       GRect(dx, sub_y - (hb_is_large() ? 11 : 8), dsz.w + 4, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);

    int16_t dot_sz = hb_is_large() ? 3 : 2;
    int16_t dot_x = dx + dsz.w + (hb_is_large() ? 7 : 5);
    int16_t bx = dot_x + dot_sz + (hb_is_large() ? 7 : 5);

    if (s->next_route[0] && s->next_min >= 0) {
      // Crisp separator dot between "60 m" and "(32) in 5m"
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
                         GRect(bx + bw + 5, sub_y - (hb_is_large() ? 11 : 8),
                               b.size.w - (bx + bw + 5) - inset, 22),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    } else if (s->next_min == -2 || s->next_min == -1) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(dot_x, sub_y - dot_sz / 2, dot_sz, dot_sz), 0, GCornerNone);
      graphics_context_set_text_color(ctx, GColorWhite);
      const char *hint = (s->next_min == -2) ? "No live GPS" : "...";
      graphics_draw_text(ctx, hint, sub_f,
                         GRect(bx, sub_y - (hb_is_large() ? 11 : 8),
                               b.size.w - bx - inset, 22),
                         GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    }
  }
}

static void stops_select_cb(MenuLayer *ml, MenuIndex *idx, void *ctx) {
  (void)ml; (void)ctx;
  if (idx->row >= g_app.stop_count) return;
  HbStop *s = &g_app.stops[idx->row];
  hb_tracker_window_push(s->id, s->name, s->dir, NULL);
}

static bool s_stops_reloading = false;

static void stops_sel_changed_cb(MenuLayer *ml, MenuIndex new_idx, MenuIndex old_idx, void *ctx) {
  (void)ctx;
  if (s_stops_reloading || new_idx.row == old_idx.row) return;
  s_stops_reloading = true;
  s_stops_sel_row = new_idx.row;
  menu_layer_reload_data(ml);
  menu_layer_set_selected_index(ml, new_idx, MenuRowAlignCenter, false);
  s_stops_reloading = false;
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
  if (show_loading) {
    find_start_anim();
  }
}

static void find_win_unload(Window *w) {
  (void)w;
  find_stop_anim();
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

void hb_find_window_push(bool animated) {
  g_app.gps_loc[0] = '\0';
  g_app.gps_acc_m = 0;
  if (!s_find_win) {
    s_find_win = window_create();
    window_set_background_color(s_find_win, GColorWhite);
    window_set_window_handlers(s_find_win, (WindowHandlers) {
      .load = find_win_load,
      .unload = find_win_unload
    });
  }
  if (!window_stack_contains_window(s_find_win)) {
    window_stack_push(s_find_win, animated);
  }
  hb_comm_request_find_stops();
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

// =============================================================================
// 3. CheckingWindow (start/saved/checking)
//    Shown while GPS resolves the closest bay for a saved route.
// =============================================================================

static Window *s_check_win;
static Layer *s_check_layer;

static void checking_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t cx = b.size.w / 2;
  hb_draw_checking_icon(ctx, GPoint(cx, (b.size.h * 30) / 100), hb_accent_color());

  graphics_context_set_text_color(ctx, GColorBlack);
  int16_t ty = (b.size.h * 46) / 100;
  GFont tf = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
  graphics_draw_text(ctx, "Checking...", tf,
                     GRect(12, ty, b.size.w - 24, 34),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  GFont sf = hb_is_large() ? g_app.f_24 : g_app.f_14;
  graphics_draw_text(ctx, "Checking which stop\nis closest to location", sf,
                     GRect(14, ty + (hb_is_large() ? 36 : 30), b.size.w - 28, 58),
                     GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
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
static ActionMenu *s_err_am;
static ActionMenuLevel *s_err_am_root;

static void err_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorWhite);
  graphics_fill_rect(ctx, b, 0, GCornerNone);

  int16_t cx = b.size.w / 2;
  hb_draw_hero_bus(ctx, GPoint(cx, (b.size.h * 28) / 100), hb_accent_color(), GColorWhite, true);

  const char *title = "Offline";
  const char *sub   = "Check Bluetooth\nand the Pebble app";
  char dyn_sub[64];
  const char *routes = g_app.active_stop_routes[0] ? g_app.active_stop_routes : g_app.active_filter_route;

  if (s_err_kind == HB_ERR_NOT_AVAILABLE) {
    title = "Not available";
    sub   = "HanoiBus covers\nHanoi only";
  } else if (s_err_kind == HB_ERR_LOCATION_OFF) {
    title = "Location off";
    sub   = "Enable GPS\nin the Pebble app";
  } else if (s_err_kind == HB_ERR_NO_LIVE_GPS) {
    title = "No live GPS";
    if (routes && routes[0]) {
      snprintf(dyn_sub, sizeof(dyn_sub), "Routes: %s\nNo live tracking", routes);
      sub = dyn_sub;
    } else {
      sub = "No live tracking\nat this stop";
    }
  } else if (s_err_kind == HB_ERR_NO_BUS) {
    title = "No bus for now";
    if (routes && routes[0]) {
      snprintf(dyn_sub, sizeof(dyn_sub), "Routes: %s\nBus starts at 5AM", routes);
      sub = dyn_sub;
    } else {
      sub = "Bus starts at 5AM";
    }
  }

  graphics_context_set_text_color(ctx, GColorBlack);
  int16_t ty = (b.size.h * 47) / 100;
  GFont tf = hb_is_large() ? g_app.f_28_bold : g_app.f_24_bold;
  graphics_draw_text(ctx, title, tf,
                     GRect(10, ty, b.size.w - 20, 34),
                     GTextOverflowModeTrailingEllipsis, GTextAlignmentCenter, NULL);
  GFont sf = hb_is_large() ? g_app.f_18 : g_app.f_14;
  graphics_draw_text(ctx, sub, sf,
                     GRect(14, ty + (hb_is_large() ? 36 : 30), b.size.w - 28, 66),
                     GTextOverflowModeWordWrap, GTextAlignmentCenter, NULL);
}

static void err_retry_cb(ActionMenu *am, const ActionMenuItem *item, void *ctx) {
  (void)am; (void)ctx;
  uintptr_t act = (uintptr_t)action_menu_item_get_action_data(item);
  if (s_err_win && window_stack_contains_window(s_err_win)) {
    window_stack_remove(s_err_win, true);
  }
  if (act == 2 && hb_saved_has_any()) {
    hb_saved_window_push(true);
    return;
  }
  if (g_app.active_stop_id > 0) {
    if (s_err_kind == HB_ERR_NO_LIVE_GPS || s_err_kind == HB_ERR_NO_BUS) {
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

static void err_am_closed_cb(ActionMenu *am, const ActionMenuItem *performed, void *ctx) {
  (void)am; (void)performed; (void)ctx;
  if (s_err_am_root) {
    action_menu_hierarchy_destroy(s_err_am_root, NULL, NULL);
    s_err_am_root = NULL;
  }
  s_err_am = NULL;
}

static void err_select_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  s_err_am_root = action_menu_level_create(2);
  action_menu_level_add_action(s_err_am_root, "Retry", err_retry_cb, (void *)1);
  if (hb_saved_has_any()) {
    action_menu_level_add_action(s_err_am_root, "Saved routes", err_retry_cb, (void *)2);
  }
  ActionMenuConfig cfg = (ActionMenuConfig) {
    .root_level = s_err_am_root,
    .colors = { .background = GColorBlack, .foreground = GColorWhite },
    .align = ActionMenuAlignCenter,
    .did_close = err_am_closed_cb
  };
  s_err_am = action_menu_open(&cfg);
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
