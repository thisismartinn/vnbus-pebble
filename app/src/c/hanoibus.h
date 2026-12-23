#pragma once
#include <pebble.h>

// =============================================================================
// HanoiBus — Shared Types, Constants, Layout & Module Prototypes
// Light-mode-only design across all 7 Pebble platforms (asterix, obelix,
// getafix, aplite, basalt, chalk, diorite).
// =============================================================================

#ifdef PBL_PLATFORM_APLITE
#define HB_MAX_SAVED_ROUTES 2
#define HB_MAX_STOPS        4
#define HB_MAX_ETAS         4
#define HB_STOP_NAME_LEN    24
#define HB_DEST_NAME_LEN    18
#define HB_TERM_LEN         12
#define HB_ROUTES_LEN       16
#else
#define HB_MAX_SAVED_ROUTES 8
#define HB_MAX_STOPS        12
#define HB_MAX_ETAS         10
#define HB_STOP_NAME_LEN    48
#define HB_DEST_NAME_LEN    36
#define HB_TERM_LEN         24
#define HB_ROUTES_LEN       36
#endif

// Direction bitmask for saved routes (Tuyen di = Forward, Tuyen ve = Return)
#define HB_DIR_OUTBOUND     0x01
#define HB_DIR_INBOUND      0x02
#define HB_DIR_BOTH         (HB_DIR_OUTBOUND | HB_DIR_INBOUND)
// Packed flag in HbBusEta.dir bit 2 for scheduled (type=1) terminus departures
#define HB_ETA_SCHEDULED    0x04

// City IDs for partitioned saved routes & header labels
#define HB_CITY_HN          0
#define HB_CITY_HCM         1

// Persistent storage keys (Hanoi keeps legacy 10 / 20..27 keys for zero-loss migration)
#define HB_PERSIST_ACTIVE_CITY      9
#define HB_PERSIST_SAVED_COUNT      10
#define HB_PERSIST_SAVED_BASE       20   // 20..27 (Hanoi SavedRoute items)
#define HB_PERSIST_ALERT_MIN        40
#define HB_PERSIST_RESUME_LAST      41
#define HB_PERSIST_SAVED_COUNT_HCM  50
#define HB_PERSIST_SAVED_BASE_HCM   60   // 60..67 (HCMC SavedRoute items)
#define HB_PERSIST_LAST_STOP        70
#define HB_PERSIST_VERSION          99
#define HB_SCHEMA_VER               2

// AppMessage command IDs (Watch -> Phone)
enum {
  HB_CMD_FIND_STOPS     = 1,
  HB_CMD_FETCH_STOP_ETA = 2,
  HB_CMD_FIND_ROUTE     = 3,
  HB_CMD_FORCE_REFRESH  = 4,
  HB_CMD_TIMELINE_PIN   = 5,
  HB_CMD_UNPIN_TIMELINE = 6,
  HB_CMD_OPPOSITE_STOP  = 7
};

// Status codes (Phone -> Watch)
enum {
  HB_STATUS_OK        = 0,
  HB_STATUS_OFFLINE   = 1,
  HB_STATUS_NO_GPS    = 2,
  HB_STATUS_NOT_HANOI = 3,
  HB_STATUS_NO_BUS    = 4,
  HB_STATUS_CHECKING  = 5,
  HB_STATUS_NO_OPPOSITE = 6
};

// Empty-stop reason codes carried in EtaDir when EtaCount == 0
enum {
  HB_EMPTY_CLOSED     = 0,
  HB_EMPTY_NO_GPS     = 1,
  HB_EMPTY_NO_BUS_NOW = 2
};

typedef enum {
  HB_ERR_OFFLINE = 0,
  HB_ERR_NOT_AVAILABLE,
  HB_ERR_LOCATION_OFF,
  HB_ERR_NO_BUS,
  HB_ERR_NO_LIVE_GPS,
  HB_ERR_NO_BUS_NOW
} HbErrorKind;

typedef struct {
  char route[10];
  uint8_t dir_mask;         // HB_DIR_OUTBOUND | HB_DIR_INBOUND
  char out_dest[HB_TERM_LEN];   // e.g. "Nhon"
  char in_dest[HB_TERM_LEN];    // e.g. "Giap Bat"
  char last_stop[HB_STOP_NAME_LEN > 28 ? 28 : HB_STOP_NAME_LEN]; // e.g. "64 Giai Phong"
} HbSavedRoute;

