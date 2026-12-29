const DEFAULT_HK = { alt: true, ctrl: false, shift: false, meta: false, code: 'KeyF', label: 'Alt + F' };
const list = document.getElementById('list');
const hkBox = document.getElementById('hotkey');
const hkMsg = document.getElementById('hkmsg');
let profiles = [];
let hotkey = { ...DEFAULT_HK };

// ----- hotkey recorder -----
const MOD_CODES = ['ShiftLeft','ShiftRight','ControlLeft','ControlRight','AltLeft','AltRight','MetaLeft','MetaRight'];
const keyName = c => c.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad/, 'Num ');

function labelOf(h) {
  const parts = [];
  if (h.ctrl) parts.push('Ctrl');
  if (h.alt) parts.push('Alt');
  if (h.shift) parts.push('Shift');
  if (h.meta) parts.push('Meta');
  parts.push(keyName(h.code));
  return parts.join(' + ');
}
function showHotkey() { hkBox.value = hotkey.label; }

hkBox.addEventListener('focus', () => { hkBox.classList.add('rec'); hkBox.value = 'Press your combination…'; hkMsg.textContent = ''; });
hkBox.addEventListener('blur', () => { hkBox.classList.remove('rec'); showHotkey(); });
hkBox.addEventListener('keydown', e => {
  e.preventDefault();
  if (MOD_CODES.includes(e.code)) return;            // wait for the real key
  if (!(e.altKey || e.ctrlKey || e.metaKey)) {
    hkMsg.textContent = 'Include Alt, Ctrl or Meta so it does not trigger while typing.';
    return;
  }
  const h = { alt: e.altKey, ctrl: e.ctrlKey, shift: e.shiftKey, meta: e.metaKey, code: e.code };
  h.label = labelOf(h);
  hotkey = h;
  hkMsg.textContent = '';
  showHotkey();
  hkBox.blur();
});
document.getElementById('resetKey').onclick = () => { hotkey = { ...DEFAULT_HK }; hkMsg.textContent = ''; showHotkey(); };
document.getElementById('resetPos').onclick = () => {
  chrome.storage.local.set({ bubblePos: null }, () => flash('Bubble position reset ✓'));
};

// ----- profiles -----
function render() {
  list.innerHTML = '';
  profiles.forEach((p, i) => {
    const d = document.createElement('div');
    d.className = 'card';
    d.innerHTML = `
      <button class="danger" data-i="${i}">Delete</button>
      <label>Label (e.g. "Me", "John")</label><input type="text" data-k="label">
      <label>Account holder name</label><input type="text" data-k="name">
      <label>Routing number</label><input type="text" data-k="routing">
      <label>Account number</label><input type="text" data-k="account">
      <label>Type</label>
      <select data-k="type"><option value="checking">Checking</option><option value="savings">Savings</option></select>`;
    d.querySelectorAll('[data-k]').forEach(el => {
      el.value = p[el.dataset.k] || (el.dataset.k === 'type' ? 'checking' : '');
      el.oninput = el.onchange = () => (p[el.dataset.k] = el.value.trim());
    });
    d.querySelector('.danger').onclick = () => { profiles.splice(i, 1); render(); };
    list.appendChild(d);
  });
}

document.getElementById('add').onclick = () => {
  profiles.push({ label: '', name: '', routing: '', account: '', type: 'checking' });
  render();
};

function flash(msg) {
  const s = document.getElementById('status');
  s.textContent = msg;
  setTimeout(() => (s.textContent = ''), 2000);
}

document.getElementById('save').onclick = () => {
  chrome.storage.local.set({
    profiles,
    hotkey,
    showBubble: document.getElementById('showBubble').checked
  }, () => flash('Saved ✓'));
};

// ----- all open tabs -----
const bulkMsg = document.getElementById('bulkMsg');
const setBulk = msg => { bulkMsg.textContent = msg; };
const activeProfile = async () => {
  const { profiles: ps, active } = await chrome.storage.local.get({ profiles: [], active: 0 });
  return ps[active] || ps[0] || {};
};
const profileDetails = p => [
  `Label: ${p.label || '-'}`,
  `Account holder name: ${p.name || '-'}`,
  `Routing number: ${p.routing || '-'}`,
  `Account number: ${p.account || '-'}`,
  `Type: ${p.type || 'checking'}`
].join('\n');
const tabReport = results => results.map(r => `${r.title || 'Tab ' + r.tabId}: ${r.reason}`).join('\n');

document.getElementById('openAll').onclick = async () => {
  setBulk('Opening the redeem step…');
  const results = await chrome.runtime.sendMessage({ type: 'bankOpen' });
  const ok = results.filter(r => r.ok).length;
  setBulk(`Clicked "Redeem" in ${ok} tab(s). Each tab may show a warning; "Redeem anyway" is not clicked automatically, so handle it yourself, then press "Fill all open tabs".`);
};

document.getElementById('fillAll').onclick = async () => {
  setBulk('Filling open tabs…');
  const results = await chrome.runtime.sendMessage({ type: 'bankFill' });
  const ok = results.filter(r => r.ok).length;
  setBulk(`Filled ${ok} tab(s). Review them, then press "Submit filled tabs".\n` + tabReport(results.filter(r => r.ok === false)));
};

document.getElementById('submitAll').onclick = async () => {
  setBulk('Checking tabs…');
  const checks = await chrome.runtime.sendMessage({ type: 'bankCheck' });
  const ready = checks.filter(r => r.matches).length;
  if (!ready) {
    setBulk('No open tab is filled with the active profile. Press "Fill all open tabs" first.');
    return;
  }
  const p = await activeProfile();
  if (!confirm(`Click Transfer on ${ready} tab(s) using profile "${p.label || p.name || 'Profile'}"?\n\n${profileDetails(p)}\n\nThis submits real transfers and cannot be undone from here.`)) {
    setBulk('Cancelled. Nothing was submitted.');
    return;
  }
  setBulk('Submitting…');
  const results = await chrome.runtime.sendMessage({ type: 'bankSubmit' });
  const done = results.filter(r => r.ok).length;
  setBulk(`Transfer clicked on ${done} tab(s). Check each tab for the bank's confirmation.\n` + tabReport(results.filter(r => r.ok === false)));
};

chrome.storage.local.get({ profiles: [], hotkey: DEFAULT_HK, showBubble: true }, r => {
  hotkey = r.hotkey;
  showHotkey();
  document.getElementById('showBubble').checked = r.showBubble;
  profiles = r.profiles.length ? r.profiles
    : [{ label: 'Me', name: '', routing: '', account: '', type: 'checking' }];
  render();
});
