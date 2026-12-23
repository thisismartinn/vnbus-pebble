#include "hanoibus.h"
#include <string.h>

static uint8_t s_pending_cmd = 0;
static int32_t s_pending_stop_id = 0;
static char s_pending_route[10];
static uint8_t s_pending_dir_mask = HB_DIR_BOTH;
static bool s_waiting_checking = false;

static void send_dict(uint8_t cmd, int32_t stop_id, const char *route, uint8_t dir_mask,
                      const char *stop_name, const char *dest, int16_t eta_sec) {
  if (!g_app.bt_connected) {
    g_app.offline_failed = true;
    return;
  }
  if (!g_app.js_ready) {
    s_pending_cmd = cmd;
    s_pending_stop_id = stop_id;
    s_pending_dir_mask = dir_mask;
    if (route) snprintf(s_pending_route, sizeof(s_pending_route), "%s", route);
    return;
  }

  DictionaryIterator *iter = NULL;
  if (app_message_outbox_begin(&iter) != APP_MSG_OK || !iter) {
    s_pending_cmd = cmd;
    s_pending_stop_id = stop_id;
    s_pending_dir_mask = dir_mask;
    if (route) snprintf(s_pending_route, sizeof(s_pending_route), "%s", route);
    return;
  }
  dict_write_uint8(iter, MESSAGE_KEY_Cmd, cmd);
  if (stop_id > 0) {
    dict_write_int32(iter, MESSAGE_KEY_StopId, stop_id);
  }
  if (route && route[0]) {
    dict_write_cstring(iter, MESSAGE_KEY_QueryRoute, route);
    dict_write_uint8(iter, MESSAGE_KEY_QueryDirMask, dir_mask);
  }
  if (cmd == HB_CMD_TIMELINE_PIN && route && stop_name) {
    dict_write_cstring(iter, MESSAGE_KEY_PinRoute, route);
    dict_write_cstring(iter, MESSAGE_KEY_PinStopName, stop_name);
    if (dest && dest[0]) {
      dict_write_cstring(iter, MESSAGE_KEY_PinDest, dest);
    }
    dict_write_int16(iter, MESSAGE_KEY_PinEtaSec, eta_sec);
  } else if (cmd == HB_CMD_UNPIN_TIMELINE && route) {
    dict_write_cstring(iter, MESSAGE_KEY_PinRoute, route);
  }
  app_message_outbox_send();
}

void hb_comm_request_find_stops(void) {
  s_waiting_checking = false;
  g_app.stops_loading = true;
  if (!g_app.bt_connected) {
    hb_error_window_push(HB_ERR_OFFLINE, false);
    return;
  }
  send_dict(HB_CMD_FIND_STOPS, 0, NULL, 0, NULL, NULL, 0);
}

void hb_comm_request_stop_eta(int32_t stop_id, bool force) {
  s_waiting_checking = false;
  if (!g_app.bt_connected) {
    g_app.offline_failed = true;
    return;
  }
  send_dict(force ? HB_CMD_FORCE_REFRESH : HB_CMD_FETCH_STOP_ETA, stop_id, NULL, 0, NULL, NULL, 0);
}

void hb_comm_request_opposite_stop(int32_t stop_id) {
  if (!g_app.bt_connected) {
    g_app.offline_failed = true;
    return;
  }
  send_dict(HB_CMD_OPPOSITE_STOP, stop_id, NULL, 0, NULL, NULL, 0);
}

void hb_comm_request_find_route(const char *route, uint8_t dir_mask) {
  s_waiting_checking = true;
  if (!g_app.bt_connected) {
    hb_checking_window_close();
    hb_error_window_push(HB_ERR_OFFLINE, false);
    return;
  }
  send_dict(HB_CMD_FIND_ROUTE, 0, route, dir_mask, NULL, NULL, 0);
}

void hb_comm_request_timeline_pin(const char *route, const char *stop_name, const char *dest, int16_t eta_sec) {
  if (!g_app.bt_connected || !g_app.js_ready) return;
  send_dict(HB_CMD_TIMELINE_PIN, 0, route, 0, stop_name, dest, eta_sec);
}

void hb_comm_request_timeline_unpin(const char *route) {
  if (!g_app.bt_connected || !g_app.js_ready || !route || !route[0]) return;
  send_dict(HB_CMD_UNPIN_TIMELINE, 0, route, 0, NULL, NULL, 0);
}