typedef struct {
  int32_t id;
  char name[HB_STOP_NAME_LEN];
  int16_t dist_m;
  uint8_t dir;              // bit0 = legacy down flag; bits1-4 = bearing octant+1 (0=N..7=NW), 0 = unknown
  char next_route[10];
  int16_t next_min;         // -1 if unknown
} HbStop;

typedef struct {
  char route[10];
  char dest[HB_DEST_NAME_LEN];
  int16_t sec_left;         // counts down locally every second
  uint8_t dir;              // bits 0-1: HB_DIR_OUTBOUND/INBOUND; bit 2: HB_ETA_SCHEDULED
  char out_dest[HB_TERM_LEN];
  char in_dest[HB_TERM_LEN];
} HbBusEta;

#ifndef PBL_PLATFORM_APLITE
typedef struct {
  int32_t stop_id;
  uint8_t stop_dir;
  uint8_t city;
  time_t  ts;
  char    stop_name[HB_STOP_NAME_LEN];
} HbLastStop;
#endif

typedef struct {
  // Loaded fonts (System Gothic = exact Renaissance metrics + Pebble language pack support)
  GFont f_14;
  GFont f_14_bold;
  GFont f_18;
  GFont f_18_bold;
  GFont f_24;
  GFont f_24_bold;
  GFont f_28;
  GFont f_28_bold;
#if PBL_DISPLAY_WIDTH >= 200
  GFont f_bitham_30;
  GFont f_bitham_42;
#endif

  // Connection & GPS state
  bool js_ready;
  bool bt_connected;
  int16_t gps_acc_m;
  char gps_loc[HB_STOP_NAME_LEN];

  // Persistent saved routes (partitioned per active_city)
  uint8_t active_city;
  uint8_t saved_count;
  HbSavedRoute saved[HB_MAX_SAVED_ROUTES];
  uint8_t alert_lead_min;
#ifndef PBL_PLATFORM_APLITE
  bool resume_last_stop;
#endif

  // Session pinned route (empty = unpinned)
  char pinned_route[10];

  // Nearby stops list (/find -> /busstops)
  bool stops_loading;
  uint8_t stop_count;
  HbStop stops[HB_MAX_STOPS];

  // Active tracker state
  bool tracker_loading;
  int32_t active_stop_id;
  char active_stop_name[HB_STOP_NAME_LEN];
  char active_stop_routes[HB_ROUTES_LEN];
  uint8_t active_stop_empty_reason;
  uint8_t active_stop_dir;
  char active_filter_route[10];  // non-empty if opened from Saved Routes
  uint8_t eta_count;
  HbBusEta etas[HB_MAX_ETAS];
#ifndef PBL_PLATFORM_APLITE
  int16_t hero_next_sec;         // 2nd-bus ETA in seconds for hero route (0 = none)
#endif
  int16_t poll_sec;
  time_t last_eta_sync;
  bool offline_failed;

  // Active checking context
  char checking_route[10];
  uint8_t checking_dir_mask;

#ifndef PBL_PLATFORM_APLITE
  // Last AppGlance summary (SDK 4+ only)
  char glance_route[10];
  char glance_stop[32];
  time_t glance_arrival_ts;
#endif
} HbApp;

extern HbApp g_app;

// Platform visual helpers (Light Mode Only!)
static inline GColor hb_accent_color(void) {
  return PBL_IF_COLOR_ELSE(GColorCobaltBlue, GColorBlack);
}

static inline bool hb_is_large(void) {
  return PBL_DISPLAY_WIDTH >= 200;
}

void hb_strcopy(char *dst, size_t dst_sz, const char *src);

// Detects UTF-8 "↔ " prefix (\xE2\x86\x94) so watch draws a crisp vector ↔ icon (never a missing-glyph box)
bool hb_strip_opposite_prefix(const char *s, const char **out_rest);

// storage.c
void hb_storage_load(void);
void hb_storage_save(void);
void hb_storage_set_city(uint8_t city);
#ifndef PBL_PLATFORM_APLITE
void hb_storage_save_last_stop(int32_t stop_id, const char *stop_name, uint8_t stop_dir);
bool hb_storage_load_last_stop(HbLastStop *out);
void hb_storage_clear_last_stop(void);
#endif
int  hb_saved_find(const char *route);
bool hb_saved_has_any(void);
bool hb_saved_add_both(const char *route, const char *out_dest, const char *in_dest, const char *stop_name);
void hb_saved_remove_dir(const char *route, uint8_t dir_bit);
void hb_saved_remove_all(const char *route);

