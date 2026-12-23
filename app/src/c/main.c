#include "hanoibus.h"
#include <string.h>

HbApp g_app;

void hb_strcopy(char *dst, size_t dst_sz, const char *src) {
  if (!dst || dst_sz == 0) return;
  if (!src) { dst[0] = '\0'; return; }
  size_t i = 0;
  for (; i + 1 < dst_sz && src[i] != '\0'; i++) {
    dst[i] = src[i];
  }
  // Never leave a truncated multi-byte UTF-8 sequence at the end
  if (src[i] != '\0' && i > 0) {
    while (i > 0 && ((uint8_t)dst[i - 1] & 0xC0) == 0x80) {
      i--;
    }
    if (i > 0 && ((uint8_t)dst[i - 1] & 0x80) != 0) {
      i--;
    }
  }
  dst[i] = '\0';
}

bool hb_strip_opposite_prefix(const char *s, const char **out_rest) {
  if (s && (uint8_t)s[0] == 0xE2 && (uint8_t)s[1] == 0x86 && (uint8_t)s[2] == 0x94) {
    const char *r = s + 3;
    while (*r == ' ') r++;
    if (out_rest) *out_rest = r;
    return true;
  }
  if (out_rest) *out_rest = s ? s : "";
  return false;
}

#if PBL_API_EXISTS(app_glance_reload)
static void app_glance_cb(AppGlanceReloadSession *session, size_t limit, void *ctx) {
  (void)ctx;
  if (limit < 1 || g_app.glance_route[0] == '\0' || g_app.glance_arrival_ts <= time(NULL)) {
    return;
  }
  static char subtitle[96];
  const char *stop_rest = g_app.glance_stop;
  bool is_opp = hb_strip_opposite_prefix(g_app.glance_stop, &stop_rest);
  snprintf(subtitle, sizeof(subtitle), "%s in {time_until(%ld)|format('%%r')} \xC2\xB7 %s%s",
           g_app.glance_route, (long)g_app.glance_arrival_ts,
           is_opp ? "\xC4\x90" "D " : "", stop_rest);
  const AppGlanceSlice slice = (AppGlanceSlice) {
    .layout = {
      .icon = PUBLISHED_ID_BUS_PIN,
      .subtitle_template_string = subtitle
    },
    .expiration_time = g_app.glance_arrival_ts + 60
  };
  app_glance_add_slice(session, slice);
}
#endif

void hb_update_app_glance(void) {
#if PBL_API_EXISTS(app_glance_reload)
  app_glance_reload(app_glance_cb, NULL);
#endif
}

static bool s_tick_active = false;

static void tick_handler(struct tm *tick_time, TimeUnits units_changed) {
  (void)tick_time;
  (void)units_changed;
  hb_tracker_on_second_tick();
}

void hb_tick_set_active(bool active) {
  if (active && !s_tick_active) {
    tick_timer_service_subscribe(SECOND_UNIT, tick_handler);
    s_tick_active = true;
  } else if (!active && s_tick_active) {
    tick_timer_service_unsubscribe();
    s_tick_active = false;
  }
}

typedef struct {
  const char *label;
  HbMenuActionCb cb;
  uintptr_t act;
} HbMenuItem;

static HbMenuItem s_am_items[5];
static uint8_t s_am_count;
static HbMenuCloseCb s_open_am_on_close;
#ifdef PBL_PLATFORM_APLITE
static char s_am_out[26];
static char s_am_in[26];
static char s_am_all[22];

static Window *s_am_win;
static Layer *s_am_layer;
static Window *s_am_res_win;
static uint8_t s_am_sel;

static void am_draw(Layer *layer, GContext *ctx) {
  GRect b = layer_get_bounds(layer);
  graphics_context_set_fill_color(ctx, GColorBlack);
  graphics_fill_rect(ctx, b, 0, GCornerNone);
  if (s_am_count == 0) return;

  int16_t row_h = 28;
  int16_t y = (b.size.h - (int16_t)s_am_count * row_h) / 2;
  for (uint8_t i = 0; i < s_am_count; i++) {
    bool sel = (i == s_am_sel);
    if (sel) {
      graphics_context_set_fill_color(ctx, GColorWhite);
      graphics_fill_rect(ctx, GRect(0, y, b.size.w, row_h), 0, GCornerNone);
    }
    graphics_context_set_text_color(ctx, sel ? GColorBlack : GColorWhite);
    graphics_draw_text(ctx, s_am_items[i].label, sel ? g_app.f_18_bold : g_app.f_18,
                       GRect(8, y + 2, b.size.w - 16, 22),
                       GTextOverflowModeTrailingEllipsis, GTextAlignmentLeft, NULL);
    y += row_h;
  }
}

