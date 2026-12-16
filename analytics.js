// Cloudflare Web Analytics: page views only, no cookies, no personal data.
// Paste the site token from Cloudflare (Analytics & Logs > Web Analytics) below.
(function () {
  var TOKEN = '';
  if (!TOKEN || location.hostname !== 'summitapp.uk') return;
  var s = document.createElement('script');
  s.defer = true;
  s.src = 'https://static.cloudflareinsights.com/beacon.min.js';
  s.setAttribute('data-cf-beacon', JSON.stringify({ token: TOKEN }));
  document.head.appendChild(s);
})();
