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
  } else if (status == HB_STATUS_NO_BUS) {
    s_waiting_checking = false;
    g_app.stops_loading = false;
    hb_checking_window_close();
    hb_error_window_push(HB_ERR_NO_BUS, false);
  }
}

static void inbox_received_cb(DictionaryIterator *iter, void *ctx) {
  (void)ctx;

  Tuple *t_ready = dict_find(iter, MESSAGE_KEY_JSReady);
  if (t_ready) {
    g_app.js_ready = true;
    g_app.offline_failed = false;
    if (s_pending_cmd != 0) {
      uint8_t cmd = s_pending_cmd;
      s_pending_cmd = 0;
      send_dict(cmd, s_pending_stop_id, s_pending_route, s_pending_dir_mask, NULL, NULL, 0);
    }
  }

  Tuple *t_alert = dict_find(iter, MESSAGE_KEY_ConfigAlertMin);
  if (t_alert && t_alert->value->int32 >= 1 && t_alert->value->int32 <= 10) {
    g_app.alert_lead_min = (uint8_t)t_alert->value->int32;
    hb_storage_save();
  }

  Tuple *t_city = dict_find(iter, MESSAGE_KEY_ConfigCity);
  if (t_city) {
    hb_storage_set_city((uint8_t)t_city->value->int32);
  }

  Tuple *t_acc = dict_find(iter, MESSAGE_KEY_GpsAcc);
  if (t_acc) g_app.gps_acc_m = (int16_t)t_acc->value->int32;

  Tuple *t_loc = dict_find(iter, MESSAGE_KEY_GpsLoc);
  if (t_loc) {
    const char *loc = t_loc->value->cstring;
    if (loc[0]) hb_strcopy(g_app.gps_loc, sizeof(g_app.gps_loc), loc);
  }
  if (t_acc || t_loc) {
    hb_find_window_redraw();
  }

  Tuple *t_status = dict_find(iter, MESSAGE_KEY_Status);
  if (t_status && t_status->value->int32 != HB_STATUS_OK &&
      t_status->value->int32 != HB_STATUS_CHECKING) {
    handle_status((int)t_status->value->int32);
    return;
  }

  // Incoming nearby stop list item OR in-place live preview patch (omits StopCount)
  Tuple *t_stop_idx = dict_find(iter, MESSAGE_KEY_StopIdx);
  if (t_stop_idx) {
    int idx = (int)t_stop_idx->value->int32;
    Tuple *t_cnt = dict_find(iter, MESSAGE_KEY_StopCount);
    Tuple *t_id = dict_find(iter, MESSAGE_KEY_StopId);
    Tuple *t_dir = dict_find(iter, MESSAGE_KEY_StopDir);
    Tuple *t_nr = dict_find(iter, MESSAGE_KEY_StopNextRoute);
    Tuple *t_nm = dict_find(iter, MESSAGE_KEY_StopNextMin);

    if (!t_cnt) {
      // In-place live preview patch for an existing stop row
      if (idx >= 0 && idx < g_app.stop_count && t_id && g_app.stops[idx].id == t_id->value->int32) {
        HbStop *s = &g_app.stops[idx];
        if (t_dir) s->dir = (uint8_t)t_dir->value->int32;
        if (t_nr) hb_strcopy(s->next_route, sizeof(s->next_route), t_nr->value->cstring);
        if (t_nm) s->next_min = (int16_t)t_nm->value->int32;
        hb_find_window_refresh_stops();
      }
      return;
    }

    int c = (int)t_cnt->value->int32;
    if (c > HB_MAX_STOPS) c = HB_MAX_STOPS;
    if (idx == 0) g_app.stop_count = (uint8_t)c;
    if (idx >= 0 && idx < HB_MAX_STOPS) {
      HbStop *s = &g_app.stops[idx];
      memset(s, 0, sizeof(*s));
      Tuple *t_name = dict_find(iter, MESSAGE_KEY_StopName);
      Tuple *t_dist = dict_find(iter, MESSAGE_KEY_StopDist);

      if (t_id) s->id = t_id->value->int32;
      if (t_name) hb_strcopy(s->name, sizeof(s->name), t_name->value->cstring);
      if (t_dist) s->dist_m = (int16_t)t_dist->value->int32;
      if (t_dir) s->dir = (uint8_t)t_dir->value->int32;
      if (t_nr) hb_strcopy(s->next_route, sizeof(s->next_route), t_nr->value->cstring);
      s->next_min = t_nm ? (int16_t)t_nm->value->int32 : -1;

      if (idx + 1 >= g_app.stop_count) {
        g_app.stops_loading = false;
        hb_find_window_on_stops_ready();
      }
    }
    return;
  }

  // Incoming live ETA item for active stop (or resolved GPS-dynamic saved route)
  Tuple *t_eta_idx = dict_find(iter, MESSAGE_KEY_EtaIdx);
  Tuple *t_eta_cnt = dict_find(iter, MESSAGE_KEY_EtaCount);
  if (t_eta_cnt || t_eta_idx) {
    Tuple *t_sid = dict_find(iter, MESSAGE_KEY_EtaStopId);
    Tuple *t_sname = dict_find(iter, MESSAGE_KEY_EtaStopName);
    Tuple *t_sdir = dict_find(iter, MESSAGE_KEY_EtaStopDir);
    Tuple *t_poll = dict_find(iter, MESSAGE_KEY_PollSec);
    Tuple *t_sroutes = dict_find(iter, MESSAGE_KEY_StopRoutes);

    if (t_sid) g_app.active_stop_id = t_sid->value->int32;
    if (t_sname) {
      const char *sn = t_sname->value->cstring;
      if (sn[0]) hb_strcopy(g_app.active_stop_name, sizeof(g_app.active_stop_name), sn);
    }
    if (t_sdir) g_app.active_stop_dir = (uint8_t)t_sdir->value->int32;
    if (t_poll && t_poll->value->int32 >= 10) g_app.poll_sec = (int16_t)t_poll->value->int32;
    if (t_sroutes) {
      hb_strcopy(g_app.active_stop_routes, sizeof(g_app.active_stop_routes), t_sroutes->value->cstring);
    }

    int cnt = t_eta_cnt ? (int)t_eta_cnt->value->int32 : g_app.eta_count;
    if (cnt > HB_MAX_ETAS) cnt = HB_MAX_ETAS;
    if (cnt == 0) {
      Tuple *t_reason = dict_find(iter, MESSAGE_KEY_EtaDir);
      g_app.active_stop_empty_reason = t_reason ? (uint8_t)t_reason->value->int32 : HB_EMPTY_CLOSED;
      g_app.eta_count = 0;
      g_app.tracker_loading = false;
      g_app.last_eta_sync = time(NULL);
      g_app.offline_failed = false;
      if (s_waiting_checking) {
        s_waiting_checking = false;
        hb_tracker_open_from_checking(g_app.active_stop_id, g_app.active_stop_name, g_app.active_stop_dir);
      } else {
        hb_tracker_on_eta_update();
      }
      return;
    }

    int idx = t_eta_idx ? (int)t_eta_idx->value->int32 : 0;
    if (idx == 0) g_app.eta_count = (uint8_t)cnt;

    if (idx >= 0 && idx < HB_MAX_ETAS) {
      HbBusEta *b = &g_app.etas[idx];
      memset(b, 0, sizeof(*b));
      Tuple *t_rt = dict_find(iter, MESSAGE_KEY_EtaRoute);
      Tuple *t_dst = dict_find(iter, MESSAGE_KEY_EtaDest);
      Tuple *t_sec = dict_find(iter, MESSAGE_KEY_EtaSec);
      Tuple *t_dir = dict_find(iter, MESSAGE_KEY_EtaDir);
      Tuple *t_od = dict_find(iter, MESSAGE_KEY_EtaOutDest);
      Tuple *t_id2 = dict_find(iter, MESSAGE_KEY_EtaInDest);

      if (t_rt) hb_strcopy(b->route, sizeof(b->route), t_rt->value->cstring);
      if (t_dst) hb_strcopy(b->dest, sizeof(b->dest), t_dst->value->cstring);
      if (t_sec) b->sec_left = (int16_t)t_sec->value->int32;
      if (t_dir) b->dir = (uint8_t)t_dir->value->int32;
      if (t_od) hb_strcopy(b->out_dest, sizeof(b->out_dest), t_od->value->cstring);
      if (t_id2) hb_strcopy(b->in_dest, sizeof(b->in_dest), t_id2->value->cstring);

      // Update cached terminus & last stop for saved routes if matched
      int sidx = hb_saved_find(b->route);
      if (sidx >= 0) {
        if (b->out_dest[0]) hb_strcopy(g_app.saved[sidx].out_dest, sizeof(g_app.saved[sidx].out_dest), b->out_dest);
        if (b->in_dest[0]) hb_strcopy(g_app.saved[sidx].in_dest, sizeof(g_app.saved[sidx].in_dest), b->in_dest);
        if (g_app.active_stop_name[0]) {
          hb_strcopy(g_app.saved[sidx].last_stop, sizeof(g_app.saved[sidx].last_stop), g_app.active_stop_name);
        }
      }

      if (idx + 1 >= g_app.eta_count) {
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
    }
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
  app_message_register_outbox_failed(outbox_failed_cb);
  app_message_open(512, 256);
}

void hb_comm_deinit(void) {
  connection_service_unsubscribe();
  app_message_deregister_callbacks();
}
