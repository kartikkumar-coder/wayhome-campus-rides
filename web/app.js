const app = document.querySelector('#app');
const toastEl = document.querySelector('#toast');
const config = window.RIDE_CONFIG || {};
let installPromptEvent = null;
const DESTINATIONS = [
  'Bhubaneswar Railway Station',
  'Biju Patnaik Airport',
  'Cuttack Railway Station',
];
const state = {
  authMode: 'signin',
  message: '',
  pendingEmail: '',
  user: null,
  demo: false,
  canInstall: false,
  demoRequests: {},
  demoReports: [],
  trips: [],
  activity: { hostedTrips: [], riderRequests: [] },
  destination: 'all',
  timeWindow: 'all',
  matchDestination: DESTINATIONS[0],
  preferredDeparture: dateInputValue(new Date(Date.now() + 2 * 3600000)),
  matchFlexMinutes: '60',
  matchActive: false,
  page: 'board',
  modal: null,
  modalTrip: null,
  modalReturnTo: null,
  loading: false,
};

const tokenKey = 'wayhome.accessToken';
const refreshKey = 'wayhome.refreshToken';
const supabaseUrl = String(config.supabaseUrl || '').replace(/\/$/, '');
const supabaseKey = String(config.anonKey || '');

function escapeHtml(value = '') {
  return String(value).replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char]);
}

function decodeToken(token) {
  try {
    const payload = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(decodeURIComponent(escape(atob(payload))));
  } catch {
    return null;
  }
}

function showToast(message, isError = false) {
  toastEl.textContent = message;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.add('show');
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => toastEl.classList.remove('show'), 3400);
}

function authReady() {
  return Boolean(supabaseUrl && supabaseKey);
}

function allowedEmail(email) {
  const domains = Array.isArray(config.emailDomains)
    ? config.emailDomains.map((item) => String(item).trim().toLowerCase().replace(/^@/, ''))
    : [];
  const domain = String(email).trim().toLowerCase().split('@').at(-1);
  return String(email).includes('@') && domains.length > 0 && domains.includes(domain);
}

function normalizeUser(user, token = sessionStorage.getItem(tokenKey)) {
  const claims = token ? decodeToken(token) || {} : {};
  const source = user || {};
  const metadata = source.user_metadata || claims.user_metadata || {};
  const email = source.email || claims.email || '';
  const fallbackName = String(email).split('@')[0].replace(/[._-]+/g, ' ').trim();
  return {
    ...claims,
    sub: source.id || claims.sub,
    email,
    name: metadata.full_name || metadata.name || claims.name || fallbackName || 'Campus rider',
  };
}

function authError(data) {
  const code = String(data.error_code || data.code || '').toLowerCase();
  const message = String(data.msg || data.message || data.error_description || data.error || 'Sign-in could not be completed.');
  const lower = (code + ' ' + message).toLowerCase();
  if (lower.includes('invalid login credentials')) return 'Email or password was not accepted.';
  if (lower.includes('email not confirmed') || lower.includes('email_not_confirmed')) return 'Confirm your campus email with the link we sent, then sign in again.';
  if (lower.includes('otp') || lower.includes('token has expired') || lower.includes('invalid token')) return 'That confirmation link has expired. Request a new confirmation email and try again.';
  if (lower.includes('weak password')) return 'Choose a password with at least 10 characters, a number, and an uppercase letter.';
  if (lower.includes('campus email domain') || lower.includes('approved campus')) return 'Continue with a verified @kiit.ac.in Google account.';
  if (lower.includes('already registered') || lower.includes('user already exists')) return 'That email may already have an account. Try signing in.';
  return message.replace(/^.*?:\s*/, '').slice(0, 220);
}

