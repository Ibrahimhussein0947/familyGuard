'use strict';
// The session is kept for this browser tab only (it survives a reload; closing the tab ends it).
let token = null;
let role = null;
let view = 'health';
let page = 1;
let search = '';

const $ = (selector) => document.querySelector(selector);

/** Builds elements with textContent only, so data from the server can never run as HTML. */
function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value);
  }
  node.append(...children.map((c) => (c === null || c === undefined ? '-' : c)));
  return node;
}

async function api(path, body, method) {
  const res = await fetch(window.API_BASE + path, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { ...(body && { 'Content-Type': 'application/json' }), ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  }).catch(() => { throw new Error('Cannot reach the server'); });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token) { signOut('Your session ended. Sign in again.'); }
  if (!res.ok) throw new Error(res.status === 429 ? 'Too many tries. Wait a minute.' : [data.message].flat().join(', ') || `Error ${res.status}`);
  return data;
}

function signOut(message = '') {
  token = null;
  openMenu(false);
  $('#alarm').hidden = true;
  sessionStorage.removeItem('session');
  $('#content').replaceChildren();
  $('#panel').hidden = true;
  $('#login').hidden = false;
  $('#login .error').textContent = message;
}

const date = (value) => (value ? new Date(value).toLocaleString() : '-');

function table(headings, rows) {
  if (!rows.length) return el('p', { class: 'empty' }, 'Nothing to show.');
  return el('div', { class: 'scroll' }, el('table', {},
    el('thead', {}, el('tr', {}, ...headings.map((h) => el('th', {}, h)))),
    // data-label names each value when a narrow screen shows a row as a card
    el('tbody', {}, ...rows.map((cells) => el('tr', {}, ...cells.map((c, i) => el('td', { 'data-label': headings[i] }, c)))))));
}

/** Resolves to the typed reason (and chosen plan when a list is given), or null if cancelled. */
function ask(title, text, plans, answering = false) {
  const dialog = $('#confirm');
  const select = dialog.querySelector('select');
  dialog.querySelector('.plan').hidden = !plans;
  dialog.querySelector('.resolve').hidden = !answering;
  dialog.querySelector('.field').textContent = answering ? 'Your answer (the sender reads this)' : 'Reason (saved in the audit log)';
  const input = dialog.querySelector('textarea');
  input.maxLength = answering ? 1000 : 300;
  select.replaceChildren(...(plans || []).map((p) => el('option', { value: p.code }, p.name)));
  dialog.querySelector('h2').textContent = title;
  dialog.querySelector('p').textContent = text;
  dialog.querySelector('form').reset();
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close',
    () => resolve(dialog.returnValue === 'ok' ? { reason: input.value.trim(), planCode: select.value, resolve: dialog.querySelector('[name=resolve]').checked } : null), { once: true }));
}

function action(label, user, path, explanation) {
  return el('button', {
    onclick: async () => {
      const answer = await ask(`${label}: ${user.email}`, explanation);
      if (!answer || !answer.reason) return;
      const { reason } = answer;
      try {
        await api(`/admin/users/${user.id}/${path}`, { reason });
        await load();
        $('#message').textContent = `Done: ${label.toLowerCase()} for ${user.email}`;
      } catch (e) { $('#message').textContent = e.message; }
    },
  }, label);
}

function userActions(user) {
  if (user.role !== 'PARENT') return 'Staff account';
  const box = el('span', { class: 'actions' },
    action('Sign out', user, 'sign-out', 'Ends this person\'s sessions. An open app can keep working for up to 15 minutes.'));
  if (role === 'ADMIN') {
    box.append(user.status === 'SUSPENDED'
      ? action('Restore', user, 'restore', 'The person can sign in again.')
      : action('Suspend', user, 'suspend', 'They cannot sign in and stop getting phone alerts, except a child\'s SOS. Rules on the child\'s phone stay on.'));
  }
  return box;
}

function planButton(family) {
  return el('button', {
    onclick: async () => {
      try {
        const answer = await ask(`Change plan: ${family.name}`, 'No payment is taken. The plan changes at once.', await api('/plans'));
        if (!answer || !answer.reason) return;
        await api(`/admin/families/${family.id}/plan`, answer);
        await load();
        $('#message').textContent = `Plan changed for ${family.name}`;
      } catch (e) { $('#message').textContent = e.message; }
    },
  }, 'Change plan');
}

const hours = (ms) => `${Math.floor(ms / 3600000)} h ${Math.round((ms % 3600000) / 60000)} min`;

async function showReports(family) {
  $('#message').textContent = '';
  try {
    const children = await api(`/admin/families/${family.id}/children`);
    const child = el('select', {}, ...children.map((c) => el('option', { value: c.id }, c.displayName)));
    const kind = el('select', {}, el('option', { value: 'day' }, 'Day'), el('option', { value: 'weekly' }, 'Week'), el('option', { value: 'monthly' }, 'Month'));
    const day = el('input', { type: 'date' });
    day.value = new Date().toISOString().slice(0, 10);
    const output = el('div');
    const show = el('button', {
      onclick: async () => {
        try {
          const r = await api(`/admin/families/${family.id}/children/${child.value}/report?${new URLSearchParams({ kind: kind.value, date: day.value })}`);
          output.replaceChildren(
            el('h2', {}, `${r.childName}: ${r.from} to ${r.to}`),
            el('p', {}, `Total ${hours(r.totalMs)}. Daily average ${hours(r.dailyAverageMs)}. Days over the limit: ${r.deviceLimitDaysExceeded}.`),
            table(['App', 'Category', 'Time', 'Opened'], r.topApps.map((a) => [a.label, a.category, hours(a.ms), String(a.launches)])));
          $('#message').textContent = '';
        } catch (e) { $('#message').textContent = e.message; }
      },
    }, 'Show report');
    $('#search').hidden = true;
    $('#add').hidden = true;
    $('#pager').hidden = true;
    $('#content').replaceChildren(el('h2', {}, `Reports: ${family.name}`),
      el('p', {}, 'Allowed by the parent. Each view is saved in the audit log.'),
      el('div', { class: 'actions' }, child, kind, day, show), output);
  } catch (e) { $('#message').textContent = e.message; }
}

function familyActions(family) {
  const box = el('span', { class: 'actions' });
  if (role === 'ADMIN') box.append(planButton(family), paymentButton(family), el('button', { onclick: () => showControl(family) }, 'Who controls'));
  box.append(family.reportsOpenUntil
    ? el('button', { onclick: () => showReports(family) }, 'Reports')
    : el('span', {}, 'Reports: parent has not allowed'));
  box.append(family.helpOpenUntil
    ? el('button', { onclick: () => showHelp(family) }, 'Help with settings')
    : el('span', {}, 'Help: parent has not allowed'));
  return box;
}