static void handle_status(int status) {
  if (status == HB_STATUS_OFFLINE) {
    g_app.offline_failed = true;
    if (s_waiting_checking || g_app.stops_loading || g_app.tracker_loading) {
      s_waiting_checking = false;
      g_app.stops_loading = false;
      g_app.tracker_loading = false;
      hb_checking_window_close();
      hb_error_window_push(HB_ERR_OFFLINE, false);
    }
  } else if (status == HB_STATUS_NO_GPS) {
    s_waiting_checking = false;
    g_app.stops_loading = false;
    hb_checking_window_close();
    hb_error_window_push(HB_ERR_LOCATION_OFF, false);
  } else if (status == HB_STATUS_NOT_HANOI) {
    s_waiting_checking = false;
    g_app.stops_loading = false;
    hb_checking_window_close();
    hb_error_window_push(HB_ERR_NOT_AVAILABLE, false);
  } else if (status == HB_STATUS_NO_OPPOSITE) {
    hb_tracker_notify_no_opposite();
  } else if (status == HB_STATUS_NO_BUS) {
    s_waiting_checking = false;
    g_app.stops_loading = false;
    hb_checking_window_close();
    hb_error_window_push(HB_ERR_NO_BUS, false);
  }
}

static bool read_i32(DictionaryIterator *iter, uint32_t key, int32_t *out) {
  Tuple *t = dict_find(iter, key);
  if (!t) return false;
  *out = t->value->int32;
  return true;
}

static bool read_str(DictionaryIterator *iter, uint32_t key, char *dst, size_t sz, bool non_empty) {
  Tuple *t = dict_find(iter, key);
  if (!t) return false;
  const char *cs = t->value->cstring;
  if (non_empty && !cs[0]) return false;
  hb_strcopy(dst, sz, cs);
  return true;
}

#ifndef PBL_PLATFORM_APLITE
static const char *pack_next_field(const char *p, const char *rec_end, char *dst, size_t dst_sz) {
  const char *sep = p;
  while (sep < rec_end && *sep != '\x1f') sep++;
  if (dst && dst_sz > 0) {
    size_t len = (size_t)(sep - p);
    if (len >= dst_sz) len = dst_sz - 1;
    memcpy(dst, p, len);
    dst[len] = '\0';
    // Trim any truncated UTF-8 continuation bytes
    size_t i = len;
    if (len < (size_t)(sep - p) && i > 0) {
      while (i > 0 && ((uint8_t)dst[i - 1] & 0xC0) == 0x80) i--;
      if (i > 0 && ((uint8_t)dst[i - 1] & 0x80) != 0) i--;
      dst[i] = '\0';
    }
  }
  return (sep < rec_end) ? (sep + 1) : rec_end;
}

static int32_t pack_parse_i32(const char *s) {
  if (!s || !s[0]) return 0;
  bool neg = false;
  if (*s == '-') { neg = true; s++; }
  int32_t v = 0;
  while (*s >= '0' && *s <= '9') {
    v = v * 10 + (*s - '0');
    s++;
  }
  return neg ? -v : v;
}
#endif

static void eta_batch_complete(void) {
  g_app.tracker_loading = false;
  g_app.last_eta_sync = time(NULL);
  g_app.offline_failed = false;
  if (s_waiting_checking) {
    s_waiting_checking = false;
    hb_tracker_open_from_checking(g_app.active_stop_id, g_app.active_stop_name, g_app.active_stop_dir);
  } else {
    hb_tracker_on_eta_update();
  }
}

static void update_saved_from_eta(const HbBusEta *b) {
  int sidx = hb_saved_find(b->route);
  if (sidx >= 0) {
    if (b->out_dest[0]) hb_strcopy(g_app.saved[sidx].out_dest, sizeof(g_app.saved[sidx].out_dest), b->out_dest);
    if (b->in_dest[0]) hb_strcopy(g_app.saved[sidx].in_dest, sizeof(g_app.saved[sidx].in_dest), b->in_dest);
    if (g_app.active_stop_name[0]) {
      hb_strcopy(g_app.saved[sidx].last_stop, sizeof(g_app.saved[sidx].last_stop), g_app.active_stop_name);
    }
  }
}

