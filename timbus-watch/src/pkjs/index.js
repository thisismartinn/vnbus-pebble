// Demo PKJS: heartbeat only. Real version will fetch GPS + TimBus via the HTTPS proxy
// and send step-like AppMessages (see ../FEASIBILITY.md section 2).
Pebble.addEventListener('ready', function () {
  Pebble.sendAppMessage({ JSReady: 1 },
    function () { console.log('JSReady sent'); },
    function (e) { console.log('JSReady failed: ' + e); });
});
Pebble.addEventListener('appmessage', function (e) {
  console.log('appmessage: ' + JSON.stringify(e.payload));
});