/** Settings help, only while the parent has turned it on. Location, camera, calls and find-phone are not here at all. */
async function showHelp(family) {
  try {
    const overview = await api(`/admin/families/${family.id}/help`);
    const child = el('select', {}, ...overview.children.map((c) => el('option', { value: c.id }, c.displayName)));
    const output = el('div');
    const root = () => `/admin/families/${family.id}/help/children/${child.value}`;
    const reload = async () => {
      try {
        const s = await api(`${root()}/settings`);
        const dev = s.limits.find((l) => l.scope === 'DEVICE');
        output.replaceChildren(
          el('p', {}, `Daily limit: ${dev ? `${dev.weekdayMinutes} min on school days, ${dev.weekendMinutes} min at the weekend` : 'none'}. Other limits: ${s.limits.length - (dev ? 1 : 0)}. Bedtime and school rules: ${s.schedules.length}.`),
          el('p', {}, `Blocked apps: ${s.blockedApps.map((a) => a.packageName).join(', ') || 'none'}.`),
          el('p', {}, `Blocked websites by the parent: ${s.websiteRules.filter((w) => w.mode === 'BLOCK').length}.`));
        output.settings = s;
      } catch (e) { $('#message').textContent = e.message; }
    };
    const run = async (request, done) => {
      try { await request(); $('#message').textContent = done; await reload(); } catch (e) { $('#message').textContent = e.message; }
    };
    const limitButton = el('button', {
      onclick: async () => {
        const s = output.settings || (await api(`${root()}/settings`));
        const dev = s.limits.find((l) => l.scope === 'DEVICE');
        const v = await fill('Change daily limit', 'The parent will see this change and your reason.', [
          { name: 'weekday', label: 'Minutes on school days', type: 'number', value: dev ? dev.weekdayMinutes : 120 },
          { name: 'weekend', label: 'Minutes at the weekend', type: 'number', value: dev ? dev.weekendMinutes : 180 },
          { name: 'why', label: 'Why (the parent sees this)' },
        ]);
        if (!v) return;
        const limits = [...s.limits.filter((l) => l.scope !== 'DEVICE'), { scope: 'DEVICE', weekdayMinutes: v.weekday, weekendMinutes: v.weekend, enabled: true }];
        await run(() => api(`${root()}/limits`, { limits, why: v.why }, 'PUT'), 'Daily limit changed');
      },
    }, 'Change daily limit');
    const appButton = (block) => el('button', {
      onclick: async () => {
        const v = await fill(block ? 'Block an app' : 'Unblock an app', 'The parent will see this change and your reason.', [
          { name: 'packageName', label: 'App id (like com.example.game)' }, { name: 'why', label: 'Why (the parent sees this)' },
        ]);
        if (v) await run(() => api(`${root()}/apps/${block ? 'block' : 'unblock'}`, v), block ? 'App blocked' : 'App unblocked');
      },
    }, block ? 'Block app' : 'Unblock app');
    child.addEventListener('change', reload);
    $('#search').hidden = true;
    $('#add').hidden = true;
    $('#pager').hidden = true;
    $('#message').textContent = '';
    $('#content').replaceChildren(el('h2', {}, `Help with settings: ${family.name}`),
      el('p', {}, `The parent allowed this until ${date(overview.until)}. They can stop it any time and see every change you make. You cannot see location, camera, calls or messages.`),
      el('div', { class: 'actions' }, child, limitButton, appButton(true), appButton(false)), output);
    await reload();
  } catch (e) { $('#message').textContent = e.message; }
}

async function setDomain(domain, category) {
  const unblock = category === 'NONE';
  const answer = await ask(`${unblock ? 'Unblock' : 'Block'}: ${domain}`, unblock
    ? 'Phones with internet protection stop blocking it at their next update.'
    : 'Every child with this category switched on will be blocked from it.');
  if (!answer || !answer.reason) return;
  try {
    await api('/admin/domains', { domain, category, reason: answer.reason });
    await load();
    $('#message').textContent = `Done: ${unblock ? 'unblocked' : 'blocked'} ${domain}`;
  } catch (e) { $('#message').textContent = e.message; }
}

function answerButton(complaint) {
  return el('button', {
    onclick: async () => {
      const answer = await ask(`Answer ${complaint.from}`, complaint.message, null, true);
      if (!answer || !answer.reason) return;
      try {
        await api(`/admin/complaints/${complaint.id}/answer`, { reply: answer.reason, resolve: answer.resolve });
        await load();
        $('#message').textContent = answer.resolve ? 'Answered and solved' : 'Answered';
        checkAlarm();
      } catch (e) { $('#message').textContent = e.message; }
    },
  }, 'Answer');
}

/** A small form in a dialog. Resolves to the values, or null if cancelled. */
function fill(title, text, fields) {
  const inputs = fields.map((f) => {
    let input;
    if (f.options) input = el('select', { name: f.name }, ...f.options.map(([value, label]) => el('option', { value }, label)));
    else if (f.multiline) { input = el('textarea', { name: f.name, rows: String(f.rows || 12) }); input.required = !f.optional; input.value = f.value || ''; }
    else input = el('input', { name: f.name, type: f.type || 'text' });
    if (f.options && f.value !== undefined) input.value = String(f.value);
    if (f.type === 'file') {
      input.accept = f.accept; input.required = true; input.multiple = !!f.multiple;
      // files that were dropped on the page arrive already chosen
      if (f.value?.length) { const chosen = new DataTransfer(); for (const file of f.value) chosen.items.add(file); input.files = chosen.files; }
    }
    else if (f.type === 'checkbox') input.checked = f.value;
    else if (!f.options && !f.multiline) {
      input.required = !f.optional;
      if (f.type === 'number') { input.step = f.step || '1'; input.min = '0'; }
      if (f.value !== undefined) input.value = f.value;
    }
    return [f, input];
  });
  const cancel = el('button', { value: 'cancel' }, 'Cancel');
  cancel.formNoValidate = true;
  const form = el('form', { method: 'dialog' }, el('h2', {}, title), el('p', {}, text),
    ...inputs.map(([f, input]) => (f.type === 'checkbox' ? el('label', { class: 'check' }, input, f.label) : el('label', {}, f.label, input))),
    el('menu', {}, cancel, el('button', { value: 'ok' }, 'Save')));
  const dialog = el('dialog', {}, form);
  document.body.append(dialog);
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => {
    const ok = dialog.returnValue === 'ok';
    dialog.remove();
    const value = ([f, i]) => (f.type === 'file' ? (f.multiple ? [...i.files] : i.files[0]) : f.type === 'checkbox' ? i.checked : f.type === 'number' ? Number(i.value) : i.value.trim());
    resolve(ok ? Object.fromEntries(inputs.map((pair) => [pair[0].name, value(pair)])) : null);
  }, { once: true }));
}

/** Runs a change, reloads the list and says what happened. */
async function change(request, done) {
  try {
    await request();
    await load();
    $('#message').textContent = done;
  } catch (e) { $('#message').textContent = e.message; }
}

const money = (cents, currency) => `${(cents / 100).toFixed(2)} ${currency}`;

function paymentButton(family) {
  return el('button', {
    onclick: async () => {
      let plans;
      try { plans = (await api('/admin/plans')).filter((p) => p.active && p.priceCents > 0); } catch (e) { $('#message').textContent = e.message; return; }
      const values = await fill(`Record payment: ${family.name}`, 'Enter a payment you already received. No money is charged from here.', [
        { name: 'planCode', label: 'Plan', options: plans.map((p) => [p.code, `${p.name}: ${money(p.priceCents, p.currency)} a month`]) },
        { name: 'months', label: 'Months paid', type: 'number', value: 1 },
        { name: 'amount', label: 'Amount received', type: 'number', step: '0.01' },
        { name: 'method', label: 'Paid by', options: [['MOBILE_MONEY', 'Mobile money'], ['BANK', 'Bank'], ['CASH', 'Cash'], ['CARD', 'Card'], ['OTHER', 'Other']] },
        { name: 'reference', label: 'Receipt or transaction number' },
      ]);
      if (values) await change(() => api(`/admin/families/${family.id}/payments`, values), `Payment saved for ${family.name}`);
    },
  }, 'Record payment');
}

// ── paying by bank or Telebirr: staff set the accounts, parents send a receipt, staff check it ──
const METHOD_KINDS = [['TELEBIRR', 'Telebirr'], ['CBE', 'Commercial Bank of Ethiopia (CBE)'], ['BANK', 'Another bank'], ['OTHER', 'Other']];

async function editMethod(m) {
  const values = await fill(m ? 'Edit payment method' : 'Add payment method', 'Parents see this and send money to it, so check the number twice.', [
    { name: 'kind', label: 'Kind', options: METHOD_KINDS, value: m?.kind || 'TELEBIRR' },
    { name: 'name', label: 'Name parents see (for example CBE or Telebirr)', value: m?.name },
    { name: 'accountName', label: 'Account holder name', value: m?.accountName },
    { name: 'accountNumber', label: 'Account or phone number', value: m?.accountNumber },
    { name: 'instructions', label: 'Extra instructions', multiline: true, rows: 2, optional: true, value: m?.instructions || '' },
    { name: 'active', label: 'Shown to parents', type: 'checkbox', value: m ? m.active : true },
  ]);
  if (values) await change(() => api('/admin/payment-methods', m ? { id: m.id, ...values } : values), 'Payment method saved');
}

const methodsTable = (methods) => table(['Name', 'Account holder', 'Number', 'Shown', 'Actions'],
  methods.map((m) => [m.name, m.accountName, m.accountNumber, m.active ? 'Yes' : 'No', el('button', { onclick: () => editMethod(m) }, 'Edit')]));

