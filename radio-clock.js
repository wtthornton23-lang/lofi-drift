/* Shared live playhead. Same Unix second + crate durations => same (station, index, offset).
   Epoch is Unix 0. Talk beds are NOT part of this clock (stale hour keys must not shift music). */
(function (root) {
  var CLOCK_EPOCH = 0;

  function trackDur(t) {
    if (!t) return 0;
    var d = t.duration_s != null ? t.duration_s : t.duration;
    d = Number(d);
    return isFinite(d) && d > 0 ? d : 0;
  }

  function clockTracks(tracks) {
    var out = [];
    var skipped = [];
    var i;
    var list = tracks || [];
    for (i = 0; i < list.length; i++) {
      var t = list[i];
      if (!t || !t.file_url) continue;
      if (trackDur(t) <= 0) {
        skipped.push(t.title || ('track-' + i));
        continue;
      }
      out.push(t);
    }
    return { tracks: out, skipped: skipped };
  }

  function playheadAt(stationId, tracks, unixSeconds) {
    var packed = clockTracks(tracks);
    var items = packed.tracks;
    var total = 0;
    var i;
    for (i = 0; i < items.length; i++) total += trackDur(items[i]);
    if (!total) {
      return {
        station: stationId,
        index: 0,
        offset: 0,
        duration: 0,
        loop_s: 0,
        skipped: packed.skipped
      };
    }
    var t = (Number(unixSeconds) - CLOCK_EPOCH) % total;
    if (t < 0) t += total;
    var acc = 0;
    for (i = 0; i < items.length; i++) {
      var d = trackDur(items[i]);
      if (t < acc + d) {
        return {
          station: stationId,
          index: i,
          offset: t - acc,
          duration: d,
          loop_s: total,
          skipped: packed.skipped
        };
      }
      acc += d;
    }
    return {
      station: stationId,
      index: 0,
      offset: 0,
      duration: trackDur(items[0]),
      loop_s: total,
      skipped: packed.skipped
    };
  }

  var api = {
    CLOCK_EPOCH: CLOCK_EPOCH,
    trackDur: trackDur,
    clockTracks: clockTracks,
    playheadAt: playheadAt
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.FREQ_RADIO_CLOCK = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
