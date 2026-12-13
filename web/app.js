const app = document.querySelector('#app');
const toastEl = document.querySelector('#toast');
const config = window.RIDE_CONFIG || {};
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
  trips: [],
  activity: { hostedTrips: [], riderRequests: [] },
  destination: 'all',
  timeWindow: 'all',
  page: 'board',
  modal: null,
  modalTrip: null,
  loading: false,
};

const tokenKey = 'wayhome.idToken';
const apiUrl = String(config.apiUrl || '').replace(/\/$/, '');
const region = config.region || 'ap-south-1';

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
  return Boolean(config.userPoolId && config.clientId && config.region && apiUrl);
}

function allowedEmail(email) {
  const domains = Array.isArray(config.emailDomains)
    ? config.emailDomains.map((item) => String(item).toLowerCase())
    : [];
  const domain = String(email).trim().toLowerCase().split('@').at(-1);
  return String(email).includes('@') && domains.includes(domain);
}

async function cognito(target, parameters) {
  if (!authReady()) throw new Error('The AWS deployment is not configured yet. Run deploy.ps1 to publish the app.');
  const response = await fetch(`https://cognito-idp.${region}.amazonaws.com/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-amz-json-1.1',
      'X-Amz-Target': `AWSCognitoIdentityProviderService.${target}`,
    },
    body: JSON.stringify({ ClientId: config.clientId, ...parameters }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const errorType = String(data.__type || data.code || '');
    const message = String(data.message || data.Message || 'Sign-in could not be completed.');
    if (errorType.includes('UsernameExistsException')) throw new Error('That email already has an account. Sign in instead.');
    if (errorType.includes('CodeMismatchException')) throw new Error('That confirmation code did not match. Check the latest email.');
    if (errorType.includes('NotAuthorizedException')) throw new Error('Email or password was not accepted.');
    if (errorType.includes('UserNotConfirmedException')) throw new Error('Confirm the email address first.');
    throw new Error(message.replace(/^.*?:\s*/, '').slice(0, 180));
  }
  return data;
}

async function api(path, options = {}) {
  if (!apiUrl) throw new Error('The AWS deployment is not configured yet. Run deploy.ps1 to publish the app.');
  const send = (token) => fetch(`${apiUrl}${path}`, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: token } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
  let response = await send(sessionStorage.getItem(tokenKey));
  if (response.status === 401 && sessionStorage.getItem('wayhome.refreshToken')) {
    try {
      const refreshed = await cognito('InitiateAuth', {
        AuthFlow: 'REFRESH_TOKEN_AUTH',
        AuthParameters: { REFRESH_TOKEN: sessionStorage.getItem('wayhome.refreshToken') },
      });
      const nextToken = refreshed.AuthenticationResult?.IdToken;
      if (nextToken) {
        sessionStorage.setItem(tokenKey, nextToken);
        state.user = decodeToken(nextToken);
        response = await send(nextToken);
      }
    } catch { /* Fall through to the session-expired handling below. */ }
  }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem('wayhome.refreshToken');
    state.user = null;
    state.message = 'Your sign-in expired. Please sign in again.';
    render();
  }
  if (!response.ok) throw new Error(data.message || 'That request could not be completed.');
  return data;
}

function setSession(result) {
  const idToken = result.AuthenticationResult?.IdToken;
  if (!idToken) throw new Error('Sign-in did not return a session. Try again.');
  sessionStorage.setItem(tokenKey, idToken);
  if (result.AuthenticationResult.RefreshToken) sessionStorage.setItem('wayhome.refreshToken', result.AuthenticationResult.RefreshToken);
  state.user = decodeToken(idToken);
  state.page = 'board';
  state.message = '';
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
          <p class="auth-panel-intro">${isConfirm ? `Enter the code we sent to <strong>${escapeHtml(state.pendingEmail)}</strong>.` : 'Sign in with your campus email to see verified rides and request a seat.'}</p>
          ${!isConfirm ? `<div class="auth-tabs" role="tablist" aria-label="Account action">
            <button class="auth-tab" type="button" role="tab" aria-selected="${!signingUp}" data-action="auth-mode" data-mode="signin">Sign in</button>
            <button class="auth-tab" type="button" role="tab" aria-selected="${signingUp}" data-action="auth-mode" data-mode="signup">Create account</button>
          </div>` : ''}
          <form class="form-stack" data-form="${mode}">
            ${isConfirm ? `
              <div class="field"><label for="confirmation-code">Email confirmation code</label><input id="confirmation-code" name="code" autocomplete="one-time-code" inputmode="numeric" required maxlength="8" placeholder="Enter the code"></div>
              <div class="field"><label for="confirm-password">Your password</label><input id="confirm-password" name="password" type="password" autocomplete="new-password" required minlength="10" placeholder="The password you just created"></div>
              <button class="primary-button full-button" type="submit">Confirm email</button>
              <button class="quiet-button full-button" type="button" data-action="auth-mode" data-mode="signin">Back to sign in</button>
            ` : `
              ${signingUp ? `<div class="field"><label for="name">Your name</label><input id="name" name="name" autocomplete="name" required maxlength="80" placeholder="How people will recognize you"></div>` : ''}
              <div class="field"><label for="email">Campus email</label><input id="email" name="email" type="email" autocomplete="email" required placeholder="you@campus.edu" value="${escapeHtml(state.pendingEmail)}"></div>
              <div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="${signingUp ? 'new-password' : 'current-password'}" required minlength="10" placeholder="At least 10 characters"></div>
              ${signingUp ? `<div class="field-hint">Use a verified campus address and a password with a number and uppercase letter. We’ll email you a confirmation code.</div>` : ''}
              <button class="primary-button full-button" type="submit">${signingUp ? 'Create campus account' : 'Sign in to Wayhome'}</button>
            `}
            <p class="form-message" role="alert">${escapeHtml(state.message)}</p>
          </form>
          <p class="privacy-note"><strong>Campus verified.</strong> Pickup details are shared with confirmed ride participants. Wayhome never takes payment or tracks your live location.</p>
        </div>
      </section>
    </main>`;
}

function tripCard(trip, index) {
  const mine = trip.hostUserId === state.user?.sub;
  const request = state.activity.riderRequests.find((item) => item.tripId === trip.id);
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
      <div class="card-topline"><span class="route-tag">${mine ? 'Your ride' : 'Campus ride'}</span>${badge}</div>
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
      <div class="card-actions">${button}${mine && trip.status === 'OPEN' ? `<button class="quiet-button" type="button" data-action="cancel" data-trip-id="${escapeHtml(trip.id)}">Cancel ride</button>` : !mine && !request ? `<button class="quiet-button" type="button" data-action="report" data-trip-id="${escapeHtml(trip.id)}">Report</button>` : ''}</div>
      ${trip.note ? `<div class="match-strip"><span class="match-mark"></span><span>${escapeHtml(trip.note)}</span></div>` : `<div class="match-strip"><span class="match-mark"></span><span>${groupSize > 1 ? `${plural(groupSize, 'traveler')} on this departure` : 'Be the first to join this departure'}</span></div>`}
    </article>`;
}

function filteredTrips() {
  const now = Date.now();
  return state.trips.filter((trip) => {
    if (state.destination !== 'all' && trip.destination !== state.destination) return false;
    const diff = Date.parse(trip.departureAt) - now;
    if (state.timeWindow === '24h' && diff > 86400000) return false;
    if (state.timeWindow === '7d' && diff > 7 * 86400000) return false;
    return diff > 0;
  });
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
  return [...groups.values()].sort((a, b) => a.startAt - b.startAt);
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
          <h1>Same way home.<br>Better together.</h1>
          <p>See who’s heading to the same station or airport. Join a departure or start one from your campus pickup point.</p>
        </div>
        <div class="hero-stat"><span class="hero-stat-number">${trips.length}</span><span class="hero-stat-label">${trips.length === 1 ? 'ride open on your board' : 'rides open on your board'}${totalTravelers ? `<br>${totalTravelers} people on the way` : ''}</span></div>
      </section>
      <section class="board-tools" aria-label="Ride board tools">
        <div class="filter-row">
          <div class="field"><label for="filter-destination">Going to</label><select id="filter-destination" data-filter="destination"><option value="all">All destinations</option>${DESTINATIONS.map((destination) => `<option value="${escapeHtml(destination)}" ${state.destination === destination ? 'selected' : ''}>${escapeHtml(destination)}</option>`).join('')}</select></div>
          <div class="field"><label for="filter-time">Leaving</label><select id="filter-time" data-filter="timeWindow"><option value="all" ${state.timeWindow === 'all' ? 'selected' : ''}>Any time</option><option value="24h" ${state.timeWindow === '24h' ? 'selected' : ''}>Next 24 hours</option><option value="7d" ${state.timeWindow === '7d' ? 'selected' : ''}>Next 7 days</option></select></div>
        </div>
        <button class="primary-button" type="button" data-action="create-trip">+ Post a ride</button>
      </section>
      <div class="board-label"><h2>Departures from campus</h2><p>${trips.length ? `${trips.length} ${trips.length === 1 ? 'ride' : 'rides'} · grouped by destination and two-hour window` : 'New rides appear here as people post them'}</p></div>
      ${state.loading ? '<div class="loading-state">Finding campus departures…</div>' : trips.length ? groups.map((group) => {
        const firstCardIndex = trips.indexOf(group.trips[0]);
        const travelers = group.trips.reduce((sum, trip) => sum + (Number(trip.groupSize) || 1), 0);
        return `<section class="departure-group" aria-label="${escapeHtml(group.destination)}, ${escapeHtml(dateTime(group.date, 'date'))}, ${escapeHtml(timeWindowLabel(group.startAt, group.endAt))}">
          <header class="departure-group-head"><span class="group-route-mark" aria-hidden="true"></span><div><h3>${escapeHtml(group.destination)}</h3><p>${escapeHtml(dateTime(group.date, 'date'))} · ${escapeHtml(timeWindowLabel(group.startAt, group.endAt))}</p></div><span class="group-summary">${group.trips.length} ${group.trips.length === 1 ? 'departure' : 'departures'}<br>${travelers} ${travelers === 1 ? 'traveler' : 'travelers'}</span></header>
          <div class="trip-grid">${group.trips.map((trip, index) => tripCard(trip, firstCardIndex + index)).join('')}</div>
        </section>`;
      }).join('') : `<section class="empty-state"><h3>There’s room to start a route.</h3><p>No rides match these filters yet. Post the time you’re leaving and campus riders can join your departure.</p><button class="primary-button" type="button" data-action="create-trip">Post the first ride</button></section>`}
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
    return `<div class="modal-backdrop" data-action="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">Post a ride</h2><p>Start with a destination and a campus meeting point.</p></div><button class="modal-close" type="button" aria-label="Close" data-action="close-modal">×</button></div><form class="form-stack" data-form="create-trip"><div class="field"><label for="trip-destination">Destination</label><select id="trip-destination" name="destination" required>${DESTINATIONS.map((destination) => `<option value="${escapeHtml(destination)}">${escapeHtml(destination)}</option>`).join('')}</select></div><div class="field"><label for="departure-at">Departure from campus</label><input id="departure-at" name="departureAt" type="datetime-local" min="${min}" value="${initial}" required></div><div class="field"><label for="pickup-point">Campus pickup point</label><input id="pickup-point" name="pickupPoint" maxlength="80" placeholder="For example, Hostel 7 main entrance" required><span class="field-hint">Choose a public campus meeting spot. Don’t post your room or live location.</span></div><div class="field"><label for="seats-total">Seats available for riders</label><select id="seats-total" name="seatsTotal"><option value="1">1 seat</option><option value="2" selected>2 seats</option><option value="3">3 seats</option><option value="4">4 seats</option><option value="5">5 seats</option><option value="6">6 seats</option></select></div><div class="field"><label for="trip-note">A note for riders <span class="field-hint">(optional)</span></label><input id="trip-note" name="note" maxlength="200" placeholder="Luggage space, preferred meetup time…"></div><p class="form-message" role="alert"></p><div class="modal-actions"><button class="quiet-button" type="button" data-action="close-modal">Keep browsing</button><button class="primary-button" type="submit">Post this ride</button></div></form></section></div>`;
  }
  if (state.modal === 'join') {
    const trip = state.modalTrip;
    return `<div class="modal-backdrop" data-action="backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title"><div class="modal-head"><div><h2 id="modal-title">Request a seat</h2><p>${escapeHtml(trip.destination)} · ${escapeHtml(dateTime(trip.departureAt))}</p></div><button class="modal-close" type="button" aria-label="Close" data-action="close-modal">×</button></div><div class="match-strip"><span class="match-mark"></span><span>Meet at ${escapeHtml(trip.pickupPoint)}. Your pickup details stay with campus riders.</span></div><form class="form-stack" data-form="join-ride"><div class="field"><label for="request-note">Note for ${escapeHtml(trip.hostName || 'the host')} <span class="field-hint">(optional)</span></label><textarea id="request-note" name="note" maxlength="180" placeholder="Share anything useful about your timing or luggage."></textarea></div><p class="form-message" role="alert"></p><div class="modal-actions"><button class="quiet-button" type="button" data-action="close-modal">Cancel</button><button class="primary-button" type="submit">Send seat request</button></div></form></section></div>`;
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
    <header class="topbar">
      <div class="topbar-left"><a class="brand" href="#board" data-action="nav" data-page="board"><span class="brand-mark" aria-hidden="true">W</span><span>wayhome</span></a><nav class="nav-tabs" aria-label="Main navigation"><button class="nav-button" type="button" aria-current="${state.page === 'board' ? 'page' : 'false'}" data-action="nav" data-page="board">Departure board</button><button class="nav-button" type="button" aria-current="${state.page === 'rides' ? 'page' : 'false'}" data-action="nav" data-page="rides">My rides</button></nav></div>
      <div class="topbar-right"><div class="profile-chip"><span class="avatar" aria-hidden="true">${escapeHtml(initials(state.user?.name))}</span><span>${escapeHtml(state.user?.name || 'Campus rider')}</span></div><button class="quiet-button" type="button" data-action="signout">Sign out</button></div>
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
    const data = await api(`/trips/${encodeURIComponent(tripId)}/requests`);
    if (!document.querySelector('#request-list')) return;
    if (!data.requests.length) {
      container.innerHTML = '<div class="empty-state"><h3>No seat requests yet</h3><p>When a campus rider requests this departure, you can review it here.</p></div>';
      return;
    }
    container.innerHTML = data.requests.map((request) => `<article class="request-row"><div class="request-row-top"><strong>${escapeHtml(request.riderName)}</strong><span class="status-tag ${request.status === 'PENDING' ? 'pending' : ''}">${escapeHtml(request.status.toLowerCase())}</span></div>${request.note ? `<p>${escapeHtml(request.note)}</p>` : ''}${request.riderEmail ? `<p class="contact-reveal">Confirmed rider: ${escapeHtml(request.riderEmail)}</p>` : ''}${request.status === 'PENDING' ? `<div class="request-actions"><button class="primary-button" type="button" data-action="decide" data-trip-id="${escapeHtml(tripId)}" data-rider-id="${escapeHtml(request.riderId)}" data-status="CONFIRMED">Confirm seat</button><button class="quiet-button" type="button" data-action="decide" data-trip-id="${escapeHtml(tripId)}" data-rider-id="${escapeHtml(request.riderId)}" data-status="DECLINED">Decline</button></div>` : ''}</article>`).join('');
  } catch (error) {
    container.innerHTML = `<div class="empty-state"><h3>Requests couldn’t load</h3><p>${escapeHtml(error.message)}</p></div>`;
  }
}

async function refreshData() {
  if (!state.user) return;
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
  state.modal = name;
  state.modalTrip = trip;
  render();
  const dialog = document.querySelector('[role="dialog"]');
  dialog?.querySelector('input,select,textarea,button')?.focus();
}

function closeModal() {
  state.modal = null;
  state.modalTrip = null;
  render();
}

async function authenticate(mode, form) {
  const values = Object.fromEntries(new FormData(form).entries());
  state.message = '';
  if (mode === 'confirm') {
    try {
      await cognito('ConfirmSignUp', { Username: state.pendingEmail, ConfirmationCode: values.code.trim() });
      const result = await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: state.pendingEmail, PASSWORD: values.password || '' } });
      setSession(result);
      render();
      await refreshData();
    } catch (error) {
      state.message = error.message;
      render();
    }
    return;
  }
  const email = String(values.email || '').trim().toLowerCase();
  if (!allowedEmail(email)) {
    state.message = 'Use an approved campus email address.';
    render();
    return;
  }
  if (mode === 'signup') {
    try {
      const result = await cognito('SignUp', {
        Username: email,
        Password: values.password,
        UserAttributes: [{ Name: 'email', Value: email }, { Name: 'name', Value: String(values.name || '').trim() }],
      });
      state.pendingEmail = email;
      if (result.UserConfirmed) {
        const session = await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: values.password } });
        setSession(session);
        render();
        await refreshData();
      } else {
        state.authMode = 'confirm';
        state.message = '';
        render();
        document.querySelector('#confirmation-code')?.focus();
        showToast('Check your campus inbox for the confirmation code.');
      }
    } catch (error) {
      state.message = error.message;
      render();
    }
    return;
  }
  try {
    const result = await cognito('InitiateAuth', { AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: values.password } });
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
  if (action === 'auth-mode') {
    state.authMode = trigger.dataset.mode;
    state.message = '';
    return render();
  }
  if (action === 'nav') {
    state.page = trigger.dataset.page;
    if (state.page === 'board') {
      state.destination = 'all';
      state.timeWindow = 'all';
    }
    return render();
  }
  if (action === 'signout') {
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem('wayhome.refreshToken');
    state.user = null;
    state.trips = [];
    state.activity = { hostedTrips: [], riderRequests: [] };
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
    try {
      await api(`/trips/${encodeURIComponent(trigger.dataset.tripId)}/cancel`, { method: 'PATCH' });
      showToast('Ride cancelled.');
      await refreshData();
    } catch (error) { showToast(error.message, true); }
  }
  if (action === 'decide') {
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
  if (['signin', 'signup', 'confirm'].includes(kind)) {
    await authenticate(kind, form);
    return;
  }
  try {
    const values = Object.fromEntries(new FormData(form).entries());
    if (kind === 'create-trip') {
      await api('/trips', { method: 'POST', body: { ...values, departureAt: new Date(values.departureAt).toISOString(), seatsTotal: Number(values.seatsTotal) } });
      state.modal = null;
      state.modalTrip = null;
      showToast('Ride posted to the departure board.');
      await refreshData();
    } else if (kind === 'join-ride') {
      await api(`/trips/${encodeURIComponent(state.modalTrip.id)}/requests`, { method: 'POST', body: { note: values.note } });
      state.modal = null;
      state.modalTrip = null;
      showToast('Seat request sent to the host.');
      await refreshData();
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
  if (event.key === 'Escape' && state.modal) closeModal();
});

async function start() {
  const token = sessionStorage.getItem(tokenKey);
  const claims = token ? decodeToken(token) : null;
  if (claims && Number(claims.exp) * 1000 > Date.now()) {
    state.user = claims;
    render();
    await refreshData();
  } else {
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem('wayhome.refreshToken');
    render();
  }
}

start();