/** The receipt is fetched with the staff token, so it is opened from memory and never from a public address. */
async function showReceipt(c) {
  const res = await fetch(`${window.API_BASE}/admin/payment-claims/${c.id}/receipt`, { headers: { Authorization: `Bearer ${token}` } }).catch(() => null);
  if (!res?.ok) { $('#message').textContent = 'The receipt could not be opened.'; return; }
  const url = URL.createObjectURL(await res.blob());
  if (c.receiptMime === 'application/pdf') {
    el('a', { href: url, download: `receipt-${c.transactionNo}.pdf` }).click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return;
  }
  const box = el('dialog', { class: 'receipt' }, el('img', { src: url, alt: `Receipt for ${c.transactionNo}` }), el('button', { onclick: () => box.close() }, 'Close'));
  box.addEventListener('close', () => { box.remove(); URL.revokeObjectURL(url); });
  document.body.append(box);
  box.showModal();
}

const claimsTable = (claims) => table(['Sent', 'Parent', 'Plan', 'Amount', 'Paid to', 'Transaction number', 'Receipt', 'Decision'], claims.map((c) => [
  date(c.createdAt), c.ownerEmail, `${c.planCode}, ${c.months} month(s)`, money(c.amountCents, 'ETB'), c.paidTo, c.transactionNo,
  el('button', { onclick: () => showReceipt(c) }, 'Open receipt'),
  c.status !== 'PENDING' ? `Rejected: ${c.reason}` : el('div', {},
    el('button', {
      class: 'primary', onclick: async () => {
        const yes = await fill('Approve this payment?', `First check in your bank or Telebirr that ${money(c.amountCents, 'ETB')} arrived with number ${c.transactionNo}. The plan turns on at once.`, []);
        if (yes) await change(() => api(`/admin/payment-claims/${c.id}/approve`, {}), 'Payment approved');
      },
    }, 'Approve'), ' ',
    el('button', {
      onclick: async () => {
        const values = await fill('Reject this receipt?', 'The parent is told the reason.', [{ name: 'reason', label: 'Reason' }]);
        if (values) await change(() => api(`/admin/payment-claims/${c.id}/reject`, values), 'Receipt rejected');
      },
    }, 'Reject')),
]));

async function editPlan(plan) {
  const values = await fill(plan ? `Edit plan: ${plan.code}` : 'New plan', 'A new price applies to payments recorded from now on.', [
    { name: 'code', label: 'Code (capital letters)', value: plan?.code },
    { name: 'name', label: 'Name', value: plan?.name },
    { name: 'price', label: 'Price for one month', type: 'number', step: '0.01', value: plan ? plan.priceCents / 100 : '' },
    { name: 'currency', label: 'Currency (ETB, USD...)', value: plan?.currency || 'ETB' },
    { name: 'maxChildren', label: 'Children allowed', type: 'number', value: plan?.maxChildren || 1 },
    { name: 'active', label: 'Offered to families', type: 'checkbox', value: plan ? plan.active : true },
    { name: 'inviteReward', label: 'LEARN only: money owed per invited family (0 = free days)', type: 'number', step: '0.01', value: (plan?.inviteRewardCents || 0) / 100 },
    { name: 'reason', label: 'Reason (saved in the audit log)' },
  ]);
  if (values) await change(() => api('/admin/plans', values), `Plan ${values.code} saved`);
}

async function showControl(family) {
  try {
    const data = await api(`/admin/families/${family.id}/control`);
    const pending = await api(`/admin/families/${family.id}/releases`);
    const releaseCell = (d) => {
      const waiting = pending.find((r) => r.deviceId === d.deviceId);
      if (waiting) {
        return el('span', { class: 'actions' }, el('span', {}, `Releases ${date(waiting.releaseAt)}`), el('button', {
          onclick: async () => {
            try { await api(`/admin/releases/${waiting.id}/cancel`, {}); await showControl(family); $('#message').textContent = 'Release cancelled'; }
            catch (e) { $('#message').textContent = e.message; }
          },
        }, 'Cancel release'));
      }
      if (d.status !== 'ACTIVE') return '-';
      return el('button', {
        onclick: async () => {
          const v = await fill(`Release ${d.child}'s phone`, 'Only for a parent who cannot unpair it. It happens after 24 hours, every parent is told and can cancel. Make sure the request really came from the parent: a child may pretend.', [
            { name: 'requesterEmail', label: "Parent's email the request came from", type: 'email' },
            { name: 'checked', label: 'How you checked it is really them (at least 10 letters)' },
          ]);
          if (!v) return;
          try { await api(`/admin/families/${family.id}/devices/${d.deviceId}/release`, v); await showControl(family); $('#message').textContent = 'The phone will be released in 24 hours'; }
          catch (e) { $('#message').textContent = e.message; }
        },
      }, 'Release phone');
    };
    $('#search').hidden = true;
    $('#pager').hidden = true;
    $('#message').textContent = '';
    $('#content').replaceChildren(el('h2', {}, `Who controls: ${family.name}`),
      el('p', {}, 'IP is the network address the person connected from, not a place on a map. This view is saved in the audit log.'),
      el('h2', {}, 'People who can control'),
      table(['Email', 'Role', 'Last sign-in', 'From IP'], data.guardians.map((g) => [g.email, g.role, date(g.lastSignInAt), g.lastSignInIp || '-'])),
      el('h2', {}, "Children's phones"),
      table(['Child', 'Phone', 'System', 'App', 'Status', 'Last seen', 'Last sync', 'Battery', 'Protection', 'Release'], data.devices.map((d) => [d.child, d.model || '-',
        `${d.platform} ${d.osVersion || ''}`, d.appVersion || '-', d.status, date(d.lastSeenAt), date(d.lastSyncAt),
        d.batteryPercent === null ? '-' : `${d.batteryPercent}%${d.batteryCharging ? ' charging' : ''}`, `${d.enforcementTier}, removal: ${d.removalProtection}`, releaseCell(d)])),
      el('h2', {}, 'Device problems'),
      ...(data.devices.some((d) => d.problems.length || d.failures.length)
        ? data.devices.filter((d) => d.problems.length || d.failures.length).map((d) => el('div', { class: 'wrap' }, el('b', {}, `${d.child}: ${d.model || 'phone'}`),
          ...d.problems.map((p) => el('div', {}, p)), ...d.failures.map((f) => el('div', {}, `Failed ${f.type.replaceAll('_', ' ').toLowerCase()} (${f.code || 'no code'}) on ${date(f.at)}`))))
        : [el('p', {}, 'No problems found.')]),
      el('h2', {}, 'Latest control actions'),
      table(['When', 'Action', 'By', 'Using', 'From IP'], data.actions.map((a) => [date(a.at), a.action.replaceAll('_', ' ').toLowerCase(), a.by || '-', a.from || '-', a.ip || '-'])));
  } catch (e) { $('#message').textContent = e.message; }
}

const SUBJECT_NAMES = { math: 'Math', english: 'English', science: 'General Science', physics: 'Physics', chemistry: 'Chemistry', biology: 'Biology' };
const TYPE_NAMES = { MULTIPLE_CHOICE: 'Multiple choice', TRUE_FALSE: 'True or false', MATCHING: 'Matching', SHORT_ANSWER: 'Short answer', ESSAY: 'Essay' };
let learningTab = 'material';
const canWrite = () => role === 'ADMIN' || role === 'EDUCATION_ADMIN';
const canReview = () => role === 'ADMIN' || role === 'CONTENT_REVIEWER';

const placeFields = (p = {}) => [
  { name: 'grade', label: 'Grade', options: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((g) => [String(g), `Grade ${g}`]), value: p.grade || 5 },
  { name: 'subject', label: 'Subject', options: Object.entries(SUBJECT_NAMES), value: p.subject },
  { name: 'topic', label: 'Topic (use the name the child sees to link practice to it)', value: p.topic },
  { name: 'chapter', label: 'Chapter (optional)', value: p.chapter || '', optional: true },
  { name: 'objective', label: 'Learning objective (optional)', value: p.objective || '', optional: true },
];

