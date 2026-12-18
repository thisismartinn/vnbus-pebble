#include "hanoibus.h"
#include <string.h>

HbApp g_app;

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

static void tick_handler(struct tm *tick_time, TimeUnits units_changed) {
  (void)tick_time;
  (void)units_changed;
  hb_tracker_on_second_tick();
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
  g_app.f_bitham_30 = fonts_get_system_font(FONT_KEY_BITHAM_30_BLACK);
#if PBL_DISPLAY_WIDTH >= 200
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

  load_fonts();
  hb_storage_load();
  hb_comm_init();

  tick_timer_service_subscribe(SECOND_UNIT, tick_handler);

  // Boot routing: >= 1 saved route -> Saved Routes; 0 saved routes -> /find directly!
  if (hb_saved_has_any()) {
    hb_saved_window_push(false);
  } else {
    hb_find_window_push(false);
  }
}

static void deinit(void) {
  tick_timer_service_unsubscribe();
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