async function authRequest(path, body = null, method = 'POST', token = '') {
  if (!authReady()) throw new Error('Live accounts are not configured yet. Use the sample board or complete the Supabase setup in the repository README.');
  const response = await fetch(supabaseUrl + '/auth/v1/' + path, {
    method,
    headers: {
      apikey: supabaseKey,
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(authError(data));
  return data;
}

function setSession(result) {
  if (!result.access_token) throw new Error('Sign-in did not return a session. Try again.');
  sessionStorage.setItem(tokenKey, result.access_token);
  sessionStorage.removeItem(refreshKey);
  if (result.refresh_token) sessionStorage.setItem(refreshKey, result.refresh_token);
  state.user = normalizeUser(result.user, result.access_token);
  state.demo = false;
  state.page = 'board';
  state.message = '';
}

function clearSession() {
  sessionStorage.removeItem(tokenKey);
  sessionStorage.removeItem(refreshKey);
  sessionStorage.removeItem('wayhome.idToken');
  state.user = null;
}

async function refreshAuthSession() {
  const refreshToken = sessionStorage.getItem(refreshKey);
  if (!refreshToken) throw new Error('Your sign-in expired. Please sign in again.');
  const result = await authRequest('token?grant_type=refresh_token', { refresh_token: refreshToken });
  setSession(result);
  return result.access_token;
}

function apiRequest(path, options = {}) {
  const url = new URL(path, 'https://wayhome.invalid');
  const method = options.method || 'GET';
  const body = options.body || {};
  const requestPath = url.pathname;
  const tripRequests = requestPath.match(/^\/trips\/([^/]+)\/requests(?:\/([^/]+))?$/);
  if (requestPath === '/trips' && method === 'GET') {
    return { functionName: 'get_board', args: { p_destination: url.searchParams.get('destination') || null } };
  }
  if (requestPath === '/trips' && method === 'POST') {
    return { functionName: 'create_trip', args: { p_payload: body } };
  }
  if (requestPath === '/me' && method === 'GET') {
    return { functionName: 'get_me', args: {} };
  }
  if (tripRequests && method === 'GET' && !tripRequests[2]) {
    return { functionName: 'get_trip_requests', args: { p_trip_id: decodeURIComponent(tripRequests[1]) } };
  }
  if (tripRequests && method === 'POST' && !tripRequests[2]) {
    return { functionName: 'request_seat', args: { p_trip_id: decodeURIComponent(tripRequests[1]), p_payload: body } };
  }
  if (tripRequests && method === 'PATCH' && tripRequests[2]) {
    return {
      functionName: 'decide_request',
      args: {
        p_trip_id: decodeURIComponent(tripRequests[1]),
        p_rider_id: decodeURIComponent(tripRequests[2]),
        p_status: body.status,
      },
    };
  }
  const cancel = requestPath.match(/^\/trips\/([^/]+)\/cancel$/);
  if (cancel && method === 'PATCH') {
    return { functionName: 'cancel_trip', args: { p_trip_id: decodeURIComponent(cancel[1]) } };
  }
  if (requestPath === '/reports' && method === 'POST') {
    return { functionName: 'report_ride', args: { p_payload: body } };
  }
  throw new Error('This Wayhome action is not supported.');
}

async function api(path, options = {}) {
  if (!authReady()) throw new Error('Live rides are not configured yet. Complete the Supabase setup in the repository README.');
  const request = apiRequest(path, options);
  const send = (token) => fetch(supabaseUrl + '/rest/v1/rpc/' + request.functionName, {
    method: 'POST',
    headers: {
      apikey: supabaseKey,
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(request.args),
  });
  let token = sessionStorage.getItem(tokenKey);
  let response = await send(token);
  if (response.status === 401 && sessionStorage.getItem(refreshKey)) {
    try {
      token = await refreshAuthSession();
      response = await send(token);
    } catch {
      clearSession();
      state.message = 'Your sign-in expired. Please sign in again.';
      render();
      throw new Error(state.message);
    }
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    clearSession();
    state.message = 'Your sign-in expired. Please sign in again.';
    render();
  }
  if (!response.ok) throw new Error(data.message || data.msg || 'That request could not be completed.');
  return data;
}

function dateTime(value, style = 'full') {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return 'Time to be confirmed';
  if (style === 'time') return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date);
  if (style === 'date') return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric' }).format(date);
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

function initials(name) {
  return String(name || 'Campus rider').trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() || '').join('');
}

function plural(number, singular, pluralForm = `${singular}s`) {
  return `${number} ${number === 1 ? singular : pluralForm}`;
}

function sampleTrips() {
  const departure = (minutesFromNow) => new Date(Date.now() + minutesFromNow * 60000).toISOString();
  return [
    {
      id: 'sample-host-ride', destination: DESTINATIONS[0], departureAt: departure(105),
      pickupPoint: 'Main Gate · north side', seatsTotal: 3, seatsAvailable: 2, groupSize: 2,
      hostUserId: 'sample-user', hostName: 'Maya Das', note: 'Two bags fit in the boot.', status: 'OPEN', pendingCount: 1,
    },
    {
      id: 'sample-airport-ride', destination: DESTINATIONS[1], departureAt: departure(145),
      pickupPoint: 'Hostel 7 entrance', seatsTotal: 2, seatsAvailable: 1, groupSize: 2,
      hostUserId: 'sample-host-2', hostName: 'Ishita Rao', note: 'Leaving after the 4 pm lecture.', status: 'OPEN',
    },
    {
      id: 'sample-station-ride', destination: DESTINATIONS[0], departureAt: departure(210),
      pickupPoint: 'Central library steps', seatsTotal: 3, seatsAvailable: 3, groupSize: 1,
      hostUserId: 'sample-host-3', hostName: 'Dev Behera', note: 'Flexible by about 20 minutes.', status: 'OPEN',
    },
    {
      id: 'sample-cuttack-ride', destination: DESTINATIONS[2], departureAt: departure(310),
      pickupPoint: 'Main Gate · north side', seatsTotal: 2, seatsAvailable: 2, groupSize: 1,
      hostUserId: 'sample-host-4', hostName: 'Kabir Mohanty', note: '', status: 'OPEN',
    },
  ];
}

function enterDemo() {
  state.demo = true;
  state.user = { sub: 'sample-user', name: 'Maya Das', email: 'maya@example.demo' };
  state.trips = sampleTrips();
  state.demoRequests = {
    'sample-host-ride': [{
      tripId: 'sample-host-ride', riderId: 'sample-rider', riderName: 'Arjun Patnaik',
      riderEmail: 'arjun@example.demo', note: 'One backpack. I can meet at the north gate.',
      pickupConfirmed: true, status: 'PENDING', createdAt: new Date().toISOString(),
    }],
  };
  state.demoReports = [];
  state.activity = {
    hostedTrips: [{ ...state.trips[0], pendingCount: 1 }],
    riderRequests: [],
  };
  state.page = 'board';
  state.destination = 'all';
  state.timeWindow = 'all';
  state.matchActive = false;
  state.message = '';
  render();
}

function authView() {
  const isConfirm = state.authMode === 'confirm';
  const signingUp = state.authMode === 'signup';
  const mode = isConfirm ? 'confirm' : signingUp ? 'signup' : 'signin';
  return `
    <main class="auth-shell">
      <section class="auth-story" aria-label="About Wayhome">
        <div class="brand"><span class="brand-mark" aria-hidden="true">W</span><span>wayhome</span></div>
        <div class="auth-copy">
          <div class="eyebrow">The campus departure board</div>
          <h1>Your trip home is better shared.</h1>
          <p>Find people leaving for the same station or airport. Split the ride, meet on campus, and head out together.</p>
        </div>
        <div class="wayfinding" aria-label="Example upcoming departures">
          <div class="wayfinding-head"><span>Term break routes</span><span>Sample board</span></div>
          <div class="way-row"><span class="way-time">16:20</span><span class="way-place">Bhubaneswar Railway Station</span><span class="way-status">3 seats</span></div>
          <div class="way-row"><span class="way-time">18:05</span><span class="way-place">Biju Patnaik Airport</span><span class="way-status">2 seats</span></div>
          <div class="way-row"><span class="way-time">19:10</span><span class="way-place">Cuttack Railway Station</span><span class="way-status">4 seats</span></div>
        </div>
        <div class="auth-foot">Campus email required · No payments · Your exact location stays private</div>
      </section>
      <section class="auth-panel-wrap">
        <div class="auth-panel">
          <div class="eyebrow">A smaller trip, together</div>
          <h2>${isConfirm ? 'Check your inbox' : signingUp ? 'Join the board' : 'Welcome back'}</h2>
          <p class="auth-panel-intro">${isConfirm ? `We sent a confirmation link to <strong>${escapeHtml(state.pendingEmail)}</strong>. You can also continue with your KIIT Google account below.` : 'Sign in with your KIIT Google account to see verified rides and request a seat.'}</p>
          ${!authReady() ? '<p class="field-hint">Live rides need a Supabase project. Use the sample board now, or follow the setup guide in the repository README.</p>' : !Array.isArray(config.emailDomains) || !config.emailDomains.length ? '<p class="field-hint">The campus email domain still needs to be configured in GitHub repository variables.</p>' : ''}
          ${!isConfirm ? `<div class="auth-tabs" role="group" aria-label="Account action">
            <button class="auth-tab" type="button" aria-pressed="${!signingUp}" data-action="auth-mode" data-mode="signin">Sign in</button>
            <button class="auth-tab" type="button" aria-pressed="${signingUp}" data-action="auth-mode" data-mode="signup">Create account</button>
          </div>` : ''}
          <${isConfirm ? 'div' : 'form'} class="form-stack"${isConfirm ? '' : ` data-form="${mode}"`}>
            <button class="primary-button full-button" type="button" data-action="google-signin">Continue with KIIT Google account</button>
            <div class="field-hint">Google verifies your campus account directly. Wayhome sends no sign-in email.</div>
            ${isConfirm ? `
              <div class="field-hint">Open the confirmation link in your email. It will return you to Wayhome and sign you in automatically.</div>
              <button class="primary-button full-button" type="button" data-action="resend-link">Resend confirmation email</button>
              <button class="quiet-button full-button" type="button" data-action="auth-mode" data-mode="signin">Back to sign in</button>
            ` : `
              ${signingUp ? `<div class="field"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" required maxlength="80" placeholder="How people will recognize you"></div>` : ''}
              <div class="field"><label for="email">Campus email</label><input id="email" name="email" type="email" autocomplete="email" required placeholder="you@campus.edu" value="${escapeHtml(state.pendingEmail)}"></div>
              <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="${signingUp ? 'new-password' : 'current-password'}" required minlength="10" placeholder="At least 10 characters"></div>
              ${signingUp ? `<div class="field-hint">Use a verified campus address and a password with a number and uppercase letter. We’ll email you a confirmation link.</div>` : ''}
              <button class="primary-button full-button" type="submit">${signingUp ? 'Create campus account' : 'Sign in to Wayhome'}</button>
            `}
            <p class="form-message" role="alert">${escapeHtml(state.message)}</p>
          </${isConfirm ? 'div' : 'form'}>
          <div class="demo-entry"><span class="demo-entry-rule" aria-hidden="true"></span><div><strong>Just looking around?</strong><span>Explore sample rides and try the matching flow.</span></div><button class="secondary-button full-button" type="button" data-action="demo">Explore the sample board</button><p>This preview uses sample data. Nothing is sent to real riders.</p></div>
          <p class="privacy-note"><strong>Campus verified.</strong> Pickup details are shared with confirmed ride participants. Wayhome never takes payment or tracks your live location.</p>
        </div>
      </section>
    </main>`;
}

function tripCard(trip, index) {
  const mine = trip.hostUserId === state.user?.sub;
  const request = state.activity.riderRequests.find((item) => item.tripId === trip.id);
  const timing = state.matchActive ? matchTiming(trip) : null;
  const featured = index === 0 ? ' featured' : '';
  const badge = request
    ? `<span class="status-tag ${request.requestStatus === 'PENDING' ? 'pending' : ''}">${request.requestStatus === 'CONFIRMED' ? 'Seat confirmed' : request.requestStatus === 'PENDING' ? 'Request sent' : 'Request declined'}</span>`
    : trip.status === 'FULL' || trip.seatsAvailable < 1 ? '<span class="status-tag">Ride full</span>' : '<span class="status-tag">Seats open</span>';
  const button = mine
    ? `<button class="quiet-button" type="button" data-action="manage" data-trip-id="${escapeHtml(trip.id)}">Requests${trip.pendingCount ? ` (${trip.pendingCount})` : ''}</button>`
    : request
      ? `<button class="quiet-button" type="button" disabled>${request.requestStatus === 'CONFIRMED' ? 'You’re going' : request.requestStatus === 'PENDING' ? 'Awaiting host' : 'Request closed'}</button>`
      : `<button class="primary-button" type="button" data-action="join" data-trip-id="${escapeHtml(trip.id)}">Request a seat</button>`;
  const groupSize = Math.max(1, Number(trip.groupSize) || 1);
  return `
    <article class="trip-card${featured}" data-trip-card="${escapeHtml(trip.id)}">
      <div class="card-topline"><span class="route-tag">${state.matchActive && index === 0 ? 'Closest match' : mine ? 'Your ride' : 'Campus ride'}</span>${badge}</div>
      <div class="card-main">
        <div class="time-block"><time class="departure-time">${escapeHtml(dateTime(trip.departureAt, 'time'))}</time><span class="departure-date">${escapeHtml(dateTime(trip.departureAt, 'date'))}</span></div>
        <div><h3 class="card-destination">${escapeHtml(trip.destination)}</h3><div class="card-muted">${groupSize > 1 ? `${groupSize} heading this way` : 'A ride is getting started'}</div></div>
      </div>
      <div class="pickup-line"><span class="pickup-dot"></span><span>Meet at ${escapeHtml(trip.pickupPoint)}</span></div>
      <div class="host-row">
        <span class="avatar" aria-hidden="true">${escapeHtml(initials(mine ? 'You' : trip.hostName))}</span>
        <span><span class="host-name">${mine ? 'You’re hosting' : `With ${escapeHtml(trip.hostName || 'a campus rider')}`}<br><span class="verified">✓ campus verified</span></span></span>
        <span class="host-spacer"></span>
        <span class="seat-block"><span class="seat-count">${escapeHtml(trip.seatsAvailable)}</span><span class="seat-label">${trip.seatsAvailable === 1 ? 'seat left' : 'seats left'}</span></span>
      </div>
      <div class="card-actions">${button}${mine && trip.status === 'OPEN' ? `<button class="quiet-button" type="button" data-action="cancel" data-trip-id="${escapeHtml(trip.id)}">Cancel ride</button>` : !mine ? `<button class="quiet-button" type="button" data-action="report" data-trip-id="${escapeHtml(trip.id)}">Report</button>` : ''}</div>
      ${timing ? `<div class="timing-fit${timing.inside ? ' in-window' : ' outside-window'}"><span class="timing-fit-mark" aria-hidden="true"></span><span>${timing.inside ? 'Within your time window' : 'Outside your window'} <strong>${escapeHtml(timing.label)}</strong></span></div>` : ''}
      ${trip.note ? `<div class="match-strip"><span class="match-mark"></span><span>${escapeHtml(trip.note)}</span></div>` : `<div class="match-strip"><span class="match-mark"></span><span>${groupSize > 1 ? `${plural(groupSize, 'traveler')} on this departure` : 'Be the first to join this departure'}</span></div>`}
    </article>`;
}

function filteredTrips() {
  const now = Date.now();
  return state.trips.filter((trip) => {
    if (trip.status !== 'OPEN' || Number(trip.seatsAvailable) < 1) return false;
    if (state.destination !== 'all' && trip.destination !== state.destination) return false;
    const departureAt = Date.parse(trip.departureAt);
    const diff = departureAt - now;
    if (state.matchActive) {
      const preferred = Date.parse(state.preferredDeparture);
      const flexibility = Number(state.matchFlexMinutes) || 60;
      if (!Number.isFinite(preferred) || !Number.isFinite(departureAt) || Math.abs(departureAt - preferred) > flexibility * 60000) return false;
    }
    if (state.timeWindow === '24h' && diff > 86400000) return false;
    if (state.timeWindow === '7d' && diff > 7 * 86400000) return false;
    return diff > 0;
  }).sort((a, b) => {
    if (state.matchActive) {
      const target = Date.parse(state.preferredDeparture);
      const delta = Math.abs(Date.parse(a.departureAt) - target) - Math.abs(Date.parse(b.departureAt) - target);
      if (delta) return delta;
      return Number(b.seatsAvailable) - Number(a.seatsAvailable);
    }
    return Date.parse(a.departureAt) - Date.parse(b.departureAt);
  });
}

function matchTiming(trip) {
  const minutes = Math.round((Date.parse(trip.departureAt) - Date.parse(state.preferredDeparture)) / 60000);
  const distance = Math.abs(minutes);
  const flex = Number(state.matchFlexMinutes) || 60;
  let distanceLabel;
  if (distance < 1) distanceLabel = 'at your preferred time';
  else if (distance < 60) distanceLabel = `${distance} min ${minutes < 0 ? 'before' : 'after'} your preferred time`;
  else {
    const hours = Math.floor(distance / 60);
    const mins = distance % 60;
    distanceLabel = `${hours}${mins ? `h ${mins}m` : 'h'} ${minutes < 0 ? 'before' : 'after'} your preferred time`;
  }
  return { inside: distance <= flex, label: distanceLabel };
}

function departureGroups(trips) {
  const groups = new Map();
  for (const trip of trips) {
    const departure = new Date(trip.departureAt);
    const windowStart = Math.floor(departure.getHours() / 2) * 2;
    const key = `${trip.destination}|${departure.getFullYear()}-${departure.getMonth()}-${departure.getDate()}|${windowStart}`;
    if (!groups.has(key)) {
      groups.set(key, {
        destination: trip.destination,
        date: new Date(departure.getFullYear(), departure.getMonth(), departure.getDate()),
        startAt: new Date(departure.getFullYear(), departure.getMonth(), departure.getDate(), windowStart),
        endAt: new Date(departure.getFullYear(), departure.getMonth(), departure.getDate(), windowStart + 2),
        trips: [],
      });
    }
    groups.get(key).trips.push(trip);
  }
  return [...groups.values()].sort((a, b) => {
    if (state.matchActive) {
      const target = Date.parse(state.preferredDeparture);
      return Math.abs(Date.parse(a.trips[0].departureAt) - target) - Math.abs(Date.parse(b.trips[0].departureAt) - target);
    }
    return a.startAt - b.startAt;
  });
}

function timeWindowLabel(startAt, endAt) {
  const format = new Intl.DateTimeFormat(undefined, { hour: 'numeric' });
  return `${format.format(startAt)}–${format.format(endAt)}`;
}

function boardView() {
  const trips = filteredTrips();
  const groups = departureGroups(trips);
  const totalTravelers = trips.reduce((sum, trip) => sum + (Number(trip.groupSize) || 1), 0);
  const firstName = String(state.user?.name || 'there').split(' ')[0];
  return `
    <main class="page-wrap">
      <section class="board-hero">
        <div>
          <div class="eyebrow">Term break · campus departures</div>
          <h1>Leave together.<br>Arrive with a plan.</h1>
          <p>Find a campus ride to your station or airport. Wayhome puts the closest route and departure times first.</p>
        </div>
        <div class="hero-stat"><span class="hero-stat-number">${trips.length}</span><span class="hero-stat-label">${trips.length === 1 ? 'ride open on your board' : 'rides open on your board'}${totalTravelers ? `<br>${totalTravelers} people on the way` : ''}</span></div>
      </section>
      <form class="match-finder" data-form="match-search">
        <div class="match-finder-copy"><span class="match-finder-icon" aria-hidden="true">↗</span><div><h2>Find your closest ride</h2><p>Choose where you’re going and when you’d like to leave.</p></div></div>
        <div class="match-finder-fields">
          <div class="field"><label for="match-destination">Your destination</label><select id="match-destination" name="destination" required>${DESTINATIONS.map((destination) => `<option value="${escapeHtml(destination)}" ${state.matchDestination === destination ? 'selected' : ''}>${escapeHtml(destination)}</option>`).join('')}</select></div>
          <div class="field"><label for="match-departure">Leave around</label><input id="match-departure" name="preferredDeparture" type="datetime-local" value="${escapeHtml(state.preferredDeparture)}" required></div>
          <div class="field"><label for="match-flex">I can be flexible by</label><select id="match-flex" name="flexMinutes"><option value="60" ${state.matchFlexMinutes === '60' ? 'selected' : ''}>1 hour</option><option value="120" ${state.matchFlexMinutes === '120' ? 'selected' : ''}>2 hours</option><option value="240" ${state.matchFlexMinutes === '240' ? 'selected' : ''}>4 hours</option></select></div>
          <button class="primary-button match-submit" type="submit">Find matching rides</button>
        </div>
        ${state.matchActive ? `<div class="match-finder-foot"><p role="status">Showing ${trips.length} route ${trips.length === 1 ? 'option' : 'options'}, sorted by departure time fit. Times are local to you.</p><button class="text-button" type="button" data-action="clear-match">Show all departures</button></div>` : `<div class="match-finder-foot"><p>Matches use your destination and selected time window. Your location is never tracked.</p><span class="privacy-pill"><span aria-hidden="true">✓</span> Campus verified</span></div>`}
      </form>
      <section class="board-tools" aria-label="Ride board tools">
        <div class="filter-row">
          <div class="field"><label for="filter-time">Leaving</label><select id="filter-time" data-filter="timeWindow"><option value="all" ${state.timeWindow === 'all' ? 'selected' : ''}>Any time</option><option value="24h" ${state.timeWindow === '24h' ? 'selected' : ''}>Next 24 hours</option><option value="7d" ${state.timeWindow === '7d' ? 'selected' : ''}>Next 7 days</option></select></div>
        </div>
        <button class="secondary-button" type="button" data-action="create-trip">Post a ride</button>
      </section>
      <div class="board-label"><h2>${state.matchActive ? 'Closest shared departures' : 'Departures from campus'}</h2><p>${trips.length ? `${trips.length} ${trips.length === 1 ? 'ride' : 'rides'}${state.matchActive ? ' · ranked by time fit' : ' · grouped by route and time'}` : 'New rides appear here as people post them'}</p></div>
      ${state.loading ? '<div class="loading-state" role="status">Finding campus departures…</div>' : trips.length ? groups.map((group) => {
        const firstCardIndex = trips.indexOf(group.trips[0]);
        const travelers = group.trips.reduce((sum, trip) => sum + (Number(trip.groupSize) || 1), 0);
        return `<section class="departure-group" aria-label="${escapeHtml(group.destination)}, ${escapeHtml(dateTime(group.date, 'date'))}, ${escapeHtml(timeWindowLabel(group.startAt, group.endAt))}">
          <header class="departure-group-head"><span class="group-route-mark" aria-hidden="true"></span><div><h3>${escapeHtml(group.destination)}</h3><p>${escapeHtml(dateTime(group.date, 'date'))} · ${escapeHtml(timeWindowLabel(group.startAt, group.endAt))}</p></div><span class="group-summary">${group.trips.length} ${group.trips.length === 1 ? 'departure' : 'departures'}<br>${travelers} ${travelers === 1 ? 'traveler' : 'travelers'}</span></header>
          <div class="trip-grid">${group.trips.map((trip, index) => tripCard(trip, firstCardIndex + index)).join('')}</div>
        </section>`;
      }).join('') : `<section class="empty-state"><h3>${state.matchActive ? 'No rides in that time window yet' : 'There’s room to start a route.'}</h3><p>${state.matchActive ? 'Try widening your departure flexibility or clear the search to see all campus departures.' : 'No rides match these filters yet. Post the time you’re leaving and campus riders can join your departure.'}</p><button class="${state.matchActive ? 'quiet-button' : 'primary-button'}" type="button" data-action="${state.matchActive ? 'clear-match' : 'create-trip'}">${state.matchActive ? 'Show all departures' : 'Post the first ride'}</button></section>`}
    </main>`;
}

function myRidesView() {
  const { hostedTrips, riderRequests } = state.activity;
  const hostRows = hostedTrips.length ? hostedTrips.map((trip) => `
    <article class="activity-row">
      <time>${escapeHtml(dateTime(trip.departureAt, 'time'))}<br><span class="meta">${escapeHtml(dateTime(trip.departureAt, 'date'))}</span></time>
      <div><strong>${escapeHtml(trip.destination)}</strong><br><span class="meta">${escapeHtml(trip.pickupPoint)} · ${trip.pendingCount || 0} pending ${Number(trip.pendingCount) === 1 ? 'request' : 'requests'}</span></div>
      <div class="activity-actions"><button class="quiet-button" type="button" data-action="manage" data-trip-id="${escapeHtml(trip.id)}">Manage</button>${['OPEN', 'FULL'].includes(trip.status) ? `<button class="quiet-button" type="button" data-action="cancel" data-trip-id="${escapeHtml(trip.id)}">Cancel</button>` : `<span class="status-tag">${escapeHtml(trip.status.toLowerCase())}</span>`}</div>
    </article>`).join('') : '<div class="empty-state"><h3>No rides posted yet</h3><p>Post a departure and keep its seat requests in one place.</p><button class="primary-button" type="button" data-action="create-trip">Post a ride</button></div>';
  const riderRows = riderRequests.length ? riderRequests.map((request) => `
    <article class="activity-row">
      <time>${escapeHtml(dateTime(request.departureAt, 'time'))}<br><span class="meta">${escapeHtml(dateTime(request.departureAt, 'date'))}</span></time>
      <div><strong>${escapeHtml(request.destination)}</strong><br><span class="meta">${escapeHtml(request.pickupPoint)} · Host: ${escapeHtml(request.hostName || 'campus rider')}</span>${request.requestStatus === 'CONFIRMED' && request.hostEmail ? `<br><span class="contact-reveal">Host contact: ${escapeHtml(request.hostEmail)}</span>` : ''}</div>
      <span class="status-tag ${request.requestStatus === 'PENDING' && request.tripStatus !== 'CANCELLED' ? 'pending' : ''}">${request.tripStatus === 'CANCELLED' ? 'ride cancelled' : escapeHtml(request.requestStatus.toLowerCase())}</span>
    </article>`).join('') : '<div class="empty-state"><h3>No seat requests yet</h3><p>Request a seat on a departure and its status will show here.</p><button class="quiet-button" type="button" data-action="nav" data-page="board">Browse departures</button></div>';
  return `
    <main class="page-wrap">
      <section class="page-heading"><div><div class="eyebrow">Your departures</div><h1>My rides</h1><p>Keep the trips you’re hosting and the seats you’ve requested together.</p></div><button class="primary-button" type="button" data-action="create-trip">+ Post a ride</button></section>
      <section class="activity-section"><h2>Rides you’re hosting</h2><div class="activity-list">${hostRows}</div></section>
      <section class="activity-section"><h2>Seats you’ve requested</h2><div class="activity-list">${riderRows}</div></section>
    </main>`;
}

function dateInputValue(date) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function modalView() {
  if (!state.modal) return '';
  if (state.modal === 'create-trip') {
    const min = dateInputValue(new Date(Date.now() + 30 * 60000));
    const initial = dateInputValue(new Date(Date.now() + 24 * 3600000));
    return `<div class="modal-backdrop" data-action="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">Post a ride</h2><p>Start with a destination and a campus meeting point.</p></div><button class="modal-close" type="button" aria-label="Close" data-action="close-modal">×</button></div><form class="form-stack" data-form="create-trip"><div class="field"><label for="trip-destination">Destination</label><select id="trip-destination" name="destination" required>${DESTINATIONS.map((destination) => `<option value="${escapeHtml(destination)}">${escapeHtml(destination)}</option>`).join('')}</select></div><div class="field"><label for="departure-at">Departure from campus</label><input id="departure-at" name="departureAt" type="datetime-local" min="${min}" value="${initial}" required></div><div class="field"><label for="pickup-point">Campus pickup point</label><input id="pickup-point" name="pickupPoint" maxlength="80" placeholder="For example, Hostel 7 main entrance" required><span class="field-hint">Choose a public campus meeting spot. Don’t post your room or live location.</span></div><div class="field"><label for="seats-total">Seats available for riders</label><select id="seats-total" name="seatsTotal"><option value="1">1 seat</option><option value="2" selected>2 seats</option><option value="3">3 seats</option><option value="4">4 seats</option><option value="5">5 seats</option><option value="6">6 seats</option></select></div><div class="field"><label for="trip-note">A note for riders <span class="field-hint">(optional)</span></label><input id="trip-note" name="note" maxlength="200" placeholder="Luggage space, preferred meetup time…"></div><div class="contact-disclosure"><strong>Your email stays private unless you confirm a rider.</strong><span>If you confirm a seat request, the rider can see your campus email to coordinate.</span></div><label class="consent-field" for="share-contact-host"><input id="share-contact-host" name="shareContactWithRiders" type="checkbox" value="yes" required><span>I understand and agree to share my campus email with riders I confirm.</span></label><p class="form-message" role="alert"></p><div class="modal-actions"><button class="quiet-button" type="button" data-action="close-modal">Keep browsing</button><button class="primary-button" type="submit">Post this ride</button></div></form></section></div>`;
  }
  if (state.modal === 'join') {
    const trip = state.modalTrip;
    return `<div class="modal-backdrop" data-action="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">Request a seat</h2><p>${escapeHtml(trip.destination)} · ${escapeHtml(dateTime(trip.departureAt))}</p></div><button class="modal-close" type="button" aria-label="Close" data-action="close-modal">×</button></div><div class="match-strip"><span class="match-mark"></span><span>Meet at ${escapeHtml(trip.pickupPoint)}. Choose a public campus meetup spot.</span></div><form class="form-stack" data-form="join-ride"><label class="consent-field" for="confirm-pickup"><input id="confirm-pickup" name="confirmPickup" type="checkbox" value="yes" required><span>I can meet at this pickup point at the listed departure time.</span></label><div class="field"><label for="request-note">Note for ${escapeHtml(trip.hostName || 'the host')} <span class="field-hint">(optional)</span></label><textarea id="request-note" name="note" maxlength="180" placeholder="Share anything useful about your timing or luggage."></textarea></div><div class="contact-disclosure"><strong>Your email stays private until a seat is confirmed.</strong><span>If the host confirms, you and the host can see each other’s campus email to coordinate. It is never shown on the public board.</span></div><label class="consent-field" for="share-contact"><input id="share-contact" name="shareContact" type="checkbox" value="yes" required><span>I understand and agree to share my campus email if the host confirms my seat.</span></label><p class="form-message" role="alert"></p><div class="modal-actions"><button class="quiet-button" type="button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">Send seat request</button></div></form></section></div>`;
  }
  if (state.modal === 'report') {
    const trip = state.modalTrip;
    return `<div class="modal-backdrop" data-action="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">Report this ride</h2><p>Reports are stored for campus review. Share only what is useful.</p></div><button class="modal-close" type="button" aria-label="Close" data-action="close-modal">×</button></div><div class="match-strip"><span class="match-mark"></span><span>${escapeHtml(trip.destination)} · ${escapeHtml(dateTime(trip.departureAt))}</span></div><form class="form-stack" data-form="report-ride"><div class="field"><label for="report-reason">What happened?</label><select id="report-reason" name="reason" required><option value="">Choose a reason</option><option>Unsafe behavior</option><option>Misleading trip</option><option>Inappropriate content</option><option>Other</option></select></div><div class="field"><label for="report-details">Details <span class="field-hint">(optional)</span></label><textarea id="report-details" name="details" maxlength="500" placeholder="Add context that may help someone review this report."></textarea></div><p class="form-message" role="alert"></p><div class="modal-actions"><button class="quiet-button" type="button" data-action="close-modal">Cancel</button><button class="danger-button" type="submit">Send report</button></div></form></section></div>`;
  }
  if (state.modal === 'manage') {
    const trip = state.modalTrip;
    return `<div class="modal-backdrop" data-action="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">Seat requests</h2><p>${escapeHtml(trip.destination)} · ${escapeHtml(dateTime(trip.departureAt))}</p></div><button class="modal-close" type="button" aria-label="Close" data-action="close-modal">×</button></div><div id="request-list" class="request-list"><div class="loading-state">Loading requests…</div></div></section></div>`;
  }
  return '';
}

function appView() {
  const content = state.page === 'rides' ? myRidesView() : boardView();
  return `<div class="app-shell">
    ${state.demo ? `<aside class="demo-notice" role="status"><span class="demo-live-mark" aria-hidden="true"></span><span><strong>Preview mode</strong> Sample data only. No real rides or requests are being sent.</span><button class="text-button" type="button" data-action="exit-demo">Exit preview</button></aside>` : ''}
    <header class="topbar">
      <div class="topbar-left"><a class="brand" href="#board" data-action="nav" data-page="board"><span class="brand-mark" aria-hidden="true">W</span><span>wayhome</span></a><nav class="nav-tabs" aria-label="Main navigation"><button class="nav-button" type="button" aria-current="${state.page === 'board' ? 'page' : 'false'}" data-action="nav" data-page="board">Departure board</button><button class="nav-button" type="button" aria-current="${state.page === 'rides' ? 'page' : 'false'}" data-action="nav" data-page="rides">My rides</button></nav></div>
      <div class="topbar-right"><div class="profile-chip"><span class="avatar" aria-hidden="true">${escapeHtml(initials(state.user?.name))}</span><span>${escapeHtml(state.user?.name || 'Campus rider')}</span></div><button class="install-button" type="button" data-action="install-app" ${state.canInstall ? '' : 'hidden'}>Install Wayhome</button><button class="quiet-button" type="button" data-action="signout">${state.demo ? 'Exit preview' : 'Sign out'}</button></div>
    </header>
    ${content}
    ${modalView()}
  </div>`;
}

function render() {
  app.innerHTML = state.user ? appView() : authView();
  if (state.modal === 'manage' && state.modalTrip) loadRequests(state.modalTrip.id);
}

async function loadRequests(tripId) {
  const container = document.querySelector('#request-list');
  if (!container) return;
  try {
    const data = state.demo
      ? { requests: state.demoRequests[tripId] || [] }
      : await api(`/trips/${encodeURIComponent(tripId)}/requests`);
    if (!document.querySelector('#request-list')) return;
    if (!data.requests.length) {
      container.innerHTML = '<div class="empty-state"><h3>No seat requests yet</h3><p>When a campus rider requests this departure, you can review it here.</p></div>';
      return;
    }
    const trip = state.trips.find((item) => item.id === tripId) || state.activity.hostedTrips.find((item) => item.id === tripId);
    container.innerHTML = data.requests.map((request) => `<article class="request-row"><div class="request-row-top"><strong>${escapeHtml(request.riderName)}</strong><span class="status-tag ${request.status === 'PENDING' ? 'pending' : ''}">${escapeHtml(request.status.toLowerCase())}</span></div>${request.pickupConfirmed ? `<p class="pickup-confirmed">✓ Agreed to meet at ${escapeHtml(trip?.pickupPoint || 'the listed campus pickup point')}</p>` : ''}${request.note ? `<p>${escapeHtml(request.note)}</p>` : ''}${request.riderEmail ? `<p class="contact-reveal">Confirmed rider: ${escapeHtml(request.riderEmail)}</p>` : ''}${request.status === 'PENDING' ? `<div class="request-actions"><button class="primary-button" type="button" data-action="decide" data-trip-id="${escapeHtml(tripId)}" data-rider-id="${escapeHtml(request.riderId)}" data-status="CONFIRMED">Confirm seat</button><button class="quiet-button" type="button" data-action="decide" data-trip-id="${escapeHtml(tripId)}" data-rider-id="${escapeHtml(request.riderId)}" data-status="DECLINED">Decline</button></div>` : ''}</article>`).join('');
  } catch (error) {
    container.innerHTML = `<div class="empty-state"><h3>Requests couldn’t load</h3><p>${escapeHtml(error.message)}</p></div>`;
  }
}

async function refreshData() {
  if (!state.user) return;
  if (state.demo) {
    state.loading = false;
    render();
    return;
  }
  state.loading = true;
  render();
  try {
    const [board, activity] = await Promise.all([api('/trips'), api('/me')]);
    state.trips = board.trips || [];
    state.activity = { hostedTrips: activity.hostedTrips || [], riderRequests: activity.riderRequests || [] };
  } catch (error) {
    showToast(error.message, true);
  } finally {
    state.loading = false;
    render();
  }
}

function openModal(name, trip = null) {
  const active = document.activeElement;
  state.modalReturnTo = { action: active?.dataset.action, tripId: active?.dataset.tripId };
  state.modal = name;
  state.modalTrip = trip;
  render();
  const dialog = document.querySelector('[role="dialog"]');
  dialog?.querySelector('input,select,textarea,button')?.focus();
}

function closeModal() {
  const returnTo = state.modalReturnTo;
  state.modal = null;
  state.modalTrip = null;
  state.modalReturnTo = null;
  render();
  if (returnTo?.action) {
    const target = [...document.querySelectorAll('[data-action]')].find((item) => (
      item.dataset.action === returnTo.action && (!returnTo.tripId || item.dataset.tripId === returnTo.tripId)
    ));
    target?.focus();
  }
}

function beginCampusGoogleSignIn() {
  if (!authReady()) {
    state.message = 'Live accounts are not configured yet. Use the sample board or complete the Supabase setup in the repository README.';
    render();
    return;
  }
  if (!Array.isArray(config.emailDomains) || !config.emailDomains.length) {
    state.message = 'The campus email domain has not been configured yet.';
    render();
    return;
  }

  const redirectTo = window.location.origin + window.location.pathname + window.location.search;
  const authorizeUrl = new URL('/auth/v1/authorize', supabaseUrl);
  authorizeUrl.searchParams.set('provider', 'google');
  authorizeUrl.searchParams.set('redirect_to', redirectTo);
  window.location.assign(authorizeUrl.toString());
}

async function authenticate(mode, form) {
  const values = Object.fromEntries(new FormData(form).entries());
  state.message = '';
  const email = String(values.email || '').trim().toLowerCase();
  if (!authReady()) {
    state.message = 'Live accounts are not configured yet. Use the sample board or complete the Supabase setup in the repository README.';
    render();
    return;
  }
  if (!allowedEmail(email)) {
    state.message = config.emailDomains?.length
      ? 'Use an approved campus email address.'
      : 'The campus email domain has not been configured yet.';
    render();
    return;
  }

  if (mode === 'signup') {
    const password = String(values.password || '');
    if (password.length < 10 || !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
      state.message = 'Use at least 10 characters, including an uppercase letter and a number.';
      render();
      return;
    }
    try {
      const result = await authRequest('signup', {
        email,
        password,
        data: { full_name: String(values.name || '').trim() },
      });
      state.pendingEmail = email;
      if (result.access_token) {
        setSession(result);
        render();
        await refreshData();
      } else {
        state.authMode = 'confirm';
        state.message = '';
        render();
        showToast('Check your campus inbox for the confirmation link.');
      }
    } catch (error) {
      state.message = error.message;
      render();
    }
    return;
  }

  try {
    const result = await authRequest('token?grant_type=password', { email, password: values.password });
    setSession(result);
    render();
    await refreshData();
  } catch (error) {
    state.message = error.message;
    if (error.message.toLowerCase().includes('confirm')) {
      state.pendingEmail = email;
      state.authMode = 'confirm';
    }
    render();
  }
}
app.addEventListener('change', (event) => {
  if (event.target.matches('[data-filter="destination"]')) {
    state.destination = event.target.value;
    render();
  }
  if (event.target.matches('[data-filter="timeWindow"]')) {
    state.timeWindow = event.target.value;
    render();
  }
});

app.addEventListener('click', async (event) => {
  const trigger = event.target.closest('[data-action]');
  if (!trigger) return;
  const action = trigger.dataset.action;
  if (action === 'backdrop' && event.target === trigger) return closeModal();
  if (action === 'close-modal') return closeModal();
  if (action === 'google-signin') {
    trigger.disabled = true;
    trigger.textContent = 'Opening Google…';
    beginCampusGoogleSignIn();
    return;
  }
  if (action === 'auth-mode') {
    state.authMode = trigger.dataset.mode;
    state.message = '';
    return render();
  }
  if (action === 'resend-link') {
    if (!state.pendingEmail) return showToast('Enter your campus email first.', true);
    try {
      await authRequest('resend', { type: 'signup', email: state.pendingEmail });
      showToast('A new confirmation link was sent.');
    } catch (error) {
      showToast(error.message, true);
    }
    return;
  }
  if (action === 'demo') return enterDemo();
  if (action === 'exit-demo') {
    state.demo = false;
    state.user = null;
    state.trips = [];
    state.activity = { hostedTrips: [], riderRequests: [] };
    state.demoRequests = {};
    state.demoReports = [];
    state.page = 'board';
    state.authMode = 'signin';
    return render();
  }
  if (action === 'clear-match') {
    state.matchActive = false;
    state.destination = 'all';
    return render();
  }
  if (action === 'install-app') {
    if (!installPromptEvent) return;
    installPromptEvent.prompt();
    const { outcome } = await installPromptEvent.userChoice;
    installPromptEvent = null;
    state.canInstall = false;
    render();
    showToast(outcome === 'accepted' ? 'Wayhome added to your home screen.' : 'You can install Wayhome from your browser menu.');
    return;
  }
  if (action === 'nav') {
    state.page = trigger.dataset.page;
    if (state.page === 'board') {
      state.destination = 'all';
      state.timeWindow = 'all';
      state.matchActive = false;
    }
    return render();
  }
  if (action === 'signout') {
    if (!state.demo && authReady() && sessionStorage.getItem(tokenKey)) authRequest('logout', null, 'POST', sessionStorage.getItem(tokenKey)).catch(() => {});
    clearSession();
    state.user = null;
    state.demo = false;
    state.trips = [];
    state.activity = { hostedTrips: [], riderRequests: [] };
    state.demoRequests = {};
    state.demoReports = [];
    state.authMode = 'signin';
    state.message = '';
    return render();
  }
  if (action === 'create-trip') return openModal('create-trip');
  if (action === 'join') {
    const trip = state.trips.find((item) => item.id === trigger.dataset.tripId);
    if (trip) openModal('join', trip);
  }
  if (action === 'report') {
    const trip = state.trips.find((item) => item.id === trigger.dataset.tripId);
    if (trip) openModal('report', trip);
  }
  if (action === 'manage') {
    const trip = state.trips.find((item) => item.id === trigger.dataset.tripId) || state.activity.hostedTrips.find((item) => item.id === trigger.dataset.tripId);
    if (trip) openModal('manage', trip);
  }
  if (action === 'cancel') {
    if (!window.confirm('Cancel this ride? Riders will no longer be able to request a seat.')) return;
    if (state.demo) {
      const trip = state.trips.find((item) => item.id === trigger.dataset.tripId);
      if (trip) trip.status = 'CANCELLED';
      state.activity.hostedTrips = state.activity.hostedTrips.map((item) => item.id === trigger.dataset.tripId ? { ...item, status: 'CANCELLED' } : item);
      showToast('Sample ride cancelled in this preview.');
      return refreshData();
    }
    try {
      await api(`/trips/${encodeURIComponent(trigger.dataset.tripId)}/cancel`, { method: 'PATCH' });
      showToast('Ride cancelled.');
      await refreshData();
    } catch (error) { showToast(error.message, true); }
  }
  if (action === 'decide') {
    if (state.demo) {
      const request = (state.demoRequests[trigger.dataset.tripId] || []).find((item) => item.riderId === trigger.dataset.riderId);
      const trip = state.trips.find((item) => item.id === trigger.dataset.tripId);
      if (!request || !trip) return;
      request.status = trigger.dataset.status;
      if (request.status === 'CONFIRMED') {
        trip.seatsAvailable = Math.max(0, Number(trip.seatsAvailable) - 1);
        trip.groupSize = Number(trip.groupSize || 1) + 1;
        if (trip.seatsAvailable === 0) trip.status = 'FULL';
      }
      state.activity.hostedTrips = state.activity.hostedTrips.map((item) => item.id === trip.id
        ? { ...item, ...trip, pendingCount: Math.max(0, Number(item.pendingCount || 0) - 1) }
        : item);
      showToast(request.status === 'CONFIRMED' ? 'Sample seat confirmed. Contact is revealed in the preview.' : 'Sample request declined.');
      await refreshData();
      if (state.modal === 'manage' && state.modalTrip) loadRequests(state.modalTrip.id);
      return;
    }
    try {
      await api(`/trips/${encodeURIComponent(trigger.dataset.tripId)}/requests/${encodeURIComponent(trigger.dataset.riderId)}`, { method: 'PATCH', body: { status: trigger.dataset.status } });
      showToast(trigger.dataset.status === 'CONFIRMED' ? 'Seat confirmed. The rider can now see your contact.' : 'Request declined.');
      await refreshData();
      if (state.modal === 'manage' && state.modalTrip) loadRequests(state.modalTrip.id);
    } catch (error) { showToast(error.message, true); }
  }
});

app.addEventListener('submit', async (event) => {
  const form = event.target.closest('[data-form]');
  if (!form) return;
  event.preventDefault();
  const kind = form.dataset.form;
  const submitButton = form.querySelector('[type="submit"]');
  if (submitButton) { submitButton.disabled = true; submitButton.textContent = 'Working…'; }
  if (['signin', 'signup'].includes(kind)) {
    await authenticate(kind, form);
    return;
  }
  try {
    const values = Object.fromEntries(new FormData(form).entries());
    if (kind === 'match-search') {
      state.matchDestination = values.destination;
      state.preferredDeparture = values.preferredDeparture;
      state.matchFlexMinutes = values.flexMinutes;
      state.destination = values.destination;
      state.timeWindow = 'all';
      state.matchActive = true;
      render();
    } else if (kind === 'create-trip' && state.demo) {
      const trip = {
        id: `sample-${crypto.randomUUID()}`,
        destination: values.destination,
        departureAt: new Date(values.departureAt).toISOString(),
        pickupPoint: values.pickupPoint.trim(),
        seatsTotal: Number(values.seatsTotal),
        seatsAvailable: Number(values.seatsTotal),
        groupSize: 1,
        hostUserId: state.user.sub,
        hostName: state.user.name,
        note: values.note.trim(),
        status: 'OPEN',
        hostContactConsentAt: new Date().toISOString(),
      };
      state.trips.push(trip);
      state.activity.hostedTrips.unshift({ ...trip, pendingCount: 0 });
      state.destination = 'all';
      state.timeWindow = 'all';
      state.matchActive = false;
      state.modal = null;
      state.modalTrip = null;
      showToast('Sample ride added to this preview.');
      await refreshData();
    } else if (kind === 'create-trip') {
      await api('/trips', { method: 'POST', body: { ...values, departureAt: new Date(values.departureAt).toISOString(), seatsTotal: Number(values.seatsTotal), shareContactWithRiders: values.shareContactWithRiders === 'yes' } });
      state.modal = null;
      state.modalTrip = null;
      showToast('Ride posted to the departure board.');
      await refreshData();
    } else if (kind === 'join-ride' && state.demo) {
      const trip = state.modalTrip;
      const request = {
        tripId: trip.id,
        destination: trip.destination,
        departureAt: trip.departureAt,
        pickupPoint: trip.pickupPoint,
        hostName: trip.hostName,
        hostEmail: 'host@example.demo',
        requestStatus: 'PENDING',
        pickupConfirmed: true,
        note: values.note.trim(),
        contactConsentAt: new Date().toISOString(),
      };
      state.activity.riderRequests.unshift(request);
      state.modal = null;
      state.modalTrip = null;
      showToast('Sample seat request added to this preview.');
      await refreshData();
    } else if (kind === 'join-ride') {
      await api(`/trips/${encodeURIComponent(state.modalTrip.id)}/requests`, { method: 'POST', body: { note: values.note, shareContact: values.shareContact === 'yes', confirmPickup: values.confirmPickup === 'yes' } });
      state.modal = null;
      state.modalTrip = null;
      showToast('Seat request sent to the host.');
      await refreshData();
    } else if (kind === 'report-ride' && state.demo) {
      state.demoReports.push({ tripId: state.modalTrip.id, reason: values.reason, details: values.details.trim() });
      state.modal = null;
      state.modalTrip = null;
      showToast('Sample report recorded in this preview only.');
      render();
    } else if (kind === 'report-ride') {
      await api('/reports', { method: 'POST', body: { tripId: state.modalTrip.id, reason: values.reason, details: values.details } });
      state.modal = null;
      state.modalTrip = null;
      showToast('Report sent for review.');
      render();
    }
  } catch (error) {
    const message = form.querySelector('.form-message');
    if (message) message.textContent = error.message;
    if (submitButton) {
      submitButton.disabled = false;
      submitButton.textContent = kind === 'create-trip' ? 'Post this ride' : kind === 'join-ride' ? 'Send seat request' : kind === 'report-ride' ? 'Send report' : 'Try again';
    }
  }
});

document.addEventListener('keydown', (event) => {
  if (!state.modal) return;
  if (event.key === 'Escape') {
    event.preventDefault();
    closeModal();
    return;
  }
  if (event.key === 'Tab') {
    const dialog = document.querySelector('[role="dialog"]');
    const items = [...(dialog?.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])') || [])]
      .filter((item) => item.getAttribute('aria-hidden') !== 'true');
    if (!items.length) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items.at(-1);
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }
});

window.addEventListener('beforeinstallprompt', (event) => {
  event.preventDefault();
  installPromptEvent = event;
  state.canInstall = true;
  if (state.user) render();
});

window.addEventListener('appinstalled', () => {
  installPromptEvent = null;
  state.canInstall = false;
  if (state.user) render();
  showToast('Wayhome is ready from your home screen.');
});

if ('serviceWorker' in navigator && ['https:', 'http:'].includes(window.location.protocol)) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./service-worker.js').catch(() => {}));
}

function consumeAuthCallback() {
  if (!window.location.hash || window.location.hash.length < 2) return;
  const params = new URLSearchParams(window.location.hash.slice(1));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  const callbackError = params.get('error_description') || params.get('error');
  if (!accessToken && !callbackError) return;

  window.history.replaceState(null, document.title, window.location.pathname + window.location.search);
  if (accessToken) {
    setSession({ access_token: accessToken, refresh_token: refreshToken || '' });
  } else {
    state.message = authError({ message: callbackError });
  }
}

async function start() {
  consumeAuthCallback();
  const legacyToken = sessionStorage.getItem('wayhome.idToken');
  if (legacyToken) sessionStorage.removeItem('wayhome.idToken');
  if (!authReady()) {
    clearSession();
    render();
    return;
  }
  let token = sessionStorage.getItem(tokenKey);
  try {
    const claims = token ? decodeToken(token) : null;
    if (token && (!claims || Number(claims.exp) * 1000 <= Date.now())) token = await refreshAuthSession();
    if (token) {
      const user = await authRequest('user', null, 'GET', token);
      state.user = normalizeUser(user, token);
      render();
      await refreshData();
      return;
    }
  } catch {
    clearSession();
  }
  render();
}

start();
