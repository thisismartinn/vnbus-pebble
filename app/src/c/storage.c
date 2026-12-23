#include "hanoibus.h"
#include <string.h>

static uint32_t city_count_key(void) {
  return (g_app.active_city == HB_CITY_HCM) ? HB_PERSIST_SAVED_COUNT_HCM : HB_PERSIST_SAVED_COUNT;
}

static uint32_t city_base_key(void) {
  return (g_app.active_city == HB_CITY_HCM) ? HB_PERSIST_SAVED_BASE_HCM : HB_PERSIST_SAVED_BASE;
}

static void load_active_city_saved(void) {
  g_app.saved_count = 0;
  if (!persist_exists(HB_PERSIST_VERSION) ||
      persist_read_int(HB_PERSIST_VERSION) != HB_SCHEMA_VER) {
    return;
  }

  uint32_t ckey = city_count_key();
  uint32_t bkey = city_base_key();
  int32_t count = persist_exists(ckey) ? persist_read_int(ckey) : 0;
  if (count < 0) count = 0;
  if (count > HB_MAX_SAVED_ROUTES) count = HB_MAX_SAVED_ROUTES;

  uint8_t loaded = 0;
  for (int i = 0; i < count; i++) {
    HbSavedRoute item;
    memset(&item, 0, sizeof(item));
    if (persist_exists(bkey + i) &&
        persist_read_data(bkey + i, &item, sizeof(item)) == (int)sizeof(item) &&
        item.route[0] != '\0' && (item.dir_mask & HB_DIR_BOTH) != 0) {
      g_app.saved[loaded++] = item;
    }
  }
  g_app.saved_count = loaded;
}

void hb_storage_load(void) {
  g_app.saved_count = 0;
  g_app.alert_lead_min = 2;
#ifndef PBL_PLATFORM_APLITE
  g_app.resume_last_stop = true;
#endif
  g_app.active_city = HB_CITY_HN;

  if (persist_exists(HB_PERSIST_ALERT_MIN)) {
    int32_t m = persist_read_int(HB_PERSIST_ALERT_MIN);
    if (m >= 1 && m <= 10) {
      g_app.alert_lead_min = (uint8_t)m;
    }
  }

#ifndef PBL_PLATFORM_APLITE
  if (persist_exists(HB_PERSIST_RESUME_LAST)) {
    g_app.resume_last_stop = (persist_read_int(HB_PERSIST_RESUME_LAST) != 0);
  }
#endif

  if (persist_exists(HB_PERSIST_ACTIVE_CITY)) {
    int32_t c = persist_read_int(HB_PERSIST_ACTIVE_CITY);
    if (c == HB_CITY_HN || c == HB_CITY_HCM) {
      g_app.active_city = (uint8_t)c;
    }
  }

  load_active_city_saved();
}

void hb_storage_save(void) {
  persist_write_int(HB_PERSIST_VERSION, HB_SCHEMA_VER);
  persist_write_int(HB_PERSIST_ACTIVE_CITY, g_app.active_city);
  persist_write_int(HB_PERSIST_ALERT_MIN, g_app.alert_lead_min);
#ifndef PBL_PLATFORM_APLITE
  persist_write_int(HB_PERSIST_RESUME_LAST, g_app.resume_last_stop ? 1 : 0);
#endif
  uint32_t ckey = city_count_key();
  uint32_t bkey = city_base_key();
  persist_write_int(ckey, g_app.saved_count);
  for (int i = 0; i < HB_MAX_SAVED_ROUTES; i++) {
    if (i < g_app.saved_count) {
      persist_write_data(bkey + i, &g_app.saved[i], sizeof(HbSavedRoute));
    } else if (persist_exists(bkey + i)) {
      persist_delete(bkey + i);
    }
  }
}

void hb_storage_set_city(uint8_t city) {
  if (city > HB_CITY_HCM || city == g_app.active_city) return;
  g_app.active_city = city;
  persist_write_int(HB_PERSIST_ACTIVE_CITY, city);
  g_app.pinned_route[0] = '\0';
#ifndef PBL_PLATFORM_APLITE
  hb_storage_clear_last_stop();
#endif
  load_active_city_saved();
  hb_saved_window_on_city_changed();
}