static void am_up_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_am_sel > 0) {
    s_am_sel--;
    if (s_am_layer) layer_mark_dirty(s_am_layer);
  }
}

static void am_down_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_am_sel + 1 < s_am_count) {
    s_am_sel++;
    if (s_am_layer) layer_mark_dirty(s_am_layer);
  }
}

static void am_select_click(ClickRecognizerRef rec, void *ctx) {
  (void)rec; (void)ctx;
  if (s_am_sel >= s_am_count) return;
  HbMenuActionCb cb = s_am_items[s_am_sel].cb;
  uintptr_t act = s_am_items[s_am_sel].act;
  HbMenuCloseCb on_close = s_open_am_on_close;
  s_open_am_on_close = NULL;
  s_am_res_win = NULL;
  if (cb) cb(act);
  Window *res = s_am_res_win;
  s_am_res_win = NULL;
  if (s_am_win) window_stack_remove(s_am_win, false);
  if (res) window_stack_push(res, false);
  if (on_close) on_close();
}

static void am_click_config(void *ctx) {
  (void)ctx;
  window_single_click_subscribe(BUTTON_ID_UP, am_up_click);
  window_single_click_subscribe(BUTTON_ID_DOWN, am_down_click);
  window_single_click_subscribe(BUTTON_ID_SELECT, am_select_click);
}

static void am_win_load(Window *w) {
  Layer *root = window_get_root_layer(w);
  s_am_layer = layer_create(layer_get_bounds(root));
  layer_set_update_proc(s_am_layer, am_draw);
  layer_add_child(root, s_am_layer);
  window_set_click_config_provider(w, am_click_config);
}

static void am_win_unload(Window *w) {
  (void)w;
  if (s_am_layer) {
    layer_destroy(s_am_layer);
    s_am_layer = NULL;
  }
  if (s_am_win) {
    window_destroy(s_am_win);
    s_am_win = NULL;
  }
  HbMenuCloseCb cb = s_open_am_on_close;
  s_open_am_on_close = NULL;
  if (cb) cb();
}

void hb_am_begin(uint8_t capacity) {
  (void)capacity;
  s_am_count = 0;
  s_am_sel = 0;
  s_am_res_win = NULL;
}

void hb_am_add(const char *label, HbMenuActionCb cb, uintptr_t act) {
  if (s_am_count >= 5) return;
  s_am_items[s_am_count++] = (HbMenuItem) { .label = label, .cb = cb, .act = act };
}

void hb_am_set_result_window(Window *win) {
  s_am_res_win = win;
}

bool hb_am_open(HbMenuCloseCb on_close) {
  if (s_am_count == 0) return false;
  s_open_am_on_close = on_close;
  s_am_win = window_create();
  if (!s_am_win) {
    s_open_am_on_close = NULL;
    return false;
  }
  window_set_background_color(s_am_win, GColorBlack);
  window_set_window_handlers(s_am_win, (WindowHandlers) {
    .load = am_win_load,
    .unload = am_win_unload
  });
  window_stack_push(s_am_win, false);
  return true;
}
#else
static char s_am_out[36];
static char s_am_in[36];
static char s_am_all[28];

static ActionMenuLevel *s_open_am_root;
static ActionMenu *s_active_am;

static void native_am_action_cb(ActionMenu *am, const ActionMenuItem *item, void *ctx) {
  (void)ctx;
  uintptr_t idx = (uintptr_t)action_menu_item_get_action_data(item);
  if (idx >= s_am_count || !s_am_items[idx].cb) return;
  s_active_am = am;
  s_am_items[idx].cb(s_am_items[idx].act);
  s_active_am = NULL;
}

static void am_did_close_cb(ActionMenu *am, const ActionMenuItem *performed, void *ctx) {
  (void)am; (void)performed; (void)ctx;
  if (s_open_am_root) {
    action_menu_hierarchy_destroy(s_open_am_root, NULL, NULL);
    s_open_am_root = NULL;
  }
  HbMenuCloseCb cb = s_open_am_on_close;
  s_open_am_on_close = NULL;
  if (cb) cb();
}

void hb_am_begin(uint8_t capacity) {
  s_am_count = 0;
  s_open_am_root = action_menu_level_create(capacity);
}

void hb_am_add(const char *label, HbMenuActionCb cb, uintptr_t act) {
  if (s_am_count >= 5 || !s_open_am_root) return;
  uint8_t idx = s_am_count++;
  s_am_items[idx] = (HbMenuItem) { .label = label, .cb = cb, .act = act };
  action_menu_level_add_action(s_open_am_root, label, native_am_action_cb, (void *)(uintptr_t)idx);
}

void hb_am_set_result_window(Window *win) {
  if (s_active_am && win) {
    action_menu_set_result_window(s_active_am, win);
  }
}