static void inbox_received_cb(DictionaryIterator *iter, void *ctx) {
  (void)ctx;
  int32_t v;

  if (dict_find(iter, MESSAGE_KEY_JSReady)) {
    g_app.js_ready = true;
    g_app.offline_failed = false;
    if (s_pending_cmd != 0) {
      uint8_t cmd = s_pending_cmd;
      s_pending_cmd = 0;
      send_dict(cmd, s_pending_stop_id, s_pending_route, s_pending_dir_mask, NULL, NULL, 0);
    }
  }

  if (read_i32(iter, MESSAGE_KEY_ConfigAlertMin, &v) && v >= 1 && v <= 10) {
    g_app.alert_lead_min = (uint8_t)v;
    hb_storage_save();
  }

#ifndef PBL_PLATFORM_APLITE
  if (read_i32(iter, MESSAGE_KEY_ConfigResumeLast, &v)) {
    g_app.resume_last_stop = (v != 0);
    if (!g_app.resume_last_stop) hb_storage_clear_last_stop();
    hb_storage_save();
  }
#endif

  if (read_i32(iter, MESSAGE_KEY_ConfigCity, &v)) {
    hb_storage_set_city((uint8_t)v);
  }

  bool got_acc = read_i32(iter, MESSAGE_KEY_GpsAcc, &v);
  if (got_acc) g_app.gps_acc_m = (int16_t)v;
  bool got_loc = read_str(iter, MESSAGE_KEY_GpsLoc, g_app.gps_loc, sizeof(g_app.gps_loc), true);
  if (got_acc || got_loc) {
    hb_find_window_redraw();
  }

  if (read_i32(iter, MESSAGE_KEY_Status, &v) && v != HB_STATUS_OK && v != HB_STATUS_CHECKING) {
    handle_status((int)v);
    return;
  }

#ifndef PBL_PLATFORM_APLITE
  // Packed nearby stops batch (non-aplite): id\x1fname\x1fdist\x1fdir\x1fnextRoute\x1fnextMin separated by \x1e
  Tuple *stop_pack_t = dict_find(iter, MESSAGE_KEY_StopPack);
  if (stop_pack_t) {
    int32_t cnt = 0, start_idx = 0;
    read_i32(iter, MESSAGE_KEY_StopCount, &cnt);
    read_i32(iter, MESSAGE_KEY_StopIdx, &start_idx);
    if (cnt > HB_MAX_STOPS) cnt = HB_MAX_STOPS;
    if (start_idx == 0) g_app.stop_count = (uint8_t)cnt;
    int idx = (int)start_idx;
    const char *p = stop_pack_t->value->cstring;
    char num_buf[16];
    while (p && *p && idx >= 0 && idx < HB_MAX_STOPS) {
      const char *rec_end = p;
      while (*rec_end && *rec_end != '\x1e') rec_end++;
      HbStop *s = &g_app.stops[idx];
      memset(s, 0, sizeof(*s));
      p = pack_next_field(p, rec_end, num_buf, sizeof(num_buf));
      s->id = pack_parse_i32(num_buf);
      p = pack_next_field(p, rec_end, s->name, sizeof(s->name));
      p = pack_next_field(p, rec_end, num_buf, sizeof(num_buf));
      s->dist_m = (int16_t)pack_parse_i32(num_buf);
      p = pack_next_field(p, rec_end, num_buf, sizeof(num_buf));
      s->dir = (uint8_t)pack_parse_i32(num_buf);
      p = pack_next_field(p, rec_end, s->next_route, sizeof(s->next_route));
      p = pack_next_field(p, rec_end, num_buf, sizeof(num_buf));
      s->next_min = num_buf[0] ? (int16_t)pack_parse_i32(num_buf) : -1;
      idx++;
      p = (*rec_end == '\x1e') ? (rec_end + 1) : rec_end;
    }
    if (idx >= g_app.stop_count) {
      g_app.stops_loading = false;
      hb_find_window_on_stops_ready();
    }
    return;
  }

  // Packed ETA batch (non-aplite): route\x1fdest\x1fsec\x1fdir\x1foutDest\x1finDest separated by \x1e
  Tuple *eta_pack_t = dict_find(iter, MESSAGE_KEY_EtaPack);
  if (eta_pack_t) {
    if (read_i32(iter, MESSAGE_KEY_EtaStopId, &v)) g_app.active_stop_id = v;
    read_str(iter, MESSAGE_KEY_EtaStopName, g_app.active_stop_name, sizeof(g_app.active_stop_name), true);
    if (read_i32(iter, MESSAGE_KEY_EtaStopDir, &v)) g_app.active_stop_dir = (uint8_t)v;
    if (read_i32(iter, MESSAGE_KEY_PollSec, &v) && v >= 10) g_app.poll_sec = (int16_t)v;
    read_str(iter, MESSAGE_KEY_StopRoutes, g_app.active_stop_routes, sizeof(g_app.active_stop_routes), false);
    int32_t cnt = 0, start_idx = 0;
    read_i32(iter, MESSAGE_KEY_EtaCount, &cnt);
    read_i32(iter, MESSAGE_KEY_EtaIdx, &start_idx);
    if (cnt > HB_MAX_ETAS) cnt = HB_MAX_ETAS;
    if (start_idx == 0) {
      g_app.eta_count = (uint8_t)cnt;
      g_app.hero_next_sec = read_i32(iter, MESSAGE_KEY_EtaNextSec, &v) ? (int16_t)v : 0;
    }
    int idx = (int)start_idx;
    const char *p = eta_pack_t->value->cstring;
    char num_buf[16];
    while (p && *p && idx >= 0 && idx < HB_MAX_ETAS) {
      const char *rec_end = p;
      while (*rec_end && *rec_end != '\x1e') rec_end++;
      HbBusEta *b = &g_app.etas[idx];
      memset(b, 0, sizeof(*b));
      p = pack_next_field(p, rec_end, b->route, sizeof(b->route));
      p = pack_next_field(p, rec_end, b->dest, sizeof(b->dest));
      p = pack_next_field(p, rec_end, num_buf, sizeof(num_buf));
      b->sec_left = (int16_t)pack_parse_i32(num_buf);
      p = pack_next_field(p, rec_end, num_buf, sizeof(num_buf));
      b->dir = (uint8_t)pack_parse_i32(num_buf);
      p = pack_next_field(p, rec_end, b->out_dest, sizeof(b->out_dest));
      p = pack_next_field(p, rec_end, b->in_dest, sizeof(b->in_dest));
      update_saved_from_eta(b);
      idx++;
      p = (*rec_end == '\x1e') ? (rec_end + 1) : rec_end;
    }
    if (idx >= g_app.eta_count) {
      eta_batch_complete();
    }
    return;
  }
#endif

  // Incoming nearby stop list item OR in-place live preview patch (omits StopCount)
  int32_t stop_idx;
  if (read_i32(iter, MESSAGE_KEY_StopIdx, &stop_idx)) {
    int32_t cnt, sid;
    bool has_cnt = read_i32(iter, MESSAGE_KEY_StopCount, &cnt);
    bool has_id  = read_i32(iter, MESSAGE_KEY_StopId, &sid);

    if (!has_cnt) {
      // In-place live preview patch for an existing stop row
      if (stop_idx >= 0 && stop_idx < g_app.stop_count && has_id && g_app.stops[stop_idx].id == sid) {
        HbStop *s = &g_app.stops[stop_idx];
        if (read_i32(iter, MESSAGE_KEY_StopDir, &v)) s->dir = (uint8_t)v;
        read_str(iter, MESSAGE_KEY_StopNextRoute, s->next_route, sizeof(s->next_route), false);
        if (read_i32(iter, MESSAGE_KEY_StopNextMin, &v)) s->next_min = (int16_t)v;
        hb_find_window_refresh_stops();
      }
      return;
    }

    if (cnt > HB_MAX_STOPS) cnt = HB_MAX_STOPS;
    if (stop_idx == 0) g_app.stop_count = (uint8_t)cnt;
    if (stop_idx >= 0 && stop_idx < HB_MAX_STOPS) {
      HbStop *s = &g_app.stops[stop_idx];
      memset(s, 0, sizeof(*s));
      if (has_id) s->id = sid;
      read_str(iter, MESSAGE_KEY_StopName, s->name, sizeof(s->name), false);
      if (read_i32(iter, MESSAGE_KEY_StopDist, &v)) s->dist_m = (int16_t)v;
      if (read_i32(iter, MESSAGE_KEY_StopDir, &v)) s->dir = (uint8_t)v;
      read_str(iter, MESSAGE_KEY_StopNextRoute, s->next_route, sizeof(s->next_route), false);
      s->next_min = read_i32(iter, MESSAGE_KEY_StopNextMin, &v) ? (int16_t)v : -1;

      if (stop_idx + 1 >= g_app.stop_count) {
        g_app.stops_loading = false;
        hb_find_window_on_stops_ready();
      }
    }
    return;
  }

  // Incoming live ETA item for active stop (or resolved GPS-dynamic saved route)
  int32_t eta_idx = 0, eta_cnt = 0;
  bool has_eta_idx = read_i32(iter, MESSAGE_KEY_EtaIdx, &eta_idx);
  bool has_eta_cnt = read_i32(iter, MESSAGE_KEY_EtaCount, &eta_cnt);
  if (has_eta_cnt || has_eta_idx) {
    if (read_i32(iter, MESSAGE_KEY_EtaStopId, &v)) g_app.active_stop_id = v;
    read_str(iter, MESSAGE_KEY_EtaStopName, g_app.active_stop_name, sizeof(g_app.active_stop_name), true);
    if (read_i32(iter, MESSAGE_KEY_EtaStopDir, &v)) g_app.active_stop_dir = (uint8_t)v;
    if (read_i32(iter, MESSAGE_KEY_PollSec, &v) && v >= 10) g_app.poll_sec = (int16_t)v;
    read_str(iter, MESSAGE_KEY_StopRoutes, g_app.active_stop_routes, sizeof(g_app.active_stop_routes), false);

    int cnt = has_eta_cnt ? (int)eta_cnt : g_app.eta_count;
    if (cnt > HB_MAX_ETAS) cnt = HB_MAX_ETAS;
    if (cnt == 0) {
      g_app.active_stop_empty_reason = read_i32(iter, MESSAGE_KEY_EtaDir, &v) ? (uint8_t)v : HB_EMPTY_CLOSED;
      g_app.eta_count = 0;
#ifndef PBL_PLATFORM_APLITE
      g_app.hero_next_sec = 0;
#endif
      eta_batch_complete();
      return;
    }

    int idx = has_eta_idx ? (int)eta_idx : 0;
    if (idx == 0) {
      g_app.eta_count = (uint8_t)cnt;
#ifndef PBL_PLATFORM_APLITE
      g_app.hero_next_sec = read_i32(iter, MESSAGE_KEY_EtaNextSec, &v) ? (int16_t)v : 0;
#endif
    }

    if (idx >= 0 && idx < HB_MAX_ETAS) {
      HbBusEta *b = &g_app.etas[idx];
      memset(b, 0, sizeof(*b));
      read_str(iter, MESSAGE_KEY_EtaRoute, b->route, sizeof(b->route), false);
      read_str(iter, MESSAGE_KEY_EtaDest, b->dest, sizeof(b->dest), false);
      if (read_i32(iter, MESSAGE_KEY_EtaSec, &v)) b->sec_left = (int16_t)v;
      if (read_i32(iter, MESSAGE_KEY_EtaDir, &v)) b->dir = (uint8_t)v;
      read_str(iter, MESSAGE_KEY_EtaOutDest, b->out_dest, sizeof(b->out_dest), false);
      read_str(iter, MESSAGE_KEY_EtaInDest, b->in_dest, sizeof(b->in_dest), false);
      update_saved_from_eta(b);

      if (idx + 1 >= g_app.eta_count) {
        eta_batch_complete();
      }
    }
  }
}