#ifndef PBL_PLATFORM_APLITE
void hb_storage_save_last_stop(int32_t stop_id, const char *stop_name, uint8_t stop_dir) {
  if (stop_id <= 0 || !stop_name || !stop_name[0]) return;
  HbLastStop ls;
  memset(&ls, 0, sizeof(ls));
  ls.stop_id = stop_id;
  ls.stop_dir = stop_dir;
  ls.city = g_app.active_city;
  ls.ts = time(NULL);
  hb_strcopy(ls.stop_name, sizeof(ls.stop_name), stop_name);
  persist_write_data(HB_PERSIST_LAST_STOP, &ls, sizeof(ls));
}

bool hb_storage_load_last_stop(HbLastStop *out) {
  if (!out || !persist_exists(HB_PERSIST_LAST_STOP)) return false;
  memset(out, 0, sizeof(*out));
  if (persist_read_data(HB_PERSIST_LAST_STOP, out, sizeof(*out)) != (int)sizeof(*out)) {
    return false;
  }
  return out->stop_id > 0 && out->stop_name[0] != '\0' && out->city == g_app.active_city;
}

void hb_storage_clear_last_stop(void) {
  if (persist_exists(HB_PERSIST_LAST_STOP)) {
    persist_delete(HB_PERSIST_LAST_STOP);
  }
}
#endif

int hb_saved_find(const char *route) {
  if (!route || route[0] == '\0') return -1;
  for (int i = 0; i < g_app.saved_count; i++) {
    if (strcmp(g_app.saved[i].route, route) == 0) {
      return i;
    }
  }
  return -1;
}

bool hb_saved_has_any(void) {
  return g_app.saved_count > 0;
}

bool hb_saved_add_both(const char *route, const char *out_dest, const char *in_dest, const char *stop_name) {
  if (!route || route[0] == '\0') return false;
  int idx = hb_saved_find(route);
  if (idx < 0) {
    if (g_app.saved_count >= HB_MAX_SAVED_ROUTES) {
      return false;
    }
    idx = g_app.saved_count++;
    memset(&g_app.saved[idx], 0, sizeof(HbSavedRoute));
    snprintf(g_app.saved[idx].route, sizeof(g_app.saved[idx].route), "%s", route);
  }
  g_app.saved[idx].dir_mask = HB_DIR_BOTH;
  if (out_dest && out_dest[0]) {
    snprintf(g_app.saved[idx].out_dest, sizeof(g_app.saved[idx].out_dest), "%s", out_dest);
  } else if (g_app.saved[idx].out_dest[0] == '\0') {
    snprintf(g_app.saved[idx].out_dest, sizeof(g_app.saved[idx].out_dest), "Forward");
  }
  if (in_dest && in_dest[0]) {
    snprintf(g_app.saved[idx].in_dest, sizeof(g_app.saved[idx].in_dest), "%s", in_dest);
  } else if (g_app.saved[idx].in_dest[0] == '\0') {
    snprintf(g_app.saved[idx].in_dest, sizeof(g_app.saved[idx].in_dest), "Return");
  }
  if (stop_name && stop_name[0]) {
    snprintf(g_app.saved[idx].last_stop, sizeof(g_app.saved[idx].last_stop), "%s", stop_name);
  }
  hb_storage_save();
  hb_saved_window_reload();
  return true;
}

void hb_saved_remove_dir(const char *route, uint8_t dir_bit) {
  int idx = hb_saved_find(route);
  if (idx < 0) return;
  g_app.saved[idx].dir_mask &= (uint8_t)(~dir_bit);
  if ((g_app.saved[idx].dir_mask & HB_DIR_BOTH) == 0) {
    hb_saved_remove_all(route);
    return;
  }
  hb_storage_save();
  hb_saved_window_reload();
}

void hb_saved_remove_all(const char *route) {
  int idx = hb_saved_find(route);
  if (idx < 0) return;
  for (int i = idx; i < g_app.saved_count - 1; i++) {
    g_app.saved[i] = g_app.saved[i + 1];
  }
  g_app.saved_count--;
  hb_storage_save();
  hb_saved_window_reload();
}
