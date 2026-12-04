const $app = document.getElementById('app');
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// Alle URLs sind relativ zu <base href>, damit die App auch unter einem Unterpfad läuft.
const BASE = new URL(document.baseURI).pathname;

const letter = (i) => LETTERS[i] ?? String(i + 1);
const esc = (value) =>
  String(value).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const tokenKey = (id) => `schulze:token:${id}`;
const getToken = (id) => localStorage.getItem(tokenKey(id));
const setToken = (id, token) => localStorage.setItem(tokenKey(id), token);
const clearToken = (id) => localStorage.removeItem(tokenKey(id));
const savedName = () => localStorage.getItem('schulze:name') ?? '';
const saveName = (name) => localStorage.setItem('schulze:name', name);

async function api(method, url, body, token) {
  const headers = {};
  if (body) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error ?? `Fehler ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- Routing ---------- */

let current = null;

function navigate(url) {
  history.pushState(null, '', url);
  route();
}

function route() {
  current?.events?.close();
  current = null;
  const relative = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : location.pathname.slice(1);
  const match = relative.match(/^s\/([A-Za-z0-9]+)\/?$/);
  if (match) openSession(match[1].toUpperCase());
  else renderHome();
  window.scrollTo(0, 0);
}

window.addEventListener('popstate', route);
document.addEventListener('click', (e) => {
  const link = e.target.closest('a[data-link]');
  if (!link || e.metaKey || e.ctrlKey || e.shiftKey) return;
  e.preventDefault();
  navigate(link.getAttribute('href'));
});

/* ---------- Startseite ---------- */

function optionRow(value = '') {
  return `<div class="option-row">
    <input name="option" maxlength="80" placeholder="Option" value="${esc(value)}" autocomplete="off" enterkeyhint="next">
    <button type="button" class="icon" data-action="remove-option" aria-label="Option entfernen">✕</button>
  </div>`;
}

function renderHome() {
  document.title = 'Schulze-Abstimmung';
  $app.innerHTML = `
    <section class="card intro">
      <h1>Gemeinsam entscheiden</h1>
      <p>Lege eine Abstimmung an, hol dein Team per QR-Code dazu und lasst alle die Optionen nach Vorliebe sortieren.
      Ausgewertet wird nach der <strong>Schulze-Methode</strong> – fair, auch wenn es viele Optionen gibt.</p>
    </section>
    <form class="card" data-form="create">
      <h2>Neue Abstimmung</h2>
      <label>Worum geht es?
        <input name="title" maxlength="120" required placeholder="z. B. Wohin geht der Teamausflug?" autocomplete="off">
      </label>
      <fieldset>
        <legend>Optionen</legend>
        <div id="options">${optionRow()}${optionRow()}${optionRow()}</div>
        <button type="button" class="secondary btn-small" data-action="add-option">+ Option hinzufügen</button>
      </fieldset>
      <label>Dein Name
        <input name="name" maxlength="40" required autocomplete="nickname" value="${esc(savedName())}">
      </label>
      <p class="error" data-error hidden></p>
      <button type="submit" class="primary">Abstimmung anlegen</button>
    </form>`;
}

function addOptionRow(focus = true) {
  const container = document.getElementById('options');
  if (container.children.length >= 20) return;
  container.insertAdjacentHTML('beforeend', optionRow());
  if (focus) container.lastElementChild.querySelector('input').focus();
}

$app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.name !== 'option') return;
  e.preventDefault();
  const row = e.target.closest('.option-row');
  const next = row.nextElementSibling?.querySelector('input');
  if (next) next.focus();
  else addOptionRow();
});

async function createSession(form) {
  const data = new FormData(form);
  const name = String(data.get('name')).trim();
  const { id, token } = await api('POST', 'api/sessions', {
    title: data.get('title'),
    options: data.getAll('option'),
    name,
  });
  saveName(name);
  setToken(id, token);
  navigate(`s/${id}`);
}

/* ---------- Abstimmung ---------- */

async function openSession(id) {
  current = { id, state: null, error: null, draft: null, dirty: false, busy: false, notice: null, seq: 0 };
  $app.innerHTML = '<p class="muted center">Lade …</p>';
  await refresh();
  if (!current || current.id !== id || !current.state) return;
  const events = new EventSource(`api/sessions/${id}/events`);
  events.addEventListener('update', () => refresh());
  current.events = events;
}

async function refresh() {
  const c = current;
  if (!c) return;
  const seq = ++c.seq;
  try {
    const token = getToken(c.id);
    const state = await api('GET', `api/sessions/${c.id}`, null, token);
    if (c !== current || seq !== c.seq) return;
    if (token && !state.me) clearToken(c.id);
    if (c.state && c.state.status !== state.status) c.notice = null;
    c.state = state;
    c.error = null;
  } catch (err) {
    if (c !== current || seq !== c.seq) return;
    c.error = err.message;
    if (err.status === 404) {
      c.state = null;
      c.events?.close();
    }
  }
  renderSession();
}

const toGroups = ({ order, ties }) => {
  const groups = [];
  order.forEach((option, k) => {
    if (k > 0 && ties[k - 1]) groups.at(-1).push(option);
    else groups.push([option]);
  });
  return groups;
};

const fromGroups = (groups) => {
  const order = groups.flat();
  const groupOf = groups.flatMap((g, gi) => g.map(() => gi));
  return { order, ties: order.slice(1).map((_, k) => groupOf[k] === groupOf[k + 1]) };
};

const sameDraft = (a, b) => JSON.stringify(a) === JSON.stringify(b);

const optionLabel = (s, i) =>
  `<span class="badge c${i % 8}">${letter(i)}</span><span class="option-name">${esc(s.options[i])}</span>`;

const formatBallot = (groups) => groups.map((g) => g.map(letter).join(' = ')).join(' &gt; ');

function renderSession() {
  const c = current;
  const s = c.state;
  if (!s) {
    $app.innerHTML = `<section class="card">
      <p class="error">${esc(c.error ?? 'Unbekannter Fehler.')}</p>
      <a href="./" data-link class="button secondary">Zur Startseite</a>
    </section>`;
    return;
  }
  document.title = `${s.title} – Schulze-Abstimmung`;

  if (s.status === 'voting' && s.me) {
    const saved = s.me.ballot ? fromGroups(s.me.ballot) : null;
    if (!c.draft) c.draft = saved ?? { order: s.options.map((_, i) => i), ties: s.options.slice(1).map(() => false) };
    else if (!c.dirty && saved && !sameDraft(saved, c.draft)) c.draft = saved;
  }

  const parts = [headerView(s)];
  if (c.notice) parts.push(`<p class="notice ${c.notice.type}" role="status">${esc(c.notice.text)}</p>`);
  if (c.error) parts.push(`<p class="notice error" role="alert">${esc(c.error)}</p>`);
  if (s.status === 'closed') parts.push(resultsView(s));
  else if (!s.me) parts.push(joinView(s));
  else if (s.status === 'lobby') parts.push(lobbyView(s));
  else parts.push(votingView(s, c));
  if (s.status !== 'closed') parts.push(inviteView(s));
  parts.push(participantsView(s));

  // Eingaben und aufgeklappte Bereiche über das Neu-Rendern hinweg erhalten
  const inputs = [...$app.querySelectorAll('input[name]')].map((el) => [el.name, el.value, el === document.activeElement]);
  const open = [...$app.querySelectorAll('details[data-key][open]')].map((el) => el.dataset.key);
  const closed = [...$app.querySelectorAll('details[data-key]:not([open])')].map((el) => el.dataset.key);

  $app.innerHTML = parts.join('');

  for (const [name, value, focused] of inputs) {
    const el = $app.querySelector(`input[name="${name}"]`);
    if (!el) continue;
    if (value) el.value = value;
    if (focused) el.focus();
  }
  for (const key of open) $app.querySelector(`details[data-key="${key}"]`)?.setAttribute('open', '');
  for (const key of closed) $app.querySelector(`details[data-key="${key}"]`)?.removeAttribute('open');
}

function headerView(s) {
  const label = { lobby: 'Warteraum', voting: 'Abstimmung läuft', closed: 'Beendet' }[s.status];
  return `<header class="card session-header">
    <span class="status status-${s.status}">${label}</span>
    <h1>${esc(s.title)}</h1>
    <p class="muted">Code <strong class="code">${esc(s.id)}</strong>${s.me ? ` · du bist <strong>${esc(s.me.name)}</strong>` : ''}</p>
  </header>`;
}

function optionsList(s) {
  return `<ul class="options">${s.options.map((_, i) => `<li>${optionLabel(s, i)}</li>`).join('')}</ul>`;
}

function joinView(s) {
  return `<form class="card" data-form="join">
    <h2>Mitmachen</h2>
    <p>${s.status === 'voting' ? 'Die Abstimmung läuft bereits – du kannst noch einsteigen.' : 'Tritt bei, um mit abzustimmen.'}</p>
    ${optionsList(s)}
    <label>Dein Name
      <input name="name" maxlength="40" required autocomplete="nickname" value="${esc(savedName())}">
    </label>
    <button type="submit" class="primary">Beitreten</button>
  </form>`;
}

function lobbyView(s) {
  const creator = s.participants.find((p) => p.isCreator);
  const count = s.participants.length;
  const action = s.me.isCreator
    ? `<p>Wenn alle da sind, starte die Abstimmung. Später Dazukommende können trotzdem noch mitmachen.</p>
       <button class="primary" data-action="start">Abstimmung starten (${count} ${count === 1 ? 'Person' : 'Personen'})</button>`
    : `<p class="waiting">Warte, bis ${esc(creator?.name ?? 'die Leitung')} die Abstimmung startet …</p>`;
  return `<section class="card">
    <h2>Zur Wahl stehen</h2>
    ${optionsList(s)}
    ${action}
  </section>`;
}

function votingView(s, c) {
  const { order, ties } = c.draft;
  let place = 1;
  const rows = order.map((option, k) => {
    if (k > 0 && !ties[k - 1]) place = k + 1;
    const gap = k < order.length - 1
      ? `<li class="gap"><button type="button" class="tie ${ties[k] ? 'on' : ''}" data-action="tie" data-gap="${k}" aria-pressed="${ties[k]}">
          ${ties[k] ? '= gleich gut wie' : '▼ lieber als'}</button></li>`
      : '';
    return `<li class="rank-item">
        <span class="place">${place}.</span>
        ${optionLabel(s, option)}
        <span class="moves">
          <button type="button" class="icon" data-action="up" data-pos="${k}" ${k === 0 ? 'disabled' : ''} aria-label="nach oben">▲</button>
          <button type="button" class="icon" data-action="down" data-pos="${k}" ${k === order.length - 1 ? 'disabled' : ''} aria-label="nach unten">▼</button>
        </span>
      </li>${gap}`;
  }).join('');

  const submitted = Boolean(s.me.ballot);
  const status = !submitted
    ? '<p class="muted">Du hast noch nicht abgestimmt.</p>'
    : c.dirty
      ? '<p class="muted">Du hast Änderungen, die noch nicht gespeichert sind.</p>'
      : '<p class="ok">✓ Deine Stimme ist gespeichert. Bis zum Ende kannst du sie noch ändern.</p>';

  const closeButton = s.me.isCreator
    ? `<section class="card">
        <h2>Leitung</h2>
        <p>${s.ballotCount} von ${s.participants.length} haben abgestimmt.</p>
        <button class="danger" data-action="close" ${s.ballotCount === 0 ? 'disabled' : ''}>Abstimmung beenden &amp; Ergebnis zeigen</button>
      </section>`
    : '';

  return `<section class="card">
      <h2>Deine Reihenfolge</h2>
      <p class="muted">Oben steht, was dir am liebsten ist. Mit ▲▼ sortieren; tippe zwischen zwei Optionen, um sie gleich gut zu bewerten.</p>
      <ol class="ranking">${rows}</ol>
      ${status}
      <div class="row">
        <button class="primary" data-action="submit-ballot" ${submitted && !c.dirty ? 'disabled' : ''} ${c.busy ? 'disabled' : ''}>
          ${submitted ? 'Stimme aktualisieren' : 'Stimme abgeben'}
        </button>
        ${submitted && c.dirty ? '<button class="secondary" data-action="reset-draft">Verwerfen</button>' : ''}
      </div>
      <p class="muted small">${s.ballotCount} von ${s.participants.length} haben abgestimmt.</p>
    </section>
    ${closeButton}`;
}

function inviteView(s) {
  const share = 'share' in navigator ? '<button class="secondary btn-small" data-action="share">Teilen …</button>' : '';
  const inner = `<div class="invite">
      <img class="qr" src="api/sessions/${esc(s.id)}/qr.svg" alt="QR-Code zum Beitreten" width="240" height="240">
      <a class="join-link" href="${esc(s.joinUrl)}">${esc(s.joinUrl)}</a>
      <div class="row center">
        <button class="secondary btn-small" data-action="copy-link">Link kopieren</button>
        ${share}
      </div>
    </div>`;
  const expanded = s.me?.isCreator && s.status === 'lobby';
  return `<details class="card" data-key="invite" ${expanded ? 'open' : ''}>
    <summary><h2>Andere einladen</h2></summary>
    ${inner}
  </details>`;
}

function participantsView(s) {
  const showVotes = s.status !== 'lobby';
  const items = s.participants.map((p) => `<li>
      <span>${esc(p.name)}${p.id === s.me?.id ? ' <span class="muted">(du)</span>' : ''}</span>
      <span class="tags">
        ${p.isCreator ? '<span class="tag">Leitung</span>' : ''}
        ${showVotes ? (p.voted ? '<span class="tag ok">✓ abgestimmt</span>' : '<span class="tag">offen</span>') : ''}
      </span>
    </li>`).join('');
  return `<section class="card">
    <h2>Dabei (${s.participants.length})</h2>
    <ul class="participants">${items}</ul>
  </section>`;
}

function matrixView(s, matrix) {
  const n = s.options.length;
  const head = `<tr><th></th>${s.options.map((_, j) => `<th><span class="badge c${j % 8}">${letter(j)}</span></th>`).join('')}</tr>`;
  const body = s.options.map((_, i) => {
    const cells = s.options.map((_, j) => {
      if (i === j) return '<td class="diag">–</td>';
      const cls = matrix[i][j] > matrix[j][i] ? 'win' : matrix[i][j] < matrix[j][i] ? 'lose' : 'even';
      return `<td class="${cls}">${matrix[i][j]}</td>`;
    }).join('');
    return `<tr><th><span class="badge c${i % 8}">${letter(i)}</span></th>${cells}</tr>`;
  }).join('');
  return `<div class="table-wrap"><table class="matrix n${Math.min(n, 12)}"><thead>${head}</thead><tbody>${body}</tbody></table></div>`;
}

function resultsView(s) {
  const r = s.result;
  if (r.ballotCount === 0) {
    return `<section class="card"><h2>Ergebnis</h2><p>Es wurden keine Stimmen abgegeben.</p></section>`;
  }

  const winners = r.winners.map((i) => `<div class="winner">${optionLabel(s, i)}</div>`).join('');
  let place = 1;
  const ranking = r.ranking.map((group) => {
    const row = `<li><span class="place">${place}.</span><span class="group">${group
      .map((i) => `<span class="ranked">${optionLabel(s, i)}</span>`)
      .join('')}</span></li>`;
    place += group.length;
    return row;
  }).join('');

  const ballots = r.ballots
    .map((b) => `<li><span class="count">${b.count}×</span><span class="ballot">${formatBallot(b.ranking)}</span></li>`)
    .join('');

  return `<section class="card result-hero">
      <h2>${r.winners.length === 1 ? 'Gewonnen hat' : 'Gleichstand an der Spitze'}</h2>
      ${winners}
      <p class="muted small">${r.ballotCount} von ${s.participants.length} Teilnehmenden haben abgestimmt.</p>
    </section>
    <section class="card">
      <h2>Gesamtreihenfolge</h2>
      <ol class="final-ranking">${ranking}</ol>
    </section>
    <section class="card">
      <h2>Direkte Vergleiche</h2>
      <p class="muted small">Jede Zelle zeigt, wie viele Personen die Option der <strong>Zeile</strong> der Option der
      <strong>Spalte</strong> vorziehen. Grün: Zeile gewinnt den Zweikampf, rot: verliert.</p>
      ${matrixView(s, r.d)}
    </section>
    <section class="card">
      <h2>Stärkste Pfade</h2>
      <p class="muted small">Stärke der besten Kette von gewonnenen Zweikämpfen von Zeile zu Spalte. Eine Option steht vor einer
      anderen, wenn ihr Pfad stärker ist als der in Gegenrichtung.</p>
      ${matrixView(s, r.p)}
    </section>
    <section class="card">
      <h2>Alle Stimmzettel (anonym)</h2>
      <ul class="ballots">${ballots}</ul>
      <p class="muted small">„&gt;“ heißt „lieber als“, „=“ heißt „gleich gut“.</p>
    </section>
    <details class="card" data-key="explain">
      <summary><h2>Wie funktioniert die Schulze-Methode?</h2></summary>
      <ol class="explain">
        <li>Für jedes Paar von Optionen wird gezählt, wie viele Personen die eine der anderen vorziehen (direkte Vergleiche).</li>
        <li>Gewinnt A gegen B, ist das ein „Schritt“ von A nach B mit der Stärke der Stimmen für A.</li>
        <li>Ein Pfad ist eine Kette solcher Schritte; seine Stärke ist die seines schwächsten Schritts.</li>
        <li>A landet vor B, wenn der stärkste Pfad von A nach B stärker ist als der von B nach A.</li>
      </ol>
      <p class="muted small">Gibt es eine Option, die jeden Zweikampf gewinnt (Condorcet-Sieger), gewinnt sie immer auch nach Schulze.</p>
    </details>
    <section class="card center">
      <a href="./" data-link class="button secondary">Neue Abstimmung anlegen</a>
    </section>`;
}

/* ---------- Aktionen ---------- */

function setNotice(type, text) {
  if (!current) return;
  current.notice = text ? { type, text } : null;
}

async function runAction(fn) {
  const c = current;
  if (!c || c.busy) return;
  c.busy = true;
  c.error = null;
  setNotice(null, null);
  try {
    await fn(c);
  } catch (err) {
    c.error = err.message;
  } finally {
    c.busy = false;
  }
  if (c === current) await refresh();
}

function moveItem(from, to) {
  const { order } = current.draft;
  [order[from], order[to]] = [order[to], order[from]];
  current.dirty = true;
  renderSession();
  const action = to < from ? 'up' : 'down';
  const button = $app.querySelector(`[data-action="${action}"][data-pos="${to}"]`);
  (button && !button.disabled ? button : $app.querySelector(`[data-pos="${to}"]:not([disabled])`))?.focus();
}

async function copyLink() {
  const url = current.state.joinUrl;
  try {
    await navigator.clipboard.writeText(url);
    setNotice('ok', 'Link kopiert.');
  } catch {
    setNotice('info', url);
  }
  renderSession();
}

$app.addEventListener('click', async (e) => {
  const button = e.target.closest('[data-action]');
  if (!button || button.disabled) return;
  const pos = Number(button.dataset.pos);

  switch (button.dataset.action) {
    case 'add-option':
      return addOptionRow();
    case 'remove-option': {
      const rows = document.getElementById('options');
      if (rows.children.length > 2) button.closest('.option-row').remove();
      else button.closest('.option-row').querySelector('input').value = '';
      return;
    }
    case 'up':
      return moveItem(pos, pos - 1);
    case 'down':
      return moveItem(pos, pos + 1);
    case 'tie': {
      const gap = Number(button.dataset.gap);
      current.draft.ties[gap] = !current.draft.ties[gap];
      current.dirty = true;
      renderSession();
      $app.querySelector(`[data-action="tie"][data-gap="${gap}"]`)?.focus();
      return;
    }
    case 'reset-draft':
      current.draft = fromGroups(current.state.me.ballot);
      current.dirty = false;
      return renderSession();
    case 'submit-ballot':
      return runAction(async (c) => {
        await api('POST', `api/sessions/${c.id}/ballot`, { ranking: toGroups(c.draft) }, getToken(c.id));
        c.dirty = false;
        setNotice('ok', 'Deine Stimme wurde gespeichert.');
      });
    case 'start':
      return runAction((c) => api('POST', `api/sessions/${c.id}/start`, {}, getToken(c.id)));
    case 'close': {
      const s = current.state;
      const missing = s.participants.length - s.ballotCount;
      const question = missing > 0
        ? `${missing} ${missing === 1 ? 'Person hat' : 'Personen haben'} noch nicht abgestimmt. Trotzdem beenden?`
        : 'Abstimmung beenden und Ergebnis für alle anzeigen?';
      if (!confirm(question)) return;
      return runAction((c) => api('POST', `api/sessions/${c.id}/close`, {}, getToken(c.id)));
    }
    case 'copy-link':
      return copyLink();
    case 'share':
      try {
        await navigator.share({ title: current.state.title, text: 'Stimm mit ab:', url: current.state.joinUrl });
      } catch {
        /* abgebrochen */
      }
      return;
  }
});

$app.addEventListener('submit', async (e) => {
  const form = e.target.closest('form[data-form]');
  if (!form) return;
  e.preventDefault();
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    if (form.dataset.form === 'create') {
      await createSession(form);
    } else if (form.dataset.form === 'join') {
      await runAction(async (c) => {
        const name = String(new FormData(form).get('name')).trim();
        const { token } = await api('POST', `api/sessions/${c.id}/join`, { name }, null);
        saveName(name);
        setToken(c.id, token);
      });
    }
  } catch (err) {
    const box = form.querySelector('[data-error]');
    if (box) {
      box.textContent = err.message;
      box.hidden = false;
    }
  } finally {
    submit.disabled = false;
  }
});

route();