async function addMaterial(pdf) {
  const values = await fill(pdf ? 'Upload a PDF' : 'Add lesson material', `It waits for review before the tutor may use it. Only add text you have permission to use.${pdf ? ' At most 10 MB and 200 pages. Scanned pages (pictures) cannot be read.' : ''}`, [
    { name: 'country', label: 'Country', value: 'Ethiopia' },
    { name: 'curriculum', label: 'Curriculum', value: 'Ethiopian National Curriculum' },
    ...placeFields(),
    { name: 'source', label: 'Book or handout name' },
    pdf ? { name: 'file', label: 'PDF file', type: 'file', accept: 'application/pdf' } : { name: 'text', label: 'Text. Put [page 12] on its own line before each page.', multiline: true },
  ]);
  if (!values) return;
  try {
    let r;
    if (pdf) {
      $('#message').textContent = 'Reading the PDF...';
      const form = new FormData();
      for (const [key, value] of Object.entries(values)) form.append(key, value);
      const res = await fetch(`${window.API_BASE}/admin/learning/pdf`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
      r = await res.json();
      if (!res.ok) throw new Error([r.message].flat().join(', '));
    } else r = await api('/admin/learning', { ...values, grade: Number(values.grade) });
    await load();
    $('#message').textContent = `Added ${r.added} passage(s) for review${r.duplicates ? `; ${r.duplicates} were already there` : ''}${r.emptyPages ? `; ${r.emptyPages} page(s) had no text` : ''}`;
  } catch (e) { $('#message').textContent = e.message; }
}

async function editQuestion(q) {
  const v = await fill(q ? 'Correct this question' : 'Add a question', 'It waits for review before a child can see it. Practice uses multiple choice and true or false; the other types are kept for exams.', [
    ...placeFields(q || {}),
    { name: 'language', label: 'Language', options: [['en', 'English'], ['am', 'Amharic'], ['om', 'Afaan Oromo']], value: q?.language },
    { name: 'difficulty', label: 'Difficulty', options: [['EASY', 'Easy'], ['MEDIUM', 'Medium'], ['HARD', 'Hard']], value: q?.difficulty || 'MEDIUM' },
    { name: 'type', label: 'Type', options: Object.entries(TYPE_NAMES), value: q?.type },
    { name: 'text', label: 'Question', multiline: true, rows: 3, value: q?.text },
    { name: 'options', label: 'Choices, one per line. Matching: left = right. Not needed for true/false, short answer or essay.', multiline: true, rows: 5, optional: true, value: q?.options?.join('\n') },
    { name: 'right', label: 'Right answer. Multiple choice: the line number. True/false: true or false. Short answer: the answer (separate accepted spellings with |). Essay: what it must contain. Matching: leave empty.', optional: true,
      value: !q ? '' : q.answerIndex === null ? q.answerText || '' : q.type === 'TRUE_FALSE' ? (q.answerIndex === 0 ? 'true' : 'false') : String(q.answerIndex + 1) },
    { name: 'explanation', label: 'Explanation the child reads', multiline: true, rows: 3, value: q?.explanation },
    { name: 'source', label: 'Reference (optional)', value: q?.source || '', optional: true },
  ]);
  if (!v) return;
  const { right, ...body } = v;
  body.grade = Number(v.grade);
  body.options = v.options.split('\n').map((o) => o.trim()).filter(Boolean);
  if (v.type === 'MULTIPLE_CHOICE' && right) body.answerIndex = Number(right) - 1;
  else if (v.type === 'TRUE_FALSE') body.answerIndex = { true: 0, false: 1 }[right.toLowerCase()];
  else if (right) body.answerText = right;
  await change(() => api(`/admin/learning/questions${q ? `/${q.id}` : ''}`, body, q ? 'PUT' : 'POST'), 'Saved for review');
}

const SKILL_LANGUAGES = [['en', 'English'], ['am', 'Amharic'], ['om', 'Afaan Oromo']];
/** One box per language; only English must be filled. */
const localFields = (name, label, value = {}) => SKILL_LANGUAGES.map(([lang, language]) => (
  { name: `${name}_${lang}`, label: `${label} (${language}${lang === 'en' ? '' : ', optional'})`, value: value[lang] || '', optional: lang !== 'en' }));
const localValue = (values, name) => Object.fromEntries(SKILL_LANGUAGES.map(([lang]) => [lang, values[`${name}_${lang}`]]).filter(([, text]) => text));

const skillName = (s) => `Grade ${s.grade} ${SUBJECT_NAMES[s.subject]}: ${s.code} ${s.name.en}`;

async function editSkill(skill, all) {
  const [grade, subject, topic] = placeFields(skill || {});
  const others = all.filter((s) => s.id !== skill?.id);
  const v = await fill(skill ? 'Correct this skill' : 'Add a skill', 'A small thing a pupil can learn. It waits for review.', [
    grade, subject, topic,
    { name: 'code', label: 'Short code, such as F1', value: skill?.code },
    ...localFields('name', 'Name', skill?.name),
    { name: 'position', label: 'Order in the topic', type: 'number', value: skill?.position ?? 0 },
    ...others.map((s) => ({ name: `need_${s.id}`, label: `Needs first: ${skillName(s)}`, type: 'checkbox', value: !!skill?.needs.includes(s.id) })),
  ]);
  if (!v) return;
  const body = { grade: Number(v.grade), subject: v.subject, topic: v.topic, code: v.code, name: localValue(v, 'name'), position: v.position,
    needs: others.filter((s) => v[`need_${s.id}`]).map((s) => s.id) };
  await change(() => api(`/admin/learning/skills${skill ? `/${skill.id}` : ''}`, body, skill ? 'PUT' : 'POST'), 'Saved for review');
}

async function editMistake(skill, m) {
  const v = await fill(m ? 'Correct this mistake' : `Add a mistake: ${skill.name.en}`, 'The skill will need approval again. Write what helps, never a label such as "weak".', [
    { name: 'code', label: 'Short code, such as M1', value: m?.code },
    ...localFields('description', 'What goes wrong', m?.description),
    ...localFields('pupilHint', 'Hint the pupil reads', m?.pupilHint),
    ...localFields('parentAdvice', 'One thing a parent can try', m?.parentAdvice),
  ]);
  if (!v) return;
  const body = { code: v.code, description: localValue(v, 'description'), pupilHint: localValue(v, 'pupilHint'), parentAdvice: localValue(v, 'parentAdvice') };
  await change(() => api(m ? `/admin/learning/mistakes/${m.id}` : `/admin/learning/skills/${skill.id}/mistakes`, body, m ? 'PUT' : 'POST'), 'Saved for review');
}

async function removeMistake(m) {
  if (await fill('Remove this mistake?', `${m.code}: ${m.description.en}. Question choices labelled with it lose the label.`, [])) {
    await change(() => api(`/admin/learning/mistakes/${m.id}`, null, 'DELETE'), 'Mistake removed');
  }
}

/** First the skill, then which mistake each wrong choice shows. */
async function labelQuestion(q) {
  let skills;
  try { skills = (await api('/admin/learning/skills')).filter((s) => s.grade === q.grade && s.subject === q.subject); } catch (e) { $('#message').textContent = e.message; return; }
  if (!skills.length) { $('#message').textContent = 'Add a skill for this grade and subject first.'; return; }
  const chosen = await fill('Which skill does this question test?', q.text, [
    { name: 'skillId', label: 'Skill', options: [['', 'None'], ...skills.map((s) => [s.id, `${s.code} ${s.name.en}`])], value: q.skillId || '' },
  ]);
  if (!chosen) return;
  const save = (body) => change(() => api(`/admin/learning/questions/${q.id}/labels`, body, 'PUT'), 'Labels saved');
  const skill = skills.find((s) => s.id === chosen.skillId);
  if (!skill) return save({ skillId: null, optionMistakes: [] });
  const wrong = q.options.map((option, i) => [option, i]).filter(([, i]) => i !== q.answerIndex);
  const v = await fill('What does each wrong choice show?', q.text, wrong.map(([option, i]) => (
    { name: `o${i}`, label: option, options: [['', 'No particular mistake'], ...skill.mistakes.map((m) => [m.id, `${m.code} ${m.description.en}`])],
      value: skill.id === q.skillId ? q.optionMistakes[i] || '' : '' })));
  if (v) await save({ skillId: skill.id, optionMistakes: q.options.map((_, i) => v[`o${i}`] || '') });
}

// ── picture lessons: drawn from data, the same way the phone draws them ──
const COLOURS = { blue: '#3b82f6', green: '#22c55e', orange: '#f97316', red: '#ef4444', yellow: '#facc15', grey: '#94a3b8' };

function svg(tag, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  if (text) node.textContent = text;
  return node;
}

function drawing(shapes) {
  const sheet = svg('svg', { viewBox: '0 0 100 100', class: 'drawing' });
  const ink = { stroke: '#1f2937', 'stroke-width': 0.8, 'stroke-linecap': 'round' };
  for (const s of shapes) {
    const look = { ...ink, fill: COLOURS[s.fill] || 'none' };
    const at = (degrees) => [s.x + s.r * Math.sin((degrees * Math.PI) / 180), s.y - s.r * Math.cos((degrees * Math.PI) / 180)];
    if (s.t === 'circle') sheet.append(svg('circle', { cx: s.x, cy: s.y, r: s.r, ...look }));
    if (s.t === 'rect') sheet.append(svg('rect', { x: s.x, y: s.y, width: s.w, height: s.h, ...look }));
    if (s.t === 'slice') {
      sheet.append(s.to - s.from >= 360 ? svg('circle', { cx: s.x, cy: s.y, r: s.r, ...look })
        : svg('path', { d: `M ${s.x} ${s.y} L ${at(s.from)} A ${s.r} ${s.r} 0 ${s.to - s.from > 180 ? 1 : 0} 1 ${at(s.to)} Z`, ...look }));
    }
    if (s.t === 'line' || s.t === 'arrow') sheet.append(svg('line', { x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, ...ink }));
    if (s.t === 'arrow') {
      const angle = Math.atan2(s.y2 - s.y1, s.x2 - s.x1);
      const side = (turn) => `${s.x2 - 4 * Math.cos(angle + turn)},${s.y2 - 4 * Math.sin(angle + turn)}`;
      sheet.append(svg('polyline', { points: `${side(0.5)} ${s.x2},${s.y2} ${side(-0.5)}`, fill: 'none', ...ink }));
    }
    if (s.t === 'text') sheet.append(svg('text', { x: s.x, y: s.y, 'font-size': s.size || 6, 'text-anchor': 'middle', 'dominant-baseline': 'middle', fill: '#111827' }, s.text));
  }
  return sheet;
}

const EXAMPLE_STEPS = [
  { say: 'This circle is one whole.', shapes: [{ t: 'circle', x: 50, y: 45, r: 30 }, { t: 'text', x: 50, y: 90, text: '1 whole' }] },
  { say: 'Cut it into two equal parts. Each part is one half.', shapes: [{ t: 'circle', x: 50, y: 45, r: 30 }, { t: 'slice', x: 50, y: 45, r: 30, from: 0, to: 180, fill: 'blue' }, { t: 'text', x: 50, y: 90, text: '1/2' }] },
];

async function writePicture(passageId, lesson) {
  const v = await fill(lesson ? 'Edit picture lesson' : 'Write a picture lesson', 'Each step has the words to say and the shapes to draw on a sheet 100 wide and 100 high. It needs approval before pupils see it.', [
    { name: 'title', label: 'Title', value: lesson?.title || '' },
    { name: 'slides', label: 'Steps (JSON)', multiline: true, value: JSON.stringify(lesson?.slides || EXAMPLE_STEPS, null, 1) },
  ]);
  if (!v) return;
  await change(async () => {
    let slides;
    try { slides = JSON.parse(v.slides); } catch { throw new Error('The steps are not valid JSON.'); }
    if (lesson) await api(`/admin/learning/pictures/${lesson.id}`, { title: v.title, slides }, 'PUT');
    else await api('/admin/learning/pictures', { passageId, title: v.title, slides });
  }, 'Picture lesson saved for review');
}

function learningPage(...content) {
  const tab = (name, label) => el('button', { ...(learningTab === name && { class: 'on' }), onclick: () => { learningTab = name; page = 1; load(); } }, label);
  return el('div', {}, el('div', { class: 'actions tabs' }, tab('material', 'Material'), tab('questions', 'Questions'), tab('pictures', 'Picture lessons'), tab('skills', 'Skills and mistakes'), tab('reports', 'Reported answers'), tab('overview', 'Coverage')), ...content);
}

const reviewButtons = (path, item, what) => {
  if (!canReview()) return [];
  const button = (status, label) => el('button', { onclick: () => change(() => api(`/admin/learning/${path}${item.id}/review`, { status }), `${what} ${status.toLowerCase()}`) }, label);
  return [item.status !== 'APPROVED' && button('APPROVED', 'Approve'), item.status === 'DRAFT' && button('REJECTED', 'Reject'), item.status === 'APPROVED' && button('ARCHIVED', 'Archive')].filter(Boolean);
};

const views = {
  /** A message to everybody. It cannot be taken back, so it is confirmed with the number of people first. */
  async announcements() {
    const data = await api('/admin/announcements');
    const title = el('input', { maxlength: '120', required: '' });
    const body = el('textarea', { maxlength: '400', rows: '4', required: '' });
    const audience = el('select', {}, el('option', { value: 'EVERYONE' }, 'Everybody'), el('option', { value: 'PARENTS' }, 'Parents only'), el('option', { value: 'CHILDREN' }, 'Children only'));
    const check = (text, on) => {
      const box = el('input', { type: 'checkbox' });
      box.checked = on;
      return { box, row: el('label', { class: 'check' }, box, el('span', {}, text)) };
    };
    const app = check('App alert', true);
    const mail = check(data.emailReady ? 'Email to parents' : 'Email to parents (not set up on this server yet)', false);
    mail.box.disabled = !data.emailReady;
    const send = async () => {
      const message = { title: title.value.trim(), body: body.value.trim(), audience: audience.value, byApp: app.box.checked, byEmail: mail.box.checked };
      if (message.title.length < 2 || message.body.length < 2) return void ($('#message').textContent = 'Write a title and a message.');
      const who = [message.audience !== 'CHILDREN' && `${data.parents} parents`, message.audience !== 'PARENTS' && `${data.childPhones} child phones`].filter(Boolean).join(' and ');
      const asked = fill(`Send to ${who}?`, `"${message.title}" cannot be taken back after it is sent.`, []);
      // the dialog fill() just opened, not the page's own hidden one
      $('dialog[open] menu button[value=ok]').textContent = 'Send';
      const sure = await asked;
      if (!sure) return;
      await change(() => api('/admin/announcements', message), 'Sent');
    };
    return el('div', { class: 'stack' },
      el('div', { class: 'card compose' },
        el('label', {}, 'Title', title), el('label', {}, 'Message', body), el('label', {}, 'Who', audience),
        app.row, mail.row,
        data.pushReady ? '' : el('p', { class: 'note' }, 'Phone pop-ups for parents are not set up: they see the alert when they open the parent app. Child phones show it at their next update.'),
        el('button', { type: 'button', class: 'primary', onclick: send }, 'Send')),
      el('h2', {}, 'Sent before'),
      table(['When', 'Title', 'Message', 'Who', 'App', 'Email'], data.items.map((a) => [
        date(a.createdAt), a.title, el('div', { class: 'wrap' }, a.body), a.audience.toLowerCase(),
        a.byApp ? `${a.audience === 'CHILDREN' ? 0 : a.parents} parents, ${a.childPhones} phones` : '-',
        a.byEmail ? `${a.emailsSent} of ${a.parents} sent${a.emailsFailed ? `, ${a.emailsFailed} failed` : ''}` : '-'])));
  },

  /** What the tutor may teach from, the question bank, wrong answers and gaps. Only approved work reaches a child. */
  async learning(data) {
    const wrap = (text) => el('div', { class: 'wrap' }, text);
    if (learningTab === 'overview') {
      const card = (label, value) => el('div', { class: 'card' }, el('b', {}, String(value)), el('span', {}, label));
      const gaps = data.topics.filter((t) => !t.passages || t.questions < 5);
      return learningPage(el('div', { class: 'cards' }, card('Approved books and handouts', data.approvedSources), card('Approved passages', data.approvedPassages),
        card('Passages waiting', data.waitingPassages), card('Approved questions', data.approvedQuestions), card('Questions waiting', data.waitingQuestions),
        card('Reported answers open', data.openReports), card('Topics with material', `${data.topicsCovered} of ${data.topicsTotal}`)),
      el('h2', {}, 'Topics that need more (no material, or under 5 questions)'),
      table(['Grade', 'Subject', 'Topic', 'Passages', 'Questions'], gaps.map((t) => [String(t.grade), SUBJECT_NAMES[t.subject], t.topic, String(t.passages), String(t.questions)])),
      el('h2', {}, 'Latest changes'),
      table(['When', 'Action', 'Detail'], data.history.map((h) => [date(h.at), h.action.replace('ADMIN_', '').replaceAll('_', ' ').toLowerCase(), h.detail])));
    }
    if (learningTab === 'skills') {
      const review = (s, status, label) => el('button', { onclick: () => change(() => api(`/admin/learning/skills/${s.id}/review`, { status }), `Skill ${status.toLowerCase()}`) }, label);
      const mistake = (s, m) => el('div', {}, el('div', {}, `${m.code} ${m.description.en}`), el('div', {}, `Chosen ${m.answers} time(s) by ${m.pupils} pupil(s)`), el('div', {}, `Pupil: ${m.pupilHint.en}`), el('div', {}, `Parent: ${m.parentAdvice.en}`),
        canWrite() ? el('span', { class: 'actions' }, el('button', { onclick: () => editMistake(s, m) }, 'Edit mistake'), el('button', { onclick: () => removeMistake(m) }, 'Remove')) : '');
      return learningPage(el('p', {}, 'Break a topic into small skills, say what each needs first and list the usual mistakes. Then use Label on the Questions tab. After a wrong answer the pupil reads the hint of an approved skill. A parent is told when their child repeats a mistake. The counts are totals, never names.'),
        canWrite() ? el('button', { class: 'primary', onclick: () => editSkill(null, data) }, 'Add skill') : el('span', {}),
        table(['Skill', 'Needs first', 'Mistakes', 'Approved questions', 'Status', 'Actions'], data.map((s) => [
          wrap(`${skillName(s)} (${s.topic})`),
          wrap(s.needs.map((id) => data.find((x) => x.id === id)?.code).join(', ') || '-'),
          el('div', { class: 'wrap passage' }, ...(s.mistakes.length ? s.mistakes.map((m) => mistake(s, m)) : ['None yet'])),
          String(s.approvedQuestions), s.status,
          el('span', { class: 'actions' }, ...(canReview() && s.status !== 'APPROVED' ? [review(s, 'APPROVED', 'Approve')] : []),
            ...(canReview() && s.status === 'DRAFT' ? [review(s, 'REJECTED', 'Reject')] : []),
            ...(canWrite() ? [el('button', { onclick: () => editSkill(s, data) }, 'Edit'), el('button', { onclick: () => editMistake(s, null) }, 'Add mistake')] : []))])));
    }
    if (learningTab === 'pictures') {
      return learningPage(el('p', {}, 'Drawn lessons a pupil can watch and hear on the learning path. Make one from an approved passage on the Material tab. Check every drawing before approving.'),
        table(['Where', 'Lesson', 'Status', 'Actions'], data.items.map((l) => [
          wrap(`Grade ${l.passage.grade} ${SUBJECT_NAMES[l.passage.subject] || l.passage.subject}: ${l.passage.topic}
From ${l.passage.source}
${l.origin === 'AI' ? 'AI draft' : 'Written by staff'}`),
          el('div', { class: 'slides' }, el('b', {}, l.title), ...l.slides.map((s, i) => el('figure', {}, drawing(s.shapes), el('figcaption', {}, `${i + 1}. ${s.say}`)))),
          l.status,
          el('span', { class: 'actions' }, ...reviewButtons('pictures/', l, 'Picture lesson'), ...(canWrite() ? [el('button', { onclick: () => writePicture(null, l) }, 'Edit')] : []))])));
    }
    if (learningTab === 'reports') {
      const close = (r, status, label) => el('button', { onclick: () => change(() => api(`/admin/learning/reports/${r.id}/review`, { status }), `Report ${status.toLowerCase()}`) }, label);
      return learningPage(el('p', {}, 'A child said these tutor answers look wrong. Correct the lesson material, then close the report.'),
        table(['Where', 'Question', 'Answer the tutor gave', 'Status'], data.items.map((r) => [wrap(`Grade ${r.grade} ${SUBJECT_NAMES[r.subject]}, ${date(r.createdAt)}`), wrap(r.question),
          el('div', { class: 'wrap passage' }, r.answer),
          el('span', { class: 'actions' }, el('span', {}, r.status), ...(r.status === 'OPEN' && canReview() ? [close(r, 'FIXED', 'Fixed'), close(r, 'DISMISSED', 'Dismiss')] : []))])));
    }
    if (learningTab === 'questions') {
      return learningPage(canWrite() ? el('button', { class: 'primary', onclick: () => editQuestion(null) }, 'Add question') : el('span', {}),
        table(['Where', 'Question and answer', 'Type', 'Status', 'Actions'], data.items.map((q) => [
          wrap(`Grade ${q.grade} ${SUBJECT_NAMES[q.subject] || q.subject}: ${q.topic}`),
          el('div', { class: 'wrap passage' }, [q.text, ...q.options.map((o, i) => `${i + 1}. ${o}${i === q.answerIndex ? '  (right)' : ''}`), q.answerText && `Answer: ${q.answerText}`, `Why: ${q.explanation}`, q.skillId && `Labelled: ${q.optionMistakes.filter(Boolean).length} wrong choice(s)`, q.source && `Reference: ${q.source}`].filter(Boolean).join('\n')),
          `${TYPE_NAMES[q.type]}, ${q.difficulty.toLowerCase()}, ${q.language}`, q.status,
          el('span', { class: 'actions' }, ...reviewButtons('questions/', q, 'Question'), el('button', { onclick: () => editQuestion(q) }, 'Edit'),
            ...(['MULTIPLE_CHOICE', 'TRUE_FALSE'].includes(q.type) && q.answerIndex !== null ? [el('button', { onclick: () => labelQuestion(q) }, 'Label')] : []))])));
    }
    const edit = (p) => el('button', {
      onclick: async () => {
        const v = await fill('Correct this passage', 'It will need approval again.', [{ name: 'text', label: 'Text', multiline: true, value: p.text }]);
        if (v) await change(() => api(`/admin/learning/${p.id}`, v, 'PUT'), 'Saved for review');
      },
    }, 'Edit');
    const draft = (p) => el('button', { onclick: () => change(() => api('/admin/learning/questions/generate', { passageId: p.id }), 'Draft questions added for review') }, 'Draft questions (AI)');
    return learningPage(canWrite() ? el('div', { class: 'actions' }, el('button', { class: 'primary', onclick: () => addMaterial(false) }, 'Add text'), el('button', { onclick: () => addMaterial(true) }, 'Upload PDF')) : el('span', {}),
      table(['Where', 'Source', 'Text', 'Status', 'Actions'], data.items.map((p) => [
        wrap(`Grade ${p.grade} ${SUBJECT_NAMES[p.subject] || p.subject}: ${p.topic}${p.chapter ? `, chapter ${p.chapter}` : ''} (${p.country}, ${p.curriculum})`),
        wrap(p.page ? `${p.source}, page ${p.page}` : p.source),
        el('div', { class: 'wrap passage' }, p.text),
        p.status,
        el('span', { class: 'actions' }, ...reviewButtons('', p, 'Passage'), edit(p), ...(p.status === 'APPROVED' && canWrite() ? [draft(p),
          el('button', { onclick: () => change(() => api('/admin/learning/pictures/generate', { passageId: p.id }), 'Picture lesson drafted. Review it under Picture lessons.') }, 'Picture lesson (AI)'),
          el('button', { onclick: () => writePicture(p.id, null) }, 'Write picture lesson')] : []))])));
  },
  async health() {
    const [stats, commands] = await Promise.all([api('/admin/stats'), api('/admin/command-health')]);
    const card = (label, value) => el('div', { class: 'card' }, el('b', {}, String(value)), el('span', {}, label));
    return el('div', { class: 'cards' },
      card('Accounts', stats.users), card('Families', stats.families), card('Children', stats.children),
      card('Devices', stats.devices), card('Active devices', stats.activeDevices),
      card('Commands run (24 h)', commands.executedRate === null ? '-' : `${Math.round(commands.executedRate * 100)}%`),
      card('Average time to run', commands.avgSecondsToExecute === null ? '-' : `${commands.avgSecondsToExecute.toFixed(1)} s`),
      card('Complaints waiting', stats.openComplaints), card('Failed commands (24 h)', commands.last24h.FAILED || 0));
  },
  async users(data) {
    return table(['Email', 'Role', 'Status', 'Families', 'Created', 'Actions'],
      data.items.map((u) => [u.email, u.role, u.status, String(u.families), date(u.createdAt), userActions(u)]));
  },
  async families(data) {
    return table(['Family', 'Owner', 'Guardians', 'Children', 'Devices', 'Plan', 'Created', 'Actions'],
      data.items.map((f) => [f.name, f.ownerEmail, String(f.guardians), String(f.children), String(f.devices), f.plan, date(f.createdAt), familyActions(f)]));
  },
  async domains(data) {
    return table(['Website', 'Category', 'Added by', 'Changed', 'Actions'],
      data.items.map((d) => [d.domain, d.category, d.source, date(d.updatedAt),
        role === 'ADMIN' ? el('button', { onclick: () => setDomain(d.domain, 'NONE') }, 'Unblock') : '-']));
  },
  async complaints(data) {
    const wrap = (text) => el('div', { class: 'wrap' }, text);
    const stack = (...lines) => el('div', { class: 'wrap' }, ...lines.map((line) => el('div', {}, line)));
    return table(['From', 'Message and answer', 'Status'], data.items.map((c) => [
      stack(c.from, c.familyName, date(c.createdAt)),
      stack(`${c.category}: ${c.message}`, c.reply ? `Answer: ${c.reply}` : 'Not answered yet'),
      el('div', {}, el('div', {}, c.status), answerButton(c))]));
  },
  /** Children who cannot reach a parent ask here for time away from bedtime, school time and limits. */
  async breaks() {
    const items = await api('/admin/break-requests');
    const decide = async (r, approve) => {
      const fields = approve
        ? [{ name: 'minutes', label: 'Minutes to give (5 to 120)', type: 'number', value: Math.min(120, Math.max(5, r.requestedMinutes)) }, { name: 'reason', label: 'Why (saved in the audit log and shown to the parent)' }]
        : [{ name: 'reason', label: 'Why not (saved in the audit log and shown to the parent)' }];
      const values = await fill(approve ? `Give ${r.child} a break?` : `Decline ${r.child}'s request?`,
        approve ? 'Bedtime, school time and limits rest for this long. The parent is told. Check it is really the child and that no parent can be reached.' : 'The child is told no. The parent is told.', fields);
      if (values) await change(() => api(`/admin/break-requests/${r.id}/decision`, { approve, ...values }), approve ? 'Break given' : 'Request declined');
    };
    const stack = (...lines) => el('div', { class: 'wrap' }, ...lines.map((line) => el('div', {}, line)));
    return table(['Asked', 'Family and parent', 'Child and phone', 'Wants', 'Reason', 'Actions'], items.map((r) => [
      stack(date(r.createdAt), `Open until ${date(r.expiresAt)}`), stack(r.family, r.parentEmail), stack(r.child, r.device),
      `${r.requestedMinutes} min`, el('div', { class: 'wrap' }, r.reason || '-'),
      el('div', {}, el('button', { onclick: () => decide(r, true) }, 'Give a break'), ' ', el('button', { onclick: () => decide(r, false) }, 'Decline'))]));
  },
  async payments(data) {
    const [methods, claims, rewards] = await Promise.all([api('/admin/payment-methods'), api('/admin/payment-claims'), api('/admin/invite-rewards')]);
    const paidButton = (r) => el('button', {
      class: 'primary', onclick: async () => {
        const values = await fill('Mark this reward as paid?', `First send ${money(r.amountCents, 'ETB')} to ${r.payoutKind} ${r.payoutAccount} (${r.payoutName}). This only records that you sent it.`, [{ name: 'reference', label: 'Transaction number of your payment' }]);
        if (values) await change(() => api(`/admin/invite-rewards/${r.id}/paid`, values), 'Reward marked as paid');
      },
    }, 'Mark paid');
    const totals = (label, list) => el('div', { class: 'card' }, el('b', {}, list.map((t) => money(t.cents, t.currency)).join(', ') || '0'), el('span', {}, label));
    const voidButton = (p) => el('button', {
      onclick: async () => {
        const values = await fill('Cancel this payment?', 'Use this for a mistake. The family keeps its plan until you change it.', [{ name: 'reason', label: 'Reason (saved in the audit log)' }]);
        if (values) await change(() => api(`/admin/payments/${p.id}/void`, values), 'Payment cancelled');
      },
    }, 'Cancel');
    return el('div', {}, el('div', { class: 'cards' }, totals('Received this month', data.thisMonth), totals('Received in total', data.allTime)),
      el('h3', {}, 'Receipts to check'),
      claimsTable(claims),
      el('h3', {}, 'Invite money owed to parents'),
      table(['Earned', 'Parent', 'Amount', 'Send to', 'Status'], rewards.map((r) => [date(r.createdAt), r.ownerEmail, money(r.amountCents, 'ETB'),
        r.payoutAccount ? `${r.payoutKind} ${r.payoutAccount} (${r.payoutName})` : 'No payout details yet',
        r.status === 'PAID' ? `Paid ${date(r.paidAt)}: ${r.reference}` : r.payoutAccount ? paidButton(r) : 'Waiting for details'])),
      el('h3', {}, 'Where parents pay'),
      el('button', { class: 'primary', onclick: () => editMethod(null) }, 'Add payment method'),
      methodsTable(methods),
      el('h3', {}, 'Money received'),
      table(['When', 'Family', 'Plan', 'Amount', 'Months', 'Paid by', 'Receipt', 'Status'], data.items.map((p) => [date(p.createdAt), p.ownerEmail || p.familyName,
        p.planCode, money(p.amountCents, p.currency), String(p.months), p.method, p.reference, p.voidedAt ? 'Cancelled' : voidButton(p)])));
  },
  async invites() {
    const { totals, inviters } = await api('/admin/invites');
    const birr = (cents) => money(cents, 'ETB');
    const stat = (value, label) => el('div', { class: 'card' }, el('b', {}, String(value)), el('span', {}, label));
    const pay = (inviter, r) => el('button', {
      class: 'primary', onclick: async () => {
        const values = await fill('Mark this reward as paid?', `First send ${birr(r.amountCents)} to ${inviter.payoutKind} ${inviter.payoutAccount} (${inviter.payoutName}). This only records that you sent it.`, [{ name: 'reference', label: 'Transaction number of your payment' }]);
        if (values) await change(() => api(`/admin/invite-rewards/${r.id}/paid`, values), 'Reward marked as paid');
      },
    }, 'Mark paid');
    const earned = (inviter, f) => {
      if (!f.reward) return f.rewardedWithoutMoney ? 'No money (free days or over the limit)' : 'Nothing yet';
      return birr(f.reward.amountCents);
    };
    const status = (inviter, r) => {
      if (!r) return '-';
      if (r.status === 'PAID') return `Paid ${date(r.paidAt)}: ${r.reference}`;
      return inviter.payoutAccount ? pay(inviter, r) : 'Waiting for payout details';
    };
    return el('div', {},
      el('div', { class: 'cards' }, stat(totals.inviters, 'Parents who invited'), stat(totals.invited, 'Families invited'), stat(totals.paying, 'of them paid'),
        stat(birr(totals.broughtCents), 'Paid by invited families'), stat(birr(totals.owedCents), 'Owed to inviters'), stat(birr(totals.paidOutCents), 'Already paid out')),
      inviters.length ? null : el('p', {}, 'Nobody has joined with an invite code yet.'),
      ...inviters.map((i) => el('div', {},
        el('h3', {}, `${i.email} (${i.name})`),
        el('p', {}, `Code ${i.code}. Invited ${i.invited}, ${i.paying} paid. They brought ${birr(i.broughtCents)}. Earned: ${birr(i.owedCents)} owed, ${birr(i.paidOutCents)} paid. `,
          i.payoutAccount ? `Send money to ${i.payoutKind} ${i.payoutAccount} (${i.payoutName}).` : 'No payout details yet.'),
        table(['Invited parent', 'Joined', 'First payment', 'Payments', 'Total paid', 'Inviter earned', 'Payout'], i.families.map((f) => [
          f.email, date(f.joinedAt), date(f.firstPaidAt), String(f.payments), birr(f.paidCents), earned(i, f), status(i, f.reward)])))));
  },
  async plans(data) {
    return el('div', {}, el('button', { class: 'primary', onclick: () => editPlan(null) }, 'New plan'),
      table(['Code', 'Name', 'Price a month', 'Children', 'Offered', 'Actions'], data.map((p) => [p.code, p.name, money(p.priceCents, p.currency),
        String(p.maxChildren), p.active ? 'Yes' : 'No', el('button', { onclick: () => editPlan(p) }, 'Edit')])));
  },
  async audit(data) {
    return table(['When', 'Action', 'By', 'Target', 'Reason', 'IP'],
      data.items.map((a) => [date(a.createdAt), a.action, a.actorEmail, a.targetId, a.details && [a.details.domain, a.details.plan, a.details.reason || a.details.email].filter(Boolean).join(' · '), a.ip]));
  },
};

const SUBTITLES = {
  health: 'How the service is doing right now.', users: 'Parents and staff who can sign in.', families: 'Families, their plans and who controls them.',
  domains: 'Websites blocked for every child.', learning: 'What pupils learn from: books, questions, skills and reports.',
  dataset: 'Upload books and past examinations, check them, then publish them to pupils.', complaints: 'Messages waiting for an answer.',
  breaks: 'Children asking for a break.', payments: 'Money received.', plans: 'What families can subscribe to.', invites: 'Who invited whom, and what was earned.', audit: 'Who did what, and when.', announcements: 'Tell everybody something, in the app or by email.',
};

async function load() {
  const current = view;
  const paged = current !== 'health' && current !== 'dataset' && current !== 'plans' && current !== 'breaks' && current !== 'announcements' && current !== 'invites' && !(current === 'learning' && ['overview', 'skills'].includes(learningTab));
  $('#message').textContent = 'Loading...';
  $('#search').hidden = !['users', 'families', 'domains'].includes(current);
  $('#search').q.placeholder = current === 'domains' ? 'Search websites' : 'Search by email';
  $('#add').hidden = current !== 'domains' || role !== 'ADMIN';
  document.querySelectorAll('nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === current));
  $('#title').textContent = $(`nav button[data-view=${current}]`).textContent.trim();
  $('#subtitle').textContent = SUBTITLES[current] || '';
  try {
    const query = new URLSearchParams({ page, ...(search && { search }) });
    const path = current === 'learning' ? `learning${learningTab === 'material' ? '' : `/${learningTab}`}` : current;
    const data = paged ? await api(`/admin/${path}?${query}`) : current === 'plans' ? await api('/admin/plans') : current === 'learning' ? await api(`/admin/${path}`) : null;
    const node = await views[current](data);
    if (current !== view || !token) return; // the person moved on while we were loading
    $('#content').replaceChildren(node);
    $('#message').textContent = '';
    $('#pager').hidden = !paged;
    if (paged) {
      const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
      $('#pager span').textContent = `Page ${data.page} of ${pages} (${data.total})`;
      $('#prev').disabled = data.page <= 1;
      $('#next').disabled = data.page >= pages;
    }
  } catch (e) {
    if (current === view) $('#message').textContent = e.message;
  }
}

/** A red bar while any safety complaint is waiting; checked every minute. */
async function checkAlarm() {
  if (!token) return;
  try {
    const { openSafety, openBreaks } = await api('/admin/stats');
    const bar = $('#alarm');
    bar.hidden = !openSafety && !openBreaks;
    // the bar opens whichever is waiting; safety complaints come first
    bar.dataset.open = openSafety ? 'complaints' : 'breaks';
    bar.textContent = [openSafety && `${openSafety} safety complaint${openSafety === 1 ? '' : 's'}`, openBreaks && `${openBreaks} child${openBreaks === 1 ? '' : 'ren'} asking for a break`].filter(Boolean).join(' and ') + ' waiting for an answer. Click to open.';
  } catch { /* the next check will try again */ }
}
setInterval(checkAlarm, 60_000);
$('#alarm').addEventListener('click', () => document.querySelector(`[data-view=${$('#alarm').dataset.open || 'complaints'}]`).click());

async function start(session) {
  token = session.accessToken;
  role = session.role;
  $('#who').textContent = `${session.email} (${role})`;
  const contentOnly = role === 'EDUCATION_ADMIN' || role === 'CONTENT_REVIEWER';
  document.querySelectorAll('nav button').forEach((b) => { const content = b.dataset.view === 'learning' || b.dataset.view === 'dataset';
    b.hidden = contentOnly ? !content : (b.hasAttribute('data-admin') && role !== 'ADMIN') || (content && role !== 'ADMIN'); });
  $('#login').hidden = true;
  $('#panel').hidden = false;
  view = contentOnly ? 'learning' : 'health';
  await load();
  if (!contentOnly) checkAlarm();
}

const showPassword = (show) => {
  $('#login').password.type = show ? 'text' : 'password';
  $('#show-password').setAttribute('aria-pressed', String(show));
};
$('#show-password').addEventListener('click', () => showPassword($('#login').password.type === 'password'));
// the form is reset after signing in, so the password is hidden again
$('#login').addEventListener('reset', () => showPassword(false));

$('#login').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.target;
  form.querySelector('.error').textContent = '';
  try {
    const { code, ...fields } = Object.fromEntries(new FormData(form));
    const session = await api('/admin/login', { ...fields, ...(code && { code }), remember: form.remember.checked });
    sessionStorage.setItem('session', JSON.stringify(session));
    form.reset();
    await start(session);
  } catch (e) { form.querySelector('.error').textContent = e.message; }
});

