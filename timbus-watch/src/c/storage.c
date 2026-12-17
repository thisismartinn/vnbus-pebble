#include "hanoibus.h"
#include <string.h>

void hb_storage_load(void) {
  g_app.saved_count = 0;
  g_app.alert_lead_min = 2;

  if (persist_exists(HB_PERSIST_ALERT_MIN)) {
    int32_t m = persist_read_int(HB_PERSIST_ALERT_MIN);
    if (m >= 1 && m <= 10) {
      g_app.alert_lead_min = (uint8_t)m;
    }
  }

  if (!persist_exists(HB_PERSIST_VERSION) ||
      persist_read_int(HB_PERSIST_VERSION) != HB_SCHEMA_VER) {
    return;
  }

  int32_t count = persist_exists(HB_PERSIST_SAVED_COUNT)
                      ? persist_read_int(HB_PERSIST_SAVED_COUNT)
                      : 0;
  if (count < 0) count = 0;
  if (count > HB_MAX_SAVED_ROUTES) count = HB_MAX_SAVED_ROUTES;

  uint8_t loaded = 0;
  for (int i = 0; i < count; i++) {
    HbSavedRoute item;
    memset(&item, 0, sizeof(item));
    if (persist_exists(HB_PERSIST_SAVED_BASE + i) &&
        persist_read_data(HB_PERSIST_SAVED_BASE + i, &item, sizeof(item)) == (int)sizeof(item) &&
        item.route[0] != '\0' && (item.dir_mask & HB_DIR_BOTH) != 0) {
      g_app.saved[loaded++] = item;
    }
  }
  g_app.saved_count = loaded;
}

void hb_storage_save(void) {
  persist_write_int(HB_PERSIST_VERSION, HB_SCHEMA_VER);
  persist_write_int(HB_PERSIST_ALERT_MIN, g_app.alert_lead_min);
  persist_write_int(HB_PERSIST_SAVED_COUNT, g_app.saved_count);
  for (int i = 0; i < HB_MAX_SAVED_ROUTES; i++) {
    if (i < g_app.saved_count) {
      persist_write_data(HB_PERSIST_SAVED_BASE + i, &g_app.saved[i], sizeof(HbSavedRoute));
    } else if (persist_exists(HB_PERSIST_SAVED_BASE + i)) {
      persist_delete(HB_PERSIST_SAVED_BASE + i);
    }
  }
}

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
    snprintf(g_app.saved[idx].out_dest, sizeof(g_app.saved[idx].out_dest), "Outbound");
  }
  if (in_dest && in_dest[0]) {
    snprintf(g_app.saved[idx].in_dest, sizeof(g_app.saved[idx].in_dest), "%s", in_dest);
  } else if (g_app.saved[idx].in_dest[0] == '\0') {
    snprintf(g_app.saved[idx].in_dest, sizeof(g_app.saved[idx].in_dest), "Inbound");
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