bool hb_am_open(HbMenuCloseCb on_close) {
  if (!s_open_am_root || s_am_count == 0) return false;
  s_open_am_on_close = on_close;
  ActionMenuConfig cfg = (ActionMenuConfig) {
    .root_level = s_open_am_root,
    .colors = { .background = GColorBlack, .foreground = GColorWhite },
    .align = ActionMenuAlignCenter,
    .did_close = am_did_close_cb
  };
  return action_menu_open(&cfg) != NULL;
}
#endif

void hb_am_add_remove_route_items(const HbSavedRoute *sr, HbMenuActionCb cb,
                                  uintptr_t act_out, uintptr_t act_in, uintptr_t act_all) {
  if (sr->dir_mask & HB_DIR_OUTBOUND) {
#if PBL_DISPLAY_WIDTH <= 144
    snprintf(s_am_out, sizeof(s_am_out), "Remove Out (%.10s)", sr->out_dest[0] ? sr->out_dest : "Out");
#else
    snprintf(s_am_out, sizeof(s_am_out), "Remove Forward (%.16s)", sr->out_dest[0] ? sr->out_dest : "Out");
#endif
    hb_am_add(s_am_out, cb, act_out);
  }
  if (sr->dir_mask & HB_DIR_INBOUND) {
#if PBL_DISPLAY_WIDTH <= 144
    snprintf(s_am_in, sizeof(s_am_in), "Remove In (%.11s)", sr->in_dest[0] ? sr->in_dest : "In");
#else
    snprintf(s_am_in, sizeof(s_am_in), "Remove Return (%.17s)", sr->in_dest[0] ? sr->in_dest : "In");
#endif
    hb_am_add(s_am_in, cb, act_in);
  }
#if PBL_DISPLAY_WIDTH <= 144
  snprintf(s_am_all, sizeof(s_am_all), "Remove route %.8s", sr->route);
#else
  snprintf(s_am_all, sizeof(s_am_all), "Remove route %.12s", sr->route);
#endif
  hb_am_add(s_am_all, cb, act_all);
}

static void load_fonts(void) {
  g_app.f_14      = fonts_get_system_font(FONT_KEY_GOTHIC_14);
  g_app.f_14_bold = fonts_get_system_font(FONT_KEY_GOTHIC_14_BOLD);
  g_app.f_18      = fonts_get_system_font(FONT_KEY_GOTHIC_18);
  g_app.f_18_bold = fonts_get_system_font(FONT_KEY_GOTHIC_18_BOLD);
  g_app.f_24      = fonts_get_system_font(FONT_KEY_GOTHIC_24);
  g_app.f_24_bold   = fonts_get_system_font(FONT_KEY_GOTHIC_24_BOLD);
  g_app.f_28        = fonts_get_system_font(FONT_KEY_GOTHIC_28);
  g_app.f_28_bold   = fonts_get_system_font(FONT_KEY_GOTHIC_28_BOLD);
#if PBL_DISPLAY_WIDTH >= 200
  g_app.f_bitham_30 = fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK);
  g_app.f_bitham_42 = fonts_get_system_font(FONT_KEY_BITHAM_42_BOLD);
#endif
}

static void unload_fonts(void) {
  // System fonts only — zero custom font RAM/flash overhead
}

static void init(void) {
  memset(&g_app, 0, sizeof(g_app));
  g_app.poll_sec = 20;
  g_app.alert_lead_min = 2;
#ifndef PBL_PLATFORM_APLITE
  g_app.resume_last_stop = true;
#endif

  load_fonts();
  hb_storage_load();
  hb_comm_init();

  // Boot routing: >= 1 saved route -> Saved Routes; 0 saved routes -> /find directly.
#ifndef PBL_PLATFORM_APLITE
  // If enabled and reopened within 15 min of tracking a stop, resume that stop with zero GPS wait.
  HbLastStop last;
  time_t now = time(NULL);
  bool can_resume = g_app.resume_last_stop &&
                    hb_storage_load_last_stop(&last) &&
                    (now >= last.ts) && ((now - last.ts) <= 15 * 60);
  if (hb_saved_has_any()) {
    hb_saved_window_push(false);
  } else if (can_resume) {
    hb_find_window_push_deferred();
  } else {
    hb_find_window_push(false);
  }
  if (can_resume) {
    hb_tracker_window_push(last.stop_id, last.stop_name, last.stop_dir, NULL);
  }
#else
  if (hb_saved_has_any()) {
    hb_saved_window_push(false);
  } else {
    hb_find_window_push(false);
  }
#endif
}

static void deinit(void) {
  hb_tick_set_active(false);
  hb_update_app_glance();
  hb_comm_deinit();
  unload_fonts();
}

int main(void) {
  init();
  app_event_loop();
  deinit();
  return 0;
}
