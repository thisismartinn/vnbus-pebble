// TimBus VN — PebbleKit JS stub (zero separate phone companion app).
// Runs inside the official Pebble mobile app (iOS & Android).
//
// Target Pebble App 2.0+ architecture (see ../docs/ARCHITECTURE.md):
//   - Single standalone .pbw (no separate native iOS/Android companion app)
//   - plugin.js + PKJS: navigator.geolocation, 5,580-stop localStorage cache,
//     adaptive fetch() to the ~30-line HTTPS proxy -> timbus.vn, Local Timeline
//     Pins (Pebble.insertTimelinePin), Watchface Complications source, and
//     built-in weather/location sunrise/sunset for Auto Dark Mode.
//   - Bundled config.html ("configPage" in package.json) with live
//     Pebble.sendMessage() Vietnamese stop search (replaces legacy Clay).
//   - AppGlance is updated in C on the watch via app_glance_reload() because
//     Pebble.appGlanceReload() in PKJS is unsupported in Pebble App 2.0+.
Pebble.addEventListener('ready', function () {
  Pebble.sendAppMessage(
    { JSReady: 1 },
    function () { console.log('JSReady sent'); },
    function (e) { console.log('JSReady failed: ' + JSON.stringify(e)); }
  );
});

Pebble.addEventListener('appmessage', function (e) {
  console.log('appmessage: ' + JSON.stringify(e.payload));
});