// ui_draw.c
int16_t hb_round_inset(int16_t y, GRect bounds);
void hb_draw_stop_dir(GContext *ctx, GPoint origin, int16_t size, uint8_t dir, GColor color);
bool hb_stop_dir_is_down(uint8_t dir);
void hb_chip_ring(bool ring);  // next badge draw: hollow ring (Return) instead of solid (Forward)
void hb_draw_arrow(GContext *ctx, GPoint origin, int16_t size, bool down, GColor color);
void hb_draw_both_arrows(GContext *ctx, GPoint origin, GColor color);
void hb_draw_opposite_icon(GContext *ctx, GPoint origin, GColor color);
void hb_draw_mini_bus(GContext *ctx, GPoint origin, GColor color);
void hb_draw_hero_bus(GContext *ctx, GPoint center, GColor fg, GColor bg, bool alert_badge);
void hb_draw_search_icon(GContext *ctx, GPoint center, int16_t radius, GColor color);
void hb_draw_checking_icon(GContext *ctx, GPoint center, GColor color);
void hb_draw_flag_icon(GContext *ctx, GPoint center, GColor color, bool mini);
void hb_draw_save_icon(GContext *ctx, GPoint center, GColor color, bool mini);
#ifndef PBL_PLATFORM_APLITE
void hb_draw_clock_icon(GContext *ctx, GPoint center, GColor color, bool mini);
#endif
int16_t hb_hero_badge_half_w(int16_t radius, const char *route);
void hb_draw_route_badge_small(GContext *ctx, int16_t x, int16_t cy, const char *route, GColor bg, GColor fg, int16_t *out_w);
void hb_draw_route_badge_hero(GContext *ctx, GPoint center, int16_t radius, const char *route, GColor bg, GColor fg);

// comm.c
void hb_comm_init(void);
void hb_comm_deinit(void);
void hb_comm_request_find_stops(void);
void hb_comm_request_stop_eta(int32_t stop_id, bool force);
void hb_comm_request_opposite_stop(int32_t stop_id);
void hb_tracker_notify_no_opposite(void);
void hb_comm_request_find_route(const char *route, uint8_t dir_mask);
void hb_comm_request_timeline_pin(const char *route, const char *stop_name, const char *dest, int16_t eta_sec);
void hb_comm_request_timeline_unpin(const char *route);

// windows_start.c
void hb_saved_window_push(bool animated);
void hb_saved_window_reload(void);
void hb_saved_window_remove(void);
void hb_saved_window_on_city_changed(void);
void hb_find_window_push(bool animated);
#ifndef PBL_PLATFORM_APLITE
void hb_find_window_push_deferred(void);
#endif
bool hb_find_window_is_open(void);
void hb_find_window_on_stops_ready(void);
void hb_find_window_refresh_stops(void);
void hb_find_window_redraw(void);
void hb_checking_window_push(const char *route, uint8_t dir_mask);
void hb_checking_window_close(void);
void hb_error_window_push(HbErrorKind kind, bool replace_top);

// window_tracker.c
void hb_tracker_window_push(int32_t stop_id, const char *stop_name, uint8_t stop_dir, const char *filter_route);
void hb_tracker_on_eta_update(void);
void hb_tracker_on_second_tick(void);
void hb_tracker_open_from_checking(int32_t stop_id, const char *stop_name, uint8_t stop_dir);

// main.c
void hb_update_app_glance(void);
void hb_tick_set_active(bool active);

typedef void (*HbMenuActionCb)(uintptr_t act);
typedef void (*HbMenuCloseCb)(void);

void hb_am_begin(uint8_t capacity);
void hb_am_add(const char *label, HbMenuActionCb cb, uintptr_t act);
void hb_am_add_remove_route_items(const HbSavedRoute *sr, HbMenuActionCb cb,
                                  uintptr_t act_out, uintptr_t act_in, uintptr_t act_all);
void hb_am_set_result_window(Window *win);
bool hb_am_open(HbMenuCloseCb on_close);
