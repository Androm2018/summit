const APP_URL    = 'https://summitapp.uk';
// Premium is sold only to customers in the UK (incl. Crown Dependencies) and the US,
// so no EU or other foreign VAT registration is needed.
const SALES_COUNTRIES = new Set(['GB', 'US', 'IM', 'JE', 'GG']);
const NOT_SOLD_MSG = 'Summit Premium is only sold in the UK and the US for now. Munros stay free wherever you are.';
const WORKER_URL = 'https://summit-api.andro-mathewson95.workers.dev';
const STRAVA_AUTH_URL  = 'https://www.strava.com/oauth/authorize';
const STRAVA_TOKEN_URL = 'https://www.strava.com/oauth/token';
const SUPABASE_URL = 'https://trifbexfthiqlfpvxggr.supabase.co';
const STRIPE_API   = 'https://api.stripe.com/v1';
const RESEND_API   = 'https://api.resend.com';

// Stripe Price IDs
const PRICES = {
  monthly:  'price_1TL8E3AJ15Y5qT8gFgwGC3Cz',
  annual:   'price_1TL8E2AJ15Y5qT8gE7dEEMaL',
  lifetime: 'price_1TL8E2AJ15Y5qT8gVNlIcyGa',
};

// Current subscription prices, in pence. Checkout charges these directly,
// attached to the same Stripe product as the old price, so no new Stripe price is needed.
const PLAN_PRICES = {
  monthly: { amount: 299, interval: 'month', name: 'Summit Premium (monthly)' },
  annual:  { amount: 999, interval: 'year',  name: 'Summit Premium (annual)' },
  lifetime:{ amount: 9500, interval: null,   name: 'Summit Premium (lifetime)' },
};

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    const cors = {
      'Access-Control-Allow-Origin': APP_URL,
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS, DELETE, PATCH',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, Stripe-Signature',
    };

    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: cors });
    }

    // ── HELPERS ──

    function json(data, status = 200) {
      return new Response(JSON.stringify(data), {
        status,
        headers: { ...cors, 'Content-Type': 'application/json' },
      });
    }

    // Send welcome email via Resend
    // ── Email helpers (Resend) ──
    function escHtml(t) { return String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
    function fmtGBP(pence) { return '£' + (pence / 100).toFixed(2).replace(/\.00$/, ''); }
    function fmtLongDate(ts) { return new Date(ts * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/London' }); }
    async function sendEmail(to, subject, html, text) {
      if (!env.RESEND_API_KEY || !to) return { ok: false, skipped: true };
      const res = await fetch(`${RESEND_API}/emails`, {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: 'Summit <hello@summitapp.uk>', reply_to: 'billing@summitapp.uk', to: [to], subject, html, text }),
      });
      if (!res.ok) console.error('Email failed', res.status, await res.text().catch(() => ''));
      return { ok: res.ok };
    }

    // Renewal reminder: sent when Stripe announces an upcoming renewal (invoice.upcoming).
    // Says when, how much, and exactly how to cancel. Annual plans only; monthly reminders are on the to-do list.
    async function sendRenewalReminder(inv) {
      const line = inv.lines?.data?.[0];
      const interval = line?.price?.recurring?.interval || line?.plan?.interval;
      if (interval !== 'year' && interval !== 'month') return { ok: false, skipped: 'not a subscription' };
      const when = inv.next_payment_attempt || inv.period_end || line?.period?.start;
      // Monthly plans: a reminder every 6 months (before the 6th, 12th, 18th... payment), not every month
      let monthsIn = null;
      if (interval === 'month') {
        const subId = inv.subscription || inv.parent?.subscription_details?.subscription || line?.subscription;
        if (!subId || !when) return { ok: false, skipped: 'no subscription' };
        const sub = await stripe('GET', `/subscriptions/${subId}`);
        if (!sub.ok) return { ok: false, skipped: 'subscription not found' };
        monthsIn = Math.round((when - sub.data.start_date) / (30.44 * 86400));
        if (monthsIn <= 0 || monthsIn % 6 !== 0) return { ok: false, skipped: 'not a 6-month point' };
      }
      let email = inv.customer_email;
      let name = inv.customer_name;
      if (!email && inv.customer) {
        const c = await stripe('GET', `/customers/${inv.customer}`);
        if (c.ok) { email = c.data.email; name = name || c.data.name; }
      }
      if (!email) { console.warn('Renewal reminder: no email for', inv.customer); return { ok: false, skipped: 'no email' }; }
      const date = when ? fmtLongDate(when) : 'your renewal date';
      const amount = fmtGBP(inv.amount_due ?? inv.total ?? 0);
      const first = escHtml((name || '').split(' ')[0] || 'there');
      const manage = 'https://summitapp.uk/?page=settings';
      const isYear = interval === 'year';
      const planName = isYear ? 'Summit Premium (annual)' : 'Summit Premium (monthly)';
      const subject = isYear ? `Your Summit Premium renews on ${date}` : `A reminder: Summit Premium is ${amount} a month`;
      const lead = isYear
        ? `Your ${planName} plan renews automatically on ${date}. We'll charge ${amount} to the card you used before.`
        : `You've had ${planName} for ${monthsIn} months. It renews automatically every month at ${amount}; the next payment is on ${date}.`;
      const cancelLine = isYear
        ? `Cancel before ${date} and you won't be charged again. Premium stays on until then.`
        : `Cancel at any time and you won't be charged again. Premium stays on until the end of the month you've paid for.`;
      const refundLine = isYear
        ? 'Forgot to cancel? Email billing@summitapp.uk within 14 days of the renewal and we\'ll refund you in full.'
        : 'Questions about a payment? Email billing@summitapp.uk.';
      const text = `Hi ${first},\n\n${lead}\n\nIf you'd like to keep it, there's nothing to do.\n\nTo cancel: open Summit, go to Settings, then Your plan, and choose "Manage or cancel subscription" (${manage}). ${cancelLine}\n\n${refundLine}\n\nSummit\nhello@summitapp.uk`;
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:32px 20px;color:#10263F;background:#FAFAF7;line-height:1.6">
  <img src="https://summitapp.uk/summit-logo-192.png" alt="Summit" width="48" height="48" style="border-radius:50%"/>
  <h1 style="font-size:24px;margin:18px 0 10px">${escHtml(subject)}</h1>
  <p>Hi ${first},</p>
  <p>${escHtml(lead)}</p>
  <p>If you'd like to keep it, there's nothing to do.</p>
  <p><strong>To cancel:</strong> open Summit, go to <em>Settings → Your plan</em> and choose <em>Manage or cancel subscription</em>. ${escHtml(cancelLine)}</p>
  <p style="margin:26px 0"><a href="${manage}" style="background:#10263F;color:#fff;padding:12px 22px;border-radius:999px;text-decoration:none;font-weight:bold">Manage your plan</a></p>
  <p>${escHtml(refundLine).replace('billing@summitapp.uk', '<a href="mailto:billing@summitapp.uk" style="color:#0065BD">billing@summitapp.uk</a>')}</p>
  <p style="font-size:12px;color:#4A5A6B;border-top:1px solid #D8DCDF;padding-top:14px;margin-top:28px">You're getting this because you have a Summit Premium subscription. <a href="https://summitapp.uk/terms.html" style="color:#4A5A6B">Terms</a> · <a href="https://summitapp.uk/privacy.html" style="color:#4A5A6B">Privacy</a></p>
</div>`;
      return sendEmail(email, subject, html, text);
    }

    // A checkout from outside the UK or US slipped through: refund in full, end any subscription, tell them.
    async function refuseForeignSale(session, country) {
      let pi = session.payment_intent || null;
      if (!pi && session.invoice) {
        const inv = await stripe('GET', `/invoices/${session.invoice}?expand[]=payments`);
        pi = inv.data?.payment_intent || inv.data?.payments?.data?.[0]?.payment?.payment_intent || null;
      }
      const refund = pi ? await stripe('POST', '/refunds', { payment_intent: pi, reason: 'requested_by_customer', 'metadata[why]': `outside sales area (${country})` }) : { ok: false };
      if (session.subscription) await stripe('DELETE', `/subscriptions/${session.subscription}`);
      const email = session.customer_details?.email;
      const first = escHtml((session.customer_details?.name || '').split(' ')[0] || 'there');
      const text = `Hi ${first},\n\nThanks for trying Summit Premium. We can only sell it to customers in the UK and the US for now, and your billing address is elsewhere, so we have refunded your payment in full and cancelled the plan. The refund usually reaches your card in 5 to 10 days.\n\nYou can keep using Summit free for the Munros.\n\nSummit\nhello@summitapp.uk`;
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:32px 20px;color:#10263F;background:#FAFAF7;line-height:1.6">
  <img src="https://summitapp.uk/summit-logo-192.png" alt="Summit" width="48" height="48" style="border-radius:50%"/>
  <h1 style="font-size:24px;margin:18px 0 10px">We've refunded your payment</h1>
  <p>Hi ${first},</p>
  <p>Thanks for trying Summit Premium. We can only sell it to customers in the UK and the US for now, and your billing address is elsewhere. So we have refunded your payment in full and cancelled the plan. The refund usually reaches your card in 5 to 10 days.</p>
  <p>You can keep using Summit free for the Munros.</p>
  <p style="font-size:12px;color:#4A5A6B;border-top:1px solid #D8DCDF;padding-top:14px;margin-top:28px">Questions? <a href="mailto:billing@summitapp.uk" style="color:#0065BD">billing@summitapp.uk</a></p>
</div>`;
      if (email) await sendEmail(email, "We've refunded your Summit payment", html, text);
      console.log(`Refused sale outside sales area: ${country}, refund ${refund.ok ? 'ok' : 'FAILED'}`, session.id);
      return refund.ok;
    }

    async function sendWelcomeEmail(toEmail, name) {
      if (!env.RESEND_API_KEY || !toEmail) return;
      const firstName = name?.split(' ')[0] || 'Hillwalker';
      try {
        await fetch(`${RESEND_API}/emails`, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from:    'Summit <hello@summitapp.uk>',
            to:      [toEmail],
            subject: `Welcome to Summit, ${firstName} 🏔`,
            html: `
              <div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;padding:40px 20px;color:#1a1916;background:#faf6ee">
                <div style="margin-bottom:32px">
                  <img src="https://summitapp.uk/summit-og-1200x630.png" alt="Summit" style="width:100%;border-radius:8px"/>
                </div>
                <h1 style="font-size:28px;font-weight:700;color:#2d5a3d;margin-bottom:16px">Welcome to Summit, ${firstName}.</h1>
                <p style="font-size:16px;line-height:1.7;color:#7a7060;margin-bottom:24px">
                  Summit is now scanning your Strava history and detecting every hill summit you've ever climbed. This can take a minute or two if you have a lot of activities.
                </p>
                <h2 style="font-size:18px;font-weight:700;color:#1a1916;margin-bottom:12px">Getting started</h2>
                <ul style="font-size:15px;line-height:1.8;color:#7a7060;padding-left:20px;margin-bottom:24px">
                  <li>Your <strong>Munros</strong> are tracked automatically from Strava — free forever</li>
                  <li>Log <strong>companions, conditions and notes</strong> on any ascent</li>
                  <li>Upgrade to <strong>Premium</strong> to unlock Corbetts, Wainwrights, Marilyns and more</li>
                  <li>On mobile? Add Summit to your <strong>home screen</strong> for the best experience</li>
                </ul>
                <div style="margin:32px 0">
                  <a href="https://summitapp.uk" style="background:#2d5a3d;color:white;padding:14px 28px;border-radius:5px;text-decoration:none;font-family:sans-serif;font-size:15px;font-weight:600">Open Summit →</a>
                </div>
                <p style="font-size:13px;color:#9e9486;line-height:1.6;border-top:1px solid #d6cbb8;padding-top:20px;margin-top:32px">
                  
                  Questions? Reply to this email or visit <a href="https://summitapp.uk/contact.html" style="color:#2d5a3d">summitapp.uk/contact.html</a>
                </p>
              </div>`,
          }),
        });
      } catch (e) {
        console.warn('Welcome email failed:', e.message);
      }
    }

    async function sb(method, path, body = null, extraHeaders = {}) {
      const SUPABASE_KEY = env.SUPABASE_KEY || 'sb_publishable_iYbYI0RmWQqe1laaLbsu3A_0x_8sE04';
      const res = await fetch(`${SUPABASE_URL}/rest/v1${path}`, {
        method,
        headers: {
          'apikey': SUPABASE_KEY,
          'Authorization': `Bearer ${SUPABASE_KEY}`,
          'Content-Type': 'application/json',
          ...extraHeaders,
        },
        body: body ? JSON.stringify(body) : null,
      });
      const text = await res.text();
      try { return { ok: res.ok, status: res.status, data: JSON.parse(text) }; }
      catch { return { ok: res.ok, status: res.status, data: text }; }
    }

    async function stripe(method, path, params = null) {
      const body = params
        ? new URLSearchParams(flattenStripeParams(params)).toString()
        : null;
      const res = await fetch(`${STRIPE_API}${path}`, {
        method,
        headers: {
          'Authorization': `Bearer ${env.STRIPE_SECRET_KEY}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });
      const data = await res.json();
      return { ok: res.ok, status: res.status, data };
    }

    // Stripe needs nested params flattened: { metadata: { user_id: '...' } } → 'metadata[user_id]=...'
    function flattenStripeParams(obj, prefix = '') {
      const result = {};
      for (const [key, val] of Object.entries(obj)) {
        const fullKey = prefix ? `${prefix}[${key}]` : key;
        if (val !== null && val !== undefined) {
          if (typeof val === 'object' && !Array.isArray(val)) {
            Object.assign(result, flattenStripeParams(val, fullKey));
          } else if (Array.isArray(val)) {
            val.forEach((item, i) => {
              if (typeof item === 'object') {
                Object.assign(result, flattenStripeParams(item, `${fullKey}[${i}]`));
              } else {
                result[`${fullKey}[${i}]`] = item;
              }
            });
          } else {
            result[fullKey] = String(val);
          }
        }
      }
      return result;
    }

    async function upsertUser(tokens) {
      const athlete = tokens.athlete;
      const result = await sb('POST', '/users?on_conflict=athlete_id', {
        athlete_id:    String(athlete.id),
        name:          `${athlete.firstname} ${athlete.lastname}`,
        access_token:  tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at:    tokens.expires_at,
      }, { 'Prefer': 'return=representation,resolution=merge-duplicates' });
      if (!result.ok) return await getUser(String(athlete.id));
      return Array.isArray(result.data) ? result.data[0] : result.data;
    }

    async function getUser(athleteId) {
      const result = await sb('GET', `/users?athlete_id=eq.${athleteId}&limit=1`, null,
        { 'Prefer': 'return=representation' });
      if (!result.ok || !result.data?.length) return null;
      return result.data[0];
    }

    // Strava's terms: when a user disconnects, delete data obtained from Strava.
    // Ascents found on Strava (and their route outlines) go; ascents logged by hand or from files stay.
    async function purgeStravaData(userId) {
      const id = encodeURIComponent(userId);
      await sb('DELETE', `/ascents?user_id=eq.${id}&source=eq.strava`, null, { 'Prefer': 'return=minimal' });
      return sb('PATCH', `/ascents?user_id=eq.${id}&route=not.is.null`, { route: null }, { 'Prefer': 'return=minimal' });
    }

    async function getUserById(userId) {
      const result = await sb('GET', `/users?id=eq.${userId}&limit=1`);
      if (!result.ok || !result.data?.length) return null;
      return result.data[0];
    }

    async function setPremium(userId, premiumData) {
      return await sb('PATCH', `/users?id=eq.${userId}`, premiumData,
        { 'Prefer': 'return=minimal' });
    }

    // Who is calling? The Bearer token must be the Strava access token we
    // issued to this user. Checked against the database first; if the client
    // holds a newer token than we stored, confirm it with Strava once.
    async function authUser() {
      const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
      if (!token) return null;
      const r = await sb('GET', `/users?access_token=eq.${encodeURIComponent(token)}&select=id,athlete_id&limit=1`);
      if (r.ok && r.data?.length) return r.data[0];
      const ath = await fetch('https://www.strava.com/api/v3/athlete', { headers: { Authorization: `Bearer ${token}` } });
      if (!ath.ok) return null;
      const athlete = await ath.json();
      const user = await getUser(String(athlete.id));
      if (!user) return null;
      await sb('PATCH', `/users?id=eq.${user.id}`, { access_token: token }, { 'Prefer': 'return=minimal' });
      return { id: user.id, athlete_id: user.athlete_id };
    }

    // Return Strava's answer with its real status, so the app can tell
    // "no activities" apart from "rate limited" or "token expired".
    async function stravaPassThrough(res) {
      let data;
      try { data = await res.json(); } catch { data = { message: 'Bad response from Strava' }; }
      const headers = { ...cors, 'Content-Type': 'application/json',
        'Access-Control-Expose-Headers': 'X-RateLimit-Usage, X-RateLimit-Limit' };
      for (const h of ['X-RateLimit-Usage', 'X-RateLimit-Limit']) {
        const v = res.headers.get(h); if (v) headers[h] = v;
      }
      return new Response(JSON.stringify(data), { status: res.status, headers });
    }

    // Ascent dates are stored as text like "14 Sep 2025". Accept ISO
    // ("2025-09-14") or that text from any client, and always store the text.
    const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    function normDate(d) {
      if (d == null || d === '') return null;
      const s = String(d).trim();
      let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
      if (m) return `${parseInt(m[3], 10)} ${MONTHS[parseInt(m[2], 10) - 1]} ${m[1]}`;
      m = /^(\d{1,2}) ([A-Za-z]{3})[A-Za-z]* (\d{4})$/.exec(s);
      if (m) {
        const mon = m[2][0].toUpperCase() + m[2].slice(1, 3).toLowerCase();
        if (MONTHS.includes(mon)) return `${parseInt(m[1], 10)} ${mon} ${m[3]}`;
      }
      return s;
    }

    function unauthorised() {
      return json({ error: 'Unauthorised', code: 'auth' }, 401);
    }

    // ── ROUTES ──

    // Health
    if (url.pathname === '/health') {
      return json({ status: 'ok', app: 'Summit', version: '2.0' });
    }

    // ── STRAVA AUTH ──

    if (url.pathname === '/auth/strava/connect') {
      const params = new URLSearchParams({
        client_id:       env.STRAVA_CLIENT_ID,
        redirect_uri:    `${WORKER_URL}/auth/strava/callback`,
        response_type:   'code',
        scope:           'activity:read_all',
        approval_prompt: 'auto',
      });
      return Response.redirect(`${STRAVA_AUTH_URL}?${params}`, 302);
    }

    if (url.pathname === '/auth/strava/callback') {
      const code  = url.searchParams.get('code');
      const error = url.searchParams.get('error');
      if (error || !code) return Response.redirect(`${APP_URL}?auth=denied`, 302);

      try {
        const tokenRes = await fetch(STRAVA_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id:     env.STRAVA_CLIENT_ID,
            client_secret: env.STRAVA_CLIENT_SECRET,
            code,
            grant_type:    'authorization_code',
          }),
        });
        const tokens = await tokenRes.json();
        if (!tokens.access_token) return Response.redirect(`${APP_URL}?auth=error`, 302);

        const isNewUser = !(await getUser(String(tokens.athlete?.id)));
        const user = await upsertUser(tokens);
        if (!user?.id) {
          console.error('User save failed for athlete', tokens.athlete?.id);
          return Response.redirect(`${APP_URL}?auth=dberror`, 302);
        }

        // Send welcome email to new users (non-blocking)
        if (isNewUser && tokens.athlete?.email) {
          ctx.waitUntil(sendWelcomeEmail(
            tokens.athlete.email,
            `${tokens.athlete.firstname} ${tokens.athlete.lastname}`
          ));
        }

        const redirectUrl = new URL(APP_URL);
        redirectUrl.hash = [
          'auth=success',
          `athlete_id=${tokens.athlete?.id}`,
          `user_id=${user?.id || ''}`,
          `name=${encodeURIComponent((tokens.athlete?.firstname || '') + ' ' + (tokens.athlete?.lastname || ''))}`,
          `access_token=${tokens.access_token}`,
          `refresh_token=${tokens.refresh_token}`,
          `expires_at=${tokens.expires_at}`,
          `premium=${user?.premium ? '1' : '0'}`,
          `premium_type=${user?.premium_type || ''}`,
        ].join('&');

        return Response.redirect(redirectUrl.toString(), 302);
      } catch (err) {
        console.error('OAuth error:', err);
        return Response.redirect(`${APP_URL}?auth=error`, 302);
      }
    }

    if (url.pathname === '/auth/strava/refresh' && request.method === 'POST') {
      const body = await request.json();
      const { refresh_token } = body;
      if (!refresh_token) return json({ error: 'No refresh token' }, 400);

      try {
        const tokenRes = await fetch(STRAVA_TOKEN_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id:     env.STRAVA_CLIENT_ID,
            client_secret: env.STRAVA_CLIENT_SECRET,
            refresh_token,
            grant_type:    'refresh_token',
          }),
        });
        const tokens = await tokenRes.json();
        if (!tokens.access_token) return json({ error: 'Refresh failed' }, 401);

        // Update only the account that owns this refresh token. Never trust
        // an athlete ID sent by the browser: that let one user attach their
        // login to someone else's account.
        await sb('PATCH', `/users?refresh_token=eq.${encodeURIComponent(refresh_token)}`, {
          access_token:  tokens.access_token,
          refresh_token: tokens.refresh_token,
          expires_at:    tokens.expires_at,
        }, { 'Prefer': 'return=minimal' });

        return json({
          access_token:  tokens.access_token,
          refresh_token: tokens.refresh_token,
          expires_at:    tokens.expires_at,
        });
      } catch (err) {
        return json({ error: 'Refresh failed' }, 500);
      }
    }

    // Disconnect: revoke Summit's access at Strava. This frees the athlete
    // place in Strava's per-app cap. The logbook stays in the database.
    if (url.pathname === '/auth/strava/deauthorize' && request.method === 'POST') {
      const token = request.headers.get('Authorization')?.replace(/^Bearer\s+/i, '').trim();
      if (!token) return unauthorised();
      const me = await authUser();
      const res = await fetch('https://www.strava.com/oauth/deauthorize', {
        method: 'POST', headers: { Authorization: `Bearer ${token}` },
      });
      if (me) {
        await sb('PATCH', `/users?id=eq.${me.id}`,
          { access_token: null, refresh_token: null, expires_at: null }, { 'Prefer': 'return=minimal' });
        await purgeStravaData(me.id);
      }
      return json({ ok: res.ok });
    }

    // ── USER ──

    if (url.pathname === '/api/user' && request.method === 'GET') {
      const me = await authUser();
      if (!me) return unauthorised();
      const user = await getUserById(me.id);
      if (!user) return json({ error: 'User not found' }, 404);
      return json({
        user_id:        user.id,
        name:           user.name,
        premium:        user.premium || false,
        premium_type:   user.premium_type || null,
        premium_until:  user.premium_until || null,
      });
    }

    // ── STRIPE ──

    // Create a checkout session
    if (url.pathname === '/api/stripe/checkout' && request.method === 'POST') {
      const body = await request.json();
      const { user_id, athlete_id, plan, promo_code } = body;
      if (!plan || !PRICES[plan]) return json({ error: 'Invalid plan' }, 400);
      const visitorCountry = request.cf?.country;
      if (visitorCountry && visitorCountry !== 'XX' && visitorCountry !== 'T1' && !SALES_COUNTRIES.has(visitorCountry)) {
        return json({ error: 'not_sold_here', message: NOT_SOLD_MSG, country: visitorCountry }, 403);
      }

      const isLifetime = plan === 'lifetime';
      const priceId    = PRICES[plan];

      // Look up or create Stripe customer
      let customerId = null;
      if (user_id) {
        const user = await getUserById(user_id);
        customerId = user?.stripe_customer_id;

        if (!customerId) {
          // Create customer in Stripe
          const custRes = await stripe('POST', '/customers', {
            name:     user?.name || '',
            metadata: { user_id, athlete_id: athlete_id || '' },
          });
          if (custRes.ok) {
            customerId = custRes.data.id;
            await sb('PATCH', `/users?id=eq.${user_id}`, {
              stripe_customer_id: customerId,
            });
          }
        }
      }

      const sessionParams = {
        mode:               isLifetime ? 'payment' : 'subscription',
        success_url:        `${APP_URL}?upgraded=true&plan=${plan}&session_id={CHECKOUT_SESSION_ID}`,
        cancel_url:         `${APP_URL}?upgraded=false`,
        'line_items[0][quantity]': '1',
        'metadata[user_id]':       user_id || '',
        'metadata[athlete_id]':    athlete_id || '',
        'metadata[plan]':          plan,
        allow_promotion_codes:     'true',
        billing_address_collection: 'required',
        'custom_text[submit][message]': ({
          monthly: '£2.99 a month. Renews automatically every month until you cancel in Summit → Settings → Your plan. Full refund if you ask within 14 days.',
          annual: '£9.99 a year. Renews automatically every year until you cancel in Summit → Settings → Your plan. We email you before each renewal. Full refund if you ask within 14 days of paying or of a renewal.',
          lifetime: '£95 once. No renewals. Full refund if you ask within 14 days.',
        })[plan] + ' For UK and US billing addresses only.',
      };

      const planPrice = PLAN_PRICES[plan];
      if (planPrice) {
        // Reuse the product behind the old price so reports stay in one place.
        const old = await stripe('GET', `/prices/${priceId}`);
        const product = old.ok && old.data?.product;
        sessionParams['line_items[0][price_data][currency]']            = 'gbp';
        sessionParams['line_items[0][price_data][unit_amount]']         = String(planPrice.amount);
        if (planPrice.interval) sessionParams['line_items[0][price_data][recurring][interval]'] = planPrice.interval;
        if (product) sessionParams['line_items[0][price_data][product]'] = product;
        else sessionParams['line_items[0][price_data][product_data][name]'] = planPrice.name;
      } else {
        sessionParams['line_items[0][price]'] = priceId;
      }

      if (customerId) sessionParams.customer = customerId;
      if (!isLifetime) {
        sessionParams['subscription_data[metadata][user_id]']    = user_id || '';
        sessionParams['subscription_data[metadata][plan]']        = plan;
      }

      const sessionRes = await stripe('POST', '/checkout/sessions', sessionParams);

      if (!sessionRes.ok) {
        console.error('Stripe session error:', JSON.stringify(sessionRes.data));
        return json({
          error: sessionRes.data?.error?.message || 'Stripe error',
          stripe_code: sessionRes.data?.error?.code || null,
          stripe_type: sessionRes.data?.error?.type || null,
        }, 500);
      }

      return json({ url: sessionRes.data.url });
    }

    // Check premium status (frontend calls this on load)
    // ── MAP TILES: Ordnance Survey Outdoor via OS Maps API (key kept server-side) ──
    // Until OS_API_KEY is set, tiles fall back to the previous provider so the map never goes blank.
    if (url.pathname === '/tiles/status') {
      return json({ provider: env.OS_API_KEY ? 'os' : 'fallback' });
    }
    {
      const tm = url.pathname.match(/^\/tiles\/os\/(\d{1,2})\/(\d+)\/(\d+)\.png$/);
      if (tm && request.method === 'GET') {
        const [, z, x, y] = tm;
        const ref = request.headers.get('Referer') || request.headers.get('Origin') || '';
        if (!/^https:\/\/(www\.)?summitapp\.uk(\/|$)/.test(ref)) return new Response('Forbidden', { status: 403 });
        if (!env.OS_API_KEY) {
          return Response.redirect(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`, 302);
        }
        const zi = +z;
        if (zi < 7 || zi > 16) return new Response('Zoom out of range', { status: 404 });
        const up = await fetch(`https://api.os.uk/maps/raster/v1/zxy/Outdoor_3857/${z}/${x}/${y}.png?key=${encodeURIComponent(env.OS_API_KEY)}`);
        if (!up.ok) return new Response('Tile unavailable', { status: up.status === 400 ? 404 : up.status });
        return new Response(up.body, { headers: {
          'Content-Type': 'image/png',
          'Cache-Control': 'public, max-age=604800',
          'Access-Control-Allow-Origin': APP_URL,
        } });
      }
    }

    // ── SUMMIT FORECAST: Met Office Global Spot (site-specific), key kept server-side ──
    // Free plan allows 360 calls a day, so forecasts are cached for 3 hours on a ~6-11 km grid:
    // nearby hills share one call. Until MET_OFFICE_API_KEY is set the endpoint says "unavailable".
    if (url.pathname === '/api/forecast' && request.method === 'GET') {
      const out = (data, maxAge) => new Response(JSON.stringify(data), { headers: {
        ...cors, 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${maxAge}`,
      } });
      if (!env.MET_OFFICE_API_KEY) return out({ available: false, reason: 'not_configured' }, 3600);
      const ref = request.headers.get('Referer') || request.headers.get('Origin') || '';
      if (!/^https:\/\/(www\.)?summitapp\.uk(\/|$)/.test(ref)) return out({ available: false, reason: 'forbidden' }, 60);
      const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
      if (!(lat >= 49 && lat <= 61.5 && lng >= -11 && lng <= 2.5)) return out({ available: false, reason: 'out_of_area' }, 3600);
      const glat = (Math.round(lat * 10) / 10).toFixed(1), glng = (Math.round(lng * 10) / 10).toFixed(1);
      const cacheKey = new Request(`https://forecast-cache.summitapp.uk/v1/${glat}/${glng}`);
      const cache = caches.default;
      const hit = await cache.match(cacheKey);
      if (hit) return out(await hit.json(), 900);
      const up = await fetch(`https://data.hub.api.metoffice.gov.uk/sitespecific/v0/point/hourly?latitude=${glat}&longitude=${glng}&excludeParameterMetadata=true&includeLocationName=false`, {
        headers: { apikey: env.MET_OFFICE_API_KEY, accept: 'application/json' },
      }).catch(() => null);
      if (!up || !up.ok) {
        const data = { available: false, reason: up && up.status === 429 ? 'daily_limit' : 'upstream' };
        ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'Cache-Control': 'public, max-age=1200' } })));
        return out(data, 300);
      }
      const raw = await up.json().catch(() => null);
      const f = raw?.features?.[0];
      const ts = f?.properties?.timeSeries || [];
      const data = {
        available: ts.length > 0,
        elevation: f?.geometry?.coordinates?.[2] ?? null,
        model_run: f?.properties?.modelRunDate || null,
        hours: ts.map(t => ({
          t: t.time, temp: t.screenTemperature, feels: t.feelsLikeTemperature,
          wind: t.windSpeed10m, gust: t.windGustSpeed10m ?? t.max10mWindGust, dir: t.windDirectionFrom10m,
          vis: t.visibility, pop: t.probOfPrecipitation, code: t.significantWeatherCode,
        })),
      };
      ctx.waitUntil(cache.put(cacheKey, new Response(JSON.stringify(data), { headers: { 'Cache-Control': 'public, max-age=10800' } })));
      return out(data, 900);
    }

    // ── DELETE ACCOUNT: everything Summit holds about the signed-in user ──
    if (url.pathname === '/api/account' && request.method === 'DELETE') {
      const me = await authUser();
      if (!me) return unauthorised();
      const user = await getUserById(me.id);
      if (!user) return json({ error: 'User not found' }, 404);
      const report = {};
      // 1. Stop any subscription now so nobody is charged for a deleted account
      if (user.stripe_subscription_id) {
        const r = await stripe('DELETE', `/subscriptions/${user.stripe_subscription_id}`);
        report.subscription = r.ok || r.data?.error?.code === 'resource_missing' ? 'cancelled' : 'failed';
        if (report.subscription === 'failed') return json({ error: 'Could not cancel your subscription. Nothing was deleted. Please email billing@summitapp.uk.' }, 502);
      }
      // 2. Hand Summit's Strava access back (also frees a place in Strava's athlete limit)
      if (user.access_token) {
        const d = await fetch('https://www.strava.com/oauth/deauthorize', { method: 'POST', headers: { Authorization: `Bearer ${user.access_token}` } }).catch(() => null);
        report.strava = d?.ok ? 'disconnected' : 'not reachable';
      }
      // 3. Delete the data: every ascent, then the account row
      const uid = encodeURIComponent(user.id);
      const a = await sb('DELETE', `/ascents?user_id=eq.${uid}`, null, { Prefer: 'return=minimal' });
      if (!a.ok) return json({ error: 'Some data could not be deleted. Please try again or email hello@summitapp.uk.' }, 502);
      const u = await sb('DELETE', `/users?id=eq.${uid}`, null, { Prefer: 'return=minimal' });
      if (!u.ok) return json({ error: 'Your account could not be deleted. Please try again or email hello@summitapp.uk.' }, 502);
      // 4. Remove the Stripe customer (Stripe keeps payment records it must hold by law)
      if (user.stripe_customer_id) {
        const c = await stripe('DELETE', `/customers/${user.stripe_customer_id}`);
        report.billing = c.ok ? 'removed' : 'kept';
      }
      console.log('Account deleted', user.id, JSON.stringify(report));
      return json({ ok: true, ...report });
    }

    // ── Subscription details for the signed-in user ──
    if (url.pathname === '/api/stripe/subscription' && request.method === 'GET') {
      const me = await authUser();
      if (!me) return unauthorised();
      const user = await getUserById(me.id);
      if (!user) return json({ error: 'User not found' }, 404);
      const out = {
        premium: !!user.premium,
        plan: user.premium_type || null,
        can_manage: !!user.stripe_customer_id && user.premium_type !== 'complimentary',
      };
      if (user.stripe_subscription_id) {
        const s = await stripe('GET', `/subscriptions/${user.stripe_subscription_id}`);
        if (s.ok) {
          const sub = s.data;
          const item = sub.items?.data?.[0];
          const price = item?.price;
          out.status = sub.status;
          out.cancel_at_period_end = !!sub.cancel_at_period_end;
          out.current_period_end = sub.current_period_end || item?.current_period_end || null;
          out.cancel_at = sub.cancel_at || null;
          out.trial_end = sub.status === 'trialing' ? (sub.trial_end || null) : null;
          out.amount = price?.unit_amount ?? null;
          out.currency = price?.currency || 'gbp';
          out.interval = price?.recurring?.interval || null;
        }
      }
      return json(out);
    }

    // ── Stripe customer portal: change card, see invoices, cancel ──
    if (url.pathname === '/api/stripe/portal' && request.method === 'POST') {
      const me = await authUser();
      if (!me) return unauthorised();
      const user = await getUserById(me.id);
      if (!user?.stripe_customer_id) return json({ error: 'No billing account found for this login' }, 400);
      const p = await stripe('POST', '/billing_portal/sessions', {
        customer: user.stripe_customer_id,
        return_url: `${APP_URL}/?page=settings`,
      });
      if (!p.ok) {
        console.error('Portal error:', JSON.stringify(p.data));
        return json({ error: p.data?.error?.message || 'Could not open billing' }, 502);
      }
      return json({ url: p.data.url });
    }

    if (url.pathname === '/api/stripe/status' && request.method === 'GET') {
      const userId = url.searchParams.get('user_id');
      if (!userId) return json({ premium: false });
      const user = await getUserById(userId);
      return json({
        premium:       user?.premium || false,
        premium_type:  user?.premium_type || null,
        premium_until: user?.premium_until || null,
      });
    }

    // Confirm a payment straight with Stripe when someone returns from checkout,
    // so Premium never depends on the webhook arriving in time, and can never
    // be granted by visiting the return link without paying.
    if (url.pathname === '/api/stripe/confirm' && request.method === 'POST') {
      const me = await authUser();
      if (!me) return unauthorised();
      const { session_id } = await request.json().catch(() => ({}));
      if (!session_id || !/^cs_[A-Za-z0-9_]+$/.test(session_id)) return json({ error: 'Missing session' }, 400);
      const cs = await stripe('GET', `/checkout/sessions/${session_id}`);
      if (!cs.ok) return json({ premium: false, error: 'Unknown checkout session' }, 404);
      const s0 = cs.data;
      if (s0.metadata?.user_id !== me.id) return json({ premium: false, error: 'Checkout belongs to another account' }, 403);
      const paid = s0.payment_status === 'paid' || s0.payment_status === 'no_payment_required';
      if (!paid || s0.status !== 'complete') return json({ premium: false, pending: true });
      const plan = s0.metadata?.plan || 'monthly';
      const premiumData = {
        premium:                true,
        premium_type:           plan,
        stripe_customer_id:     s0.customer || null,
        stripe_subscription_id: s0.subscription || null,
      };
      if (plan === 'lifetime') premiumData.premium_until = null;
      await setPremium(me.id, premiumData);
      return json({ premium: true, premium_type: plan });
    }

    // ── LAUNCH EMAIL to the waitlist (admin only). DRAFT: preview freely, send only with confirm:"SEND". ──
    // Recipients: everyone on public.waitlist not yet emailed (form sign-ups and people who wrote in).
    if (url.pathname.startsWith('/admin/launch-email') && (request.method === 'GET' || request.method === 'POST')) {
      if (!env.ADMIN_SECRET || request.headers.get('Authorization') !== `Bearer ${env.ADMIN_SECRET}`) return json({ error: 'Unauthorised' }, 401);
      const subject = 'Summit is open: find every hill you have climbed';
      const text = `Hi,\n\nYou asked us to let you know when Summit opened. It's open.\n\nConnect Strava at https://summitapp.uk and Summit goes through your GPS history and finds every Munro, Corbett, Wainwright and Marilyn you've stood on, with the date. Munros are free.\n\nGot years of walks? You can also drop in your Strava archive or GPX files at https://summitapp.uk/gpx.html\n\nPremium unlocks all 13 hill lists for £9.99 a year.\n\nThanks for waiting,\nAndro\nSummit\n\nYou're getting this one email because you joined the Summit waitlist or asked us to tell you when it opened. We won't email you again unless you sign up. Reply to this email if you have any questions.\n\nSummit is a trading name of Acrillics Ltd, registered in Scotland, company number SC805544. Registered office: 1/2 Dunbars Close, 137 Canongate, Edinburgh EH8 8BW.`;
      const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;padding:32px 20px;color:#10263F;background:#FAFAF7;line-height:1.6">
  <img src="https://summitapp.uk/summit-logo-192.png" alt="Summit" width="48" height="48" style="border-radius:50%"/>
  <h1 style="font-size:26px;line-height:1.15;margin:18px 0 10px">Summit is open</h1>
  <p>You asked us to let you know when Summit opened. It's open.</p>
  <p>Connect Strava and Summit goes through your GPS history and finds every Munro, Corbett, Wainwright and Marilyn you've stood on, with the date. Munros are free.</p>
  <p style="margin:24px 0"><a href="https://summitapp.uk/?src=launch" style="display:inline-block;background:#10263F;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">Find your hills</a></p>
  <p>Got years of walks? You can also <a href="https://summitapp.uk/gpx.html?src=launch" style="color:#0065BD">drop in your Strava archive or GPX files</a>.</p>
  <p>Premium unlocks all 13 hill lists for £9.99 a year.</p>
  <p>Thanks for waiting,<br/>Andro<br/>Summit</p>
  <p style="font-size:12px;color:#4A5A6B;border-top:1px solid #D8DCDF;padding-top:14px;margin-top:28px">You're getting this one email because you joined the Summit waitlist or asked us to tell you when it opened. We won't email you again unless you sign up. Reply if you have any questions.<br/><br/>Summit is a trading name of Acrillics Ltd, registered in Scotland, company number SC805544. Registered office: 1/2 Dunbars Close, 137 Canongate, Edinburgh EH8 8BW.</p>
</div>`;
      const listRes = await sb('GET', '/waitlist?select=id,email,source&launch_emailed_at=is.null&order=created_at.asc');
      const people = listRes.ok && Array.isArray(listRes.data) ? listRes.data : [];
      if (request.method === 'GET') {
        if (url.searchParams.get('format') === 'html') return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        return json({ draft: true, subject, recipients: people.length, sources: people.reduce((m, p) => (m[p.source || 'site'] = (m[p.source || 'site'] || 0) + 1, m), {}), text });
      }
      const body = await request.json().catch(() => ({}));
      if (body.test_to) {
        const r = await sendEmail(String(body.test_to), '[Test] ' + subject, html, text);
        return json({ test: true, sent_to: body.test_to, ok: !!r?.ok });
      }
      if (body.confirm !== 'SEND') return json({ error: 'Not sent. This is a draft: POST {"confirm":"SEND"} to send to everyone, or {"test_to":"you@example.com"} for a test.' }, 400);
      let sent = 0, failed = 0;
      for (const p of people) {
        const ok = (await sendEmail(p.email, subject, html, text))?.ok;
        if (ok) { sent++; await sb('PATCH', `/waitlist?id=eq.${p.id}`, { launch_emailed_at: new Date().toISOString() }, { Prefer: 'return=minimal' }); }
        else failed++;
        await new Promise(r => setTimeout(r, 600)); // stay under Resend's rate limit
      }
      return json({ sent, failed });
    }

    // Grant complimentary access (admin use — requires admin secret)
    if (url.pathname === '/api/stripe/grant' && request.method === 'POST') {
      const authHeader = request.headers.get('Authorization');
      if (authHeader !== `Bearer ${env.ADMIN_SECRET}`) {
        return json({ error: 'Unauthorised' }, 401);
      }
      const body = await request.json();
      const { athlete_id, premium_type } = body;
      if (!athlete_id) return json({ error: 'Missing athlete_id' }, 400);

      const user = await getUser(athlete_id);
      if (!user) return json({ error: 'User not found' }, 404);

      await setPremium(user.id, {
        premium:       true,
        premium_type:  premium_type || 'complimentary',
        premium_until: null, // null = never expires
      });

      return json({ ok: true, user_id: user.id, name: user.name });
    }

    // ── STRAVA WEBHOOK ──
    // Strava's API terms require Summit to know when someone revokes access.
    // Strava calls this URL with events; it never signs them, so a revocation
    // is only acted on after Strava itself confirms the athlete's login no
    // longer works. Forged events therefore change nothing.

    async function webhookVerifyToken() {
      const data = new TextEncoder().encode(`${env.STRAVA_CLIENT_SECRET}:summit-webhook`);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    }

    // Strava checks the callback URL when the subscription is created
    if (url.pathname === '/webhooks/strava' && request.method === 'GET') {
      const mode = url.searchParams.get('hub.mode');
      const token = url.searchParams.get('hub.verify_token');
      const challenge = url.searchParams.get('hub.challenge');
      if (mode === 'subscribe' && challenge && token === await webhookVerifyToken()) {
        return new Response(JSON.stringify({ 'hub.challenge': challenge }), {
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Forbidden', { status: 403 });
    }

    // Revocation: confirm it with Strava, then stop using the login.
    // Deleting the athlete's Strava data (required within 30 days) is a
    // separate, deliberate step.
    async function handleRevocation(athleteId) {
      const user = await getUser(String(athleteId));
      if (!user?.refresh_token) return 'no stored login';
      const res = await fetch(STRAVA_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id:     env.STRAVA_CLIENT_ID,
          client_secret: env.STRAVA_CLIENT_SECRET,
          refresh_token: user.refresh_token,
          grant_type:    'refresh_token',
        }),
      });
      const tokens = await res.json().catch(() => ({}));
      if (res.ok && tokens.access_token) {
        // Login still works, so the event was not a real revocation
        await sb('PATCH', `/users?id=eq.${user.id}`, {
          access_token: tokens.access_token, refresh_token: tokens.refresh_token, expires_at: tokens.expires_at,
        }, { 'Prefer': 'return=minimal' });
        return 'not revoked';
      }
      await sb('PATCH', `/users?id=eq.${user.id}`,
        { access_token: null, refresh_token: null, expires_at: null }, { 'Prefer': 'return=minimal' });
      await purgeStravaData(user.id);
      console.log(`Strava access revoked by athlete ${athleteId}; stored login and Strava-found ascents removed`);
      return 'revoked';
    }

    if (url.pathname === '/webhooks/strava' && request.method === 'POST') {
      const event = await request.json().catch(() => null);
      // Strava expects a 200 within 2 seconds, so do the work afterwards
      if (event?.object_type === 'athlete' && event?.updates?.authorized === 'false' && event.owner_id) {
        ctx.waitUntil(handleRevocation(event.owner_id).catch(e => console.error('Revocation check failed', e)));
      }
      return new Response('OK', { status: 200 });
    }

    // Creates Summit's webhook subscription at Strava if it doesn't exist yet.
    // Safe for anyone to call: it can only ever point Strava at this worker.
    if (url.pathname === '/webhooks/strava/ensure' && request.method === 'POST') {
      const auth = `client_id=${encodeURIComponent(env.STRAVA_CLIENT_ID)}&client_secret=${encodeURIComponent(env.STRAVA_CLIENT_SECRET)}`;
      const list = await fetch(`https://www.strava.com/api/v3/push_subscriptions?${auth}`);
      const subs = await list.json().catch(() => []);
      const callback = `${WORKER_URL}/webhooks/strava`;
      if (Array.isArray(subs) && subs.some(s => s.callback_url === callback)) {
        return json({ ok: true, status: 'already subscribed' });
      }
      const form = new URLSearchParams({
        client_id: env.STRAVA_CLIENT_ID, client_secret: env.STRAVA_CLIENT_SECRET,
        callback_url: callback, verify_token: await webhookVerifyToken(),
      });
      const res = await fetch('https://www.strava.com/api/v3/push_subscriptions', { method: 'POST', body: form });
      const out = await res.json().catch(() => ({}));
      return json({ ok: res.ok, status: res.ok ? 'subscribed' : 'failed', id: out.id || null,
        error: res.ok ? null : (out.message || out.errors || `HTTP ${res.status}`) }, res.ok ? 200 : 502);
    }

    // ── STRIPE WEBHOOK ──
    if (url.pathname === '/webhooks/stripe' && request.method === 'POST') {
      const sig  = request.headers.get('stripe-signature');
      const body = await request.text();

      // Verify webhook signature
      try {
        const isValid = await verifyStripeSignature(body, sig, env.STRIPE_WEBHOOK_SECRET);
        if (!isValid) return new Response('Invalid signature', { status: 400 });
      } catch (e) {
        return new Response('Signature verification failed', { status: 400 });
      }

      const event = JSON.parse(body);
      console.log('Stripe webhook:', event.type);

      if (event.type === 'checkout.session.completed') {
        const session    = event.data.object;
        const userId     = session.metadata?.user_id;
        const plan       = session.metadata?.plan;
        const customerId = session.customer;
        const subId      = session.subscription;
        const billCountry = session.customer_details?.address?.country;

        if (billCountry && !SALES_COUNTRIES.has(billCountry)) {
          await refuseForeignSale(session, billCountry);
        } else if (userId) {
          const premiumData = {
            premium:                true,
            premium_type:           plan || 'monthly',
            stripe_customer_id:     customerId || null,
            stripe_subscription_id: subId      || null,
          };

          // Lifetime — never expires
          if (plan === 'lifetime') {
            premiumData.premium_until = null;
          }

          await setPremium(userId, premiumData);
          console.log(`Premium granted to user ${userId} (${plan})`);
        }
      }

      if (event.type === 'customer.subscription.deleted') {
        const sub        = event.data.object;
        const customerId = sub.customer;

        // Find user by Stripe customer ID
        const result = await sb('GET', `/users?stripe_customer_id=eq.${customerId}&limit=1`);
        if (result.ok && result.data?.length) {
          const user = result.data[0];
          // Only revoke if not lifetime
          if (user.premium_type !== 'lifetime' && user.premium_type !== 'complimentary') {
            await setPremium(user.id, {
              premium:                false,
              premium_type:           null,
              stripe_subscription_id: null,
            });
            console.log(`Premium revoked for user ${user.id}`);
          }
        }
      }

      if (event.type === 'invoice.upcoming') {
        ctx.waitUntil(sendRenewalReminder(event.data.object).catch(e => console.error('Renewal reminder failed', e)));
      }

      if (event.type === 'invoice.payment_failed') {
        // Log but don't immediately revoke — Stripe retries 3x
        console.log('Payment failed for customer:', event.data.object.customer);
      }

      return new Response('OK', { status: 200 });
    }

    // ── ASCENTS ──

    if (url.pathname === '/api/ascents' && request.method === 'POST') {
      const me = await authUser();
      if (!me) return unauthorised();

      const body = await request.json();
      const { ascents } = body;
      const user_id = me.id;
      if (!ascents?.length) return json({ error: 'Missing data' }, 400);

      const rows = ascents.map(a => ({
        user_id,
        hill_id:            a.hill_id,
        hill_name:          a.hill_name,
        hill_lists:         a.hill_lists,
        height:             a.height,
        region:             a.region,
        date:               normDate(a.date),
        source:             a.source || 'manual',
        strava_activity_id: a.strava_activity_id || null,
        companions:         a.companions || null,
        conditions:         a.conditions || null,
        notes:              a.notes || null,
        route:              (typeof a.route === 'string' && a.route.length <= 8000 && /^[\x3f-\x7e]+$/.test(a.route) && a.source === 'strava') ? a.route : null,
      }));

      // Never overwrite an ascent that's already saved (it may have notes and
      // companions added since). Skip anything that matches an existing ascent
      // by Strava activity, or by hill and date, then insert the rest.
      const existing = await sb('GET',
        `/ascents?user_id=eq.${user_id}&select=hill_id,date,strava_activity_id&limit=10000`);
      if (!existing.ok) return json({ saved: 0, ok: false, error: 'Database unavailable' }, 502);
      const seen = new Set();
      for (const e of existing.data) {
        seen.add(`d:${e.hill_id}|${normDate(e.date)}`);
        if (e.strava_activity_id) seen.add(`s:${e.hill_id}|${e.strava_activity_id}`);
      }
      const fresh = [];
      for (const r of rows) {
        const kd = `d:${r.hill_id}|${r.date}`, ks = r.strava_activity_id ? `s:${r.hill_id}|${r.strava_activity_id}` : null;
        if (seen.has(kd) || (ks && seen.has(ks))) continue;
        seen.add(kd); if (ks) seen.add(ks);
        fresh.push(r);
      }
      if (!fresh.length) return json({ saved: 0, skipped: rows.length, ok: true });
      const result = await sb('POST', '/ascents', fresh, { 'Prefer': 'return=minimal' });
      if (!result.ok) {
        console.error('Save ascents failed:', result.status, JSON.stringify(result.data));
        return json({ saved: 0, ok: false, error: 'Database save failed' }, 502);
      }
      return json({ saved: fresh.length, skipped: rows.length - fresh.length, ok: true });
    }

    if (url.pathname === '/api/ascents' && request.method === 'GET') {
      const me = await authUser();
      if (!me) return unauthorised();

      const result = await sb('GET',
        `/ascents?user_id=eq.${me.id}&deleted_at=is.null&order=date.desc`
      );
      if (!result.ok) return json({ error: 'Database unavailable' }, 502);
      return json(result.data);
    }

    if (url.pathname === '/api/ascents/by-hill' && request.method === 'DELETE') {
      const me = await authUser();
      if (!me) return unauthorised();
      const body = await request.json();
      const { hill_id } = body;
      const date = normDate(body.date);
      const user_id = me.id;
      if (!hill_id) return json({ error: 'Missing fields' }, 400);
      const filter = `/ascents?user_id=eq.${user_id}&hill_id=eq.${parseInt(hill_id, 10)}${date ? `&date=eq.${encodeURIComponent(date)}` : ''}&deleted_at=is.null`;
      const result = await sb('PATCH', filter, { deleted_at: new Date().toISOString() }, { 'Prefer': 'return=minimal' });
      return json({ ok: result.ok });
    }

    if (url.pathname.match(/^\/api\/ascents\/[\w-]+$/) && request.method === 'DELETE') {
      const me = await authUser();
      if (!me) return unauthorised();
      const ascentId = url.pathname.split('/')[3];
      const result = await sb('PATCH', `/ascents?id=eq.${encodeURIComponent(ascentId)}&user_id=eq.${me.id}`,
        { deleted_at: new Date().toISOString() }, { 'Prefer': 'return=minimal' });
      return json({ ok: result.ok });
    }

    if (url.pathname === '/api/ascents/all' && request.method === 'DELETE') {
      const me = await authUser();
      if (!me) return unauthorised();
      // Permanent, as the button says
      const result = await sb('DELETE', `/ascents?user_id=eq.${encodeURIComponent(me.id)}`, null, { 'Prefer': 'return=minimal' });
      return json({ ok: result.ok });
    }

    if (url.pathname.match(/^\/api\/ascents\/[\w-]+$/) && request.method === 'PATCH') {
      const me = await authUser();
      if (!me) return unauthorised();
      const ascentId = url.pathname.split('/')[3];
      const body = await request.json();
      const result = await sb('PATCH', `/ascents?id=eq.${encodeURIComponent(ascentId)}&user_id=eq.${me.id}`,
        { companions: body.companions, conditions: body.conditions, notes: body.notes });
      return json({ ok: result.ok });
    }

    // ── STRAVA PROXY ──

    if (url.pathname === '/api/activities') {
      const token = request.headers.get('Authorization')?.slice(7);
      if (!token) return json({ error: 'Unauthorised' }, 401);
      const page     = url.searchParams.get('page') || '1';
      const perPage  = url.searchParams.get('per_page') || '100';
      const after    = url.searchParams.get('after') || '';
      const afterParam = after ? `&after=${after}` : '';
      const res = await fetch(
        `https://www.strava.com/api/v3/athlete/activities?page=${page}&per_page=${perPage}${afterParam}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      return stravaPassThrough(res);
    }

    if (url.pathname.match(/^\/api\/activity\/\d+\/streams$/)) {
      const token = request.headers.get('Authorization')?.slice(7);
      if (!token) return json({ error: 'Unauthorised' }, 401);
      const activityId = url.pathname.split('/')[3];
      const res = await fetch(
        `https://www.strava.com/api/v3/activities/${activityId}/streams?keys=latlng&key_by_type=true`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      return stravaPassThrough(res);
    }

    // Leaderboard, friends, usernames and public profiles were removed in December 2026:
    // Strava's terms allow a user's Strava data to be shown only to that user.

    return new Response('Not found', { status: 404 });
  },
};

// ── Stripe webhook signature verification ──
// Cloudflare Workers don't have Node crypto — use Web Crypto API
async function verifyStripeSignature(payload, sigHeader, secret) {
  if (!sigHeader || !secret) return false;

  const parts = sigHeader.split(',').reduce((acc, part) => {
    const [k, v] = part.split('=');
    acc[k] = v;
    return acc;
  }, {});

  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature) return false;

  // Reject if >5 minutes old
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - parseInt(timestamp)) > 300) return false;

  const signedPayload = `${timestamp}.${payload}`;
  const encoder = new TextEncoder();

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );

  const sig = await crypto.subtle.sign('HMAC', key, encoder.encode(signedPayload));
  const computed = Array.from(new Uint8Array(sig))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');

  return computed === signature;
}