static void outbox_sent_cb(DictionaryIterator *iter, void *ctx) {
  (void)iter;
  (void)ctx;
  if (g_app.js_ready && s_pending_cmd != 0) {
    uint8_t cmd = s_pending_cmd;
    s_pending_cmd = 0;
    send_dict(cmd, s_pending_stop_id, s_pending_route, s_pending_dir_mask, NULL, NULL, 0);
  }
}

static void outbox_failed_cb(DictionaryIterator *iter, AppMessageResult reason, void *ctx) {
  (void)iter;
  (void)reason;
  (void)ctx;
  g_app.offline_failed = true;
}

static void bt_connection_cb(bool connected) {
  g_app.bt_connected = connected;
  if (!connected) {
    g_app.offline_failed = true;
  }
}

void hb_comm_init(void) {
  g_app.bt_connected = connection_service_peek_pebble_app_connection();
  connection_service_subscribe((ConnectionHandlers) {
    .pebble_app_connection_handler = bt_connection_cb
  });
  app_message_register_inbox_received(inbox_received_cb);
  app_message_register_outbox_sent(outbox_sent_cb);
  app_message_register_outbox_failed(outbox_failed_cb);
#ifdef PBL_PLATFORM_APLITE
  app_message_open(352, 160);
#else
  app_message_open(640, 256);
#endif
}

void hb_comm_deinit(void) {
  connection_service_unsubscribe();
  app_message_deregister_callbacks();
}
