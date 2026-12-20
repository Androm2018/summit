// Summit forecast: a daytime summary for today and tomorrow on a hill.
// Data: Met Office Global Spot via Summit's server (cached). Temperatures are adjusted
// from the forecast point's height to the summit using a standard lapse rate.
// The block stays hidden when no forecast is available.
(function () {
  var API = 'https://summit-api.andro-mathewson95.workers.dev/api/forecast';
  var LAPSE = 0.0065; // °C per metre
  var WX = {
    0: ['Clear', 0], 1: ['Sunny', 0], 2: ['Partly cloudy', 1], 3: ['Partly cloudy', 1],
    5: ['Mist', 3], 6: ['Fog', 4], 7: ['Cloudy', 2], 8: ['Overcast', 2],
    9: ['Light showers', 5], 10: ['Light showers', 5], 11: ['Drizzle', 5], 12: ['Light rain', 6],
    13: ['Heavy showers', 8], 14: ['Heavy showers', 8], 15: ['Heavy rain', 9],
    16: ['Sleet showers', 9], 17: ['Sleet showers', 9], 18: ['Sleet', 10],
    19: ['Hail showers', 10], 20: ['Hail showers', 10], 21: ['Hail', 11],
    22: ['Light snow showers', 10], 23: ['Light snow showers', 10], 24: ['Light snow', 11],
    25: ['Heavy snow showers', 12], 26: ['Heavy snow showers', 12], 27: ['Heavy snow', 13],
    28: ['Thunder showers', 13], 29: ['Thunder showers', 13], 30: ['Thunder', 14],
    '-1': ['Trace of rain', 4],
  };
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function ukParts(iso) {
    var d = new Date(iso);
    var p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(d);
    var o = {}; p.forEach(function (x) { o[x.type] = x.value; });
    return { day: o.year + '-' + o.month + '-' + o.day, hour: +o.hour, date: d };
  }
  function summarise(hours, summitH, modelH) {
    var adj = (modelH == null || summitH == null) ? 0 : -LAPSE * (summitH - modelH);
    var byDay = {};
    hours.forEach(function (h) {
      var u = ukParts(h.t);
      if (u.hour < 9 || u.hour > 17) return;
      (byDay[u.day] = byDay[u.day] || []).push(h);
    });
    var now = ukParts(new Date().toISOString());
    var days = Object.keys(byDay).sort().filter(function (d) { return d > now.day || (d === now.day && now.hour < 16); });
    return days.slice(0, 2).map(function (d, i) {
      var hs = byDay[d];
      var worst = hs.reduce(function (a, h) { var w = WX[h.code] || ['', -1]; return w[1] > a[1] ? w : a; }, ['', -1]);
      var temps = hs.map(function (h) { return h.temp + adj; }).filter(isFinite);
      var feels = hs.map(function (h) { return h.feels + adj; }).filter(isFinite);
      var wind = Math.max.apply(null, hs.map(function (h) { return (h.wind || 0) * 2.237; }));
      var gust = Math.max.apply(null, hs.map(function (h) { return (h.gust || 0) * 2.237; }));
      var pop = Math.max.apply(null, hs.map(function (h) { return h.pop || 0; }));
      var vis = Math.min.apply(null, hs.map(function (h) { return h.vis == null ? Infinity : h.vis; }));
      var gap = daysBetween(now.day, d);
      var label = gap === 0 ? 'Today' : gap === 1 ? 'Tomorrow'
        : new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'Europe/London' }).format(new Date(hs[0].t));
      return {
        label: label, wx: worst[0] || 'No summary',
        tMin: Math.round(Math.min.apply(null, temps)), tMax: Math.round(Math.max.apply(null, temps)),
        feels: Math.round(Math.min.apply(null, feels)),
        wind: Math.round(wind), gust: Math.round(gust), pop: Math.round(pop),
        vis: vis === Infinity ? null : vis,
      };
    });
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b) - Date.parse(a)) / 86400000); }
  function visText(v) {
    if (v == null) return '—';
    if (v < 1000) return 'Under 1 km';
    if (v < 4000) return (v / 1000).toFixed(1) + ' km';
    return Math.round(v / 1000) + ' km';
  }
  function card(s) {
    var freezing = s.tMin <= 0;
    return '<div class="fc-day">' +
      '<div class="fc-when">' + esc(s.label) + ', 9am to 5pm</div>' +
      '<div class="fc-wx">' + esc(s.wx) + '</div>' +
      '<dl class="fc-grid">' +
      '<div><dt>Summit temperature</dt><dd>' + s.tMin + '°C to ' + s.tMax + '°C</dd></div>' +
      '<div><dt>Feels like</dt><dd>' + s.feels + '°C</dd></div>' +
      '<div><dt>Wind (gusts)</dt><dd>' + s.wind + ' mph (' + s.gust + ')</dd></div>' +
      '<div><dt>Chance of rain</dt><dd>' + s.pop + '%</dd></div>' +
      '<div><dt>Visibility</dt><dd>' + visText(s.vis) + '</dd></div>' +
      '</dl>' +
      (freezing ? '<p class="fc-flag">Below freezing on the summit. Expect ice or snow underfoot.</p>' : '') +
      '</div>';
  }
  window.renderSummitForecast = function (el, hill) {
    if (!el || !hill || !isFinite(hill.lat) || !isFinite(hill.lng)) return;
    el.hidden = true;
    fetch(API + '?lat=' + hill.lat.toFixed(4) + '&lng=' + hill.lng.toFixed(4))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.available || !d.hours || !d.hours.length) return;
        var days = summarise(d.hours, hill.height, d.elevation);
        if (!days.length) return;
        el.innerHTML =
          '<h2>Summit forecast</h2>' +
          '<div class="fc-days">' + days.map(card).join('') + '</div>' +
          '<p class="fc-note">Met Office forecast for the area around ' + esc(hill.name) +
          ', with temperatures adjusted to the summit height of ' + Math.round(hill.height).toLocaleString('en-GB') + ' m. ' +
          'Winds on the tops are usually much stronger than this. Before you go, check the ' +
          '<a href="https://www.mwis.org.uk/" target="_blank" rel="noopener">Mountain Weather Information Service</a> and the ' +
          '<a href="https://www.metoffice.gov.uk/weather/specialist-forecasts/mountain" target="_blank" rel="noopener">Met Office mountain forecast</a>.</p>' +
          '<p class="fc-credit">Forecast data: Met Office.</p>';
        el.hidden = false;
      })
      .catch(function () {});
  };
  // Static hill pages: <section class="p-fc" data-lat data-lng data-height data-name hidden>
  function auto() {
    document.querySelectorAll('[data-summit-forecast]').forEach(function (el) {
      window.renderSummitForecast(el, { lat: +el.dataset.lat, lng: +el.dataset.lng, height: +el.dataset.height, name: el.dataset.name });
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', auto); else auto();
})();