// on narrow screens the sections sit behind a Menu button
function openMenu(open) {
  $('#panel header').classList.toggle('open', open);
  $('#menu').setAttribute('aria-expanded', String(open));
}
$('#menu').addEventListener('click', () => openMenu($('#menu').getAttribute('aria-expanded') !== 'true'));
document.addEventListener('keydown', (event) => { if (event.key === 'Escape') openMenu(false); });

document.querySelectorAll('nav button').forEach((button) => button.addEventListener('click', () => {
  openMenu(false);
  window.scrollTo(0, 0);
  view = button.dataset.view;
  page = 1;
  search = '';
  $('#search').reset();
  $('#content').replaceChildren();
  load();
}));
$('#search').addEventListener('submit', (event) => { event.preventDefault(); search = event.target.q.value.trim(); page = 1; load(); });
$('#prev').addEventListener('click', () => { page -= 1; load(); });
$('#next').addEventListener('click', () => { page += 1; load(); });
$('#logout').addEventListener('click', async () => {
  try { await api('/admin/logout', {}); } catch { /* the session is dropped here either way */ }
  signOut();
});
$('#add').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.target;
  setDomain(form.domain.value.trim().toLowerCase(), form.category.value);
});

// ask the server whether it wants the authenticator code
api('/admin/login-options').then(({ codeRequired }) => {
  $('#code-field').hidden = !codeRequired;
  $('#login').code.required = codeRequired;
}).catch(() => {});

// The Install app buttons show only when installing is possible: the browser offers it (Chrome, Edge,
// Android), or it is an iPhone or iPad, where the person has to add it from the Share menu.
let installPrompt = null;
const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const appleTouch = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function showInstall(show) {
  document.querySelectorAll('.install').forEach((b) => { b.hidden = !show; });
  if (!show) document.querySelectorAll('.install-hint').forEach((p) => { p.hidden = true; });
}
window.addEventListener('beforeinstallprompt', (event) => { event.preventDefault(); installPrompt = event; showInstall(true); });
window.addEventListener('appinstalled', () => { installPrompt = null; showInstall(false); });
document.querySelectorAll('.install').forEach((button) => button.addEventListener('click', async () => {
  if (!installPrompt) { button.nextElementSibling.hidden = !button.nextElementSibling.hidden; return; }
  const prompt = installPrompt;
  installPrompt = null; // a browser lets each offer be used once
  showInstall(false);
  await prompt.prompt();
}));
if (appleTouch && !installed) showInstall(true);

// installable app; browsers allow this on https and on localhost only
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

const saved = sessionStorage.getItem('session');
if (saved) start(JSON.parse(saved));
