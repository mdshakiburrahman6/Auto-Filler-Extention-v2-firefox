(function () {
  'use strict';
  if (window.__bankAutofill) return;
  window.__bankAutofill = true;

  const DEFAULTS = {
    profiles: [], active: 0, showBubble: true, bubblePos: null,
    hotkey: { alt: true, ctrl: false, shift: false, meta: false, code: 'KeyF', label: 'Alt + F' }
  };
  let settings = { ...DEFAULTS };
  let bubble = null, menu = null, lastModal = null;

  const load = () => new Promise(resolve => {
    try {
      chrome.storage.local.get(DEFAULTS, s => {
        try {
          if (chrome.runtime.lastError || !s) return resolve(settings);
          settings = s;
          resolve(s);
        } catch (_) {
          resolve(settings);
        }
      });
    } catch (_) {
      // The extension may have been reloaded or disabled while this page was open.
      resolve(settings);
    }
  });
  const save = data => {
    try {
      chrome.storage.local.set(data, () => {
        try { void chrome.runtime.lastError; } catch (_) {}
      });
    } catch (_) {
      // Ignore writes from a stale content script after extension reload/disable.
    }
  };
  load();
  try {
    chrome.storage.onChanged.addListener(() => load().then(syncBubble));
  } catch (_) {
    // The page can outlive the extension context that injected this script.
  }

  // ---------- helpers ----------
  const visibleInputs = () => [...document.querySelectorAll(
    'input:not([type=radio]):not([type=checkbox]):not([type=hidden]):not([type=submit]):not([type=button])'
  )].filter(i => i.offsetParent !== null);

  const radioText = r =>
    (r.closest('label')?.innerText || r.parentElement?.innerText || '').trim();
  const findRadio = test =>
    [...document.querySelectorAll('input[type=radio]')].find(r => test(radioText(r)));
  const addNewRadio = () => findRadio(t => /add new bank account/i.test(t));

  const hasForm = () => {
    const txt = document.body.innerText || '';
    return (/routing number/i.test(txt) && visibleInputs().length >= 5) || !!addNewRadio();
  };

  const waitFor = async (cond, ms = 2500) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (cond()) return true;
      await new Promise(r => setTimeout(r, 80));
    }
    return cond();
  };

  const setValue = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    ['input', 'change', 'blur'].forEach(t => el.dispatchEvent(new Event(t, { bubbles: true })));
  };

  const scrollToBottom = () => {
    const root = document.scrollingElement || document.documentElement;
    const scrollable = [...document.querySelectorAll('body, body *')]
      .filter(el => {
        const overflowY = getComputedStyle(el).overflowY;
        return el.scrollHeight > el.clientHeight + 1 &&
          overflowY !== 'visible' && overflowY !== 'clip';
      })
      .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight))[0];

    window.scrollTo({ top: root.scrollHeight, behavior: 'smooth' });
    if (scrollable && scrollable !== root && scrollable !== document.body) {
      scrollable.scrollTo({ top: scrollable.scrollHeight, behavior: 'smooth' });
    }
  };

  // Put an element in the browser's "top layer": above every z-index, modals included
  const toTop = el => {
    el.setAttribute('popover', 'manual');
    document.body.appendChild(el);
    try { el.showPopover(); } catch (e) { el.style.zIndex = 2147483647; }
  };

  const toast = msg => {
    const t = document.createElement('div');
    t.textContent = msg;
    Object.assign(t.style, {
      inset: 'auto', margin: '0', border: 'none', position: 'fixed',
      right: '24px', bottom: '90px', background: '#222', color: '#fff',
      padding: '8px 14px', borderRadius: '8px', font: '14px sans-serif', overflow: 'visible'
    });
    toTop(t);
    setTimeout(() => t.remove(), 2500);
  };

  // ---------- fill ----------
  async function fill(index) {
    await load();
    const { profiles, active } = settings;
    if (!profiles.length) { toast('No profile saved. Click the extension icon.'); return; }
    const i = index ?? active;
    const p = profiles[i] || profiles[0];
    if (index != null) save({ active: index });

    const addNew = addNewRadio();
    if (addNew && !addNew.checked) addNew.click();

    const ready = await waitFor(() => visibleInputs().length >= 5);
    if (!ready) { toast('Form not found on this page'); return; }
    const inputs = visibleInputs();

    const vals = [p.name, p.routing, p.routing, p.account, p.account];
    inputs.slice(0, 5).forEach((el, n) => setValue(el, vals[n]));

    const want = (p.type || 'checking').toLowerCase();
    const typeRadio = findRadio(t => t.toLowerCase() === want);
    if (typeRadio && !typeRadio.checked) typeRadio.click();

    // Let the page finish reacting to the input events before measuring its scroll area.
    setTimeout(scrollToBottom, 150);

    toast(`Filled: ${p.label || p.name} ✓ Review, then click Transfer`);
  }

  // ---------- all-tabs actions (driven by background.js) ----------
  const fieldValues = p => [p.name, p.routing, p.routing, p.account, p.account];
  const currentProfile = () => settings.profiles[settings.active] || settings.profiles[0];
  const profileDetails = p => [
    `Label: ${p.label || '-'}`,
    `Account holder name: ${p.name || '-'}`,
    `Routing number: ${p.routing || '-'}`,
    `Account number: ${p.account || '-'}`,
    `Type: ${p.type || 'checking'}`
  ].join('\n');

  // True only when the five fields hold exactly this profile's values
  const formMatches = p => {
    const inputs = visibleInputs();
    if (inputs.length < 5) return false;
    const vals = fieldValues(p);
    return vals.every((v, n) => !!v && (inputs[n].value || '').trim() === v.trim());
  };

  const captchaPresent = () => !!document.querySelector(
    'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, .cf-turnstile'
  );

  // Exactly one visible, enabled button whose text is "Transfer"; otherwise null
  // The label is "Transfer" plus the amount, which changes, so match the start of the text.
  // Prefer a button inside the same form as the transfer fields.
  const findTransferButton = () => {
    const btns = [...document.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')]
      .filter(b => b.offsetParent !== null && !b.disabled)
      .filter(b => {
        const t = (b.innerText || b.value || '').trim();
        return /^transfer\b/i.test(t) && !/anyway/i.test(t);
      });
    const form = visibleInputs()[0]?.closest('form');
    const inForm = form ? btns.filter(b => form.contains(b)) : [];
    const pool = inForm.length ? inForm : btns;
    return pool.length === 1 ? pool[0] : null;
  };

  async function bulkAction(type) {
    const p = currentProfile();
    if (!p) return { ok: false, reason: 'No profile saved' };

    if (type === 'bankCheck') return { ok: true, matches: formMatches(p) };

    if (type === 'bankFill') {
      const addNew = addNewRadio();
      if (addNew && !addNew.checked) addNew.click();
      const ready = await waitFor(() => visibleInputs().length >= 5);
      if (!ready) return { ok: false, reason: 'Form fields not found' };
      const vals = fieldValues(p);
      visibleInputs().slice(0, 5).forEach((el, n) => setValue(el, vals[n]));
      const want = (p.type || 'checking').toLowerCase();
      const typeRadio = findRadio(t => t.toLowerCase() === want);
      if (typeRadio && !typeRadio.checked) typeRadio.click();
      return { ok: true, reason: 'Filled, not submitted' };
    }

    // bankSubmit: only tabs already filled with this profile, never twice
    if (window.__bankSubmitted) return { ok: false, reason: 'Already submitted in this tab' };
    if (!formMatches(p)) return { ok: false, reason: 'Not filled with the active profile' };
    if (captchaPresent()) return { ok: false, reason: 'CAPTCHA on page; submit this one by hand' };
    const btn = findTransferButton();
    if (!btn) return { ok: false, reason: 'Transfer button not found or ambiguous' };
    window.__bankSubmitted = true;
    btn.click();
    return { ok: true, reason: 'Transfer clicked' };
  }

  // Reward page, first state: click "Redeem $X USD" once. Never clicks "Redeem anyway".
  const findRedeemButton = () => {
    if (document.querySelector('dialog:modal')) return null;
    if (/redeem anyway/i.test(document.body.innerText || '')) return null;
    const btns = [...document.querySelectorAll('button, a, [role=button]')]
      .filter(b => b.offsetParent !== null && !b.disabled)
      .filter(b => /^\s*redeem\s+\$[\d.,]+\s*USD\s*$/i.test(b.innerText || ''));
    return btns.length === 1 ? btns[0] : null;
  };

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg?.type !== 'bankOpen') return false;
    const btn = findRedeemButton();
    if (!btn || window.__redeemClicked) return false;
    window.__redeemClicked = true;
    btn.click();
    sendResponse({ ok: true, reason: 'Opened the redeem step' });
    return false;
  });

  // Answer only in frames that actually contain the bank form
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!['bankFill', 'bankCheck', 'bankSubmit'].includes(msg?.type)) return false;
    if (!hasForm()) return false;
    (async () => {
      await load();
      sendResponse(await bulkAction(msg.type));
    })();
    return true;
  });

  // Bubble and hotkey both come here
  async function trigger() {
    await load();
    if (settings.profiles.length > 1 && bubble && !menu) return showMenu(settings.profiles);
    return fill();
  }

  // ---------- profile menu ----------
  function showMenu(profiles) {
    closeMenu();
    menu = document.createElement('div');
    Object.assign(menu.style, {
      inset: 'auto', margin: '0', position: 'fixed', background: '#fff', color: '#222',
      border: '1px solid #ccc', borderRadius: '8px', padding: '4px',
      font: '14px sans-serif', boxShadow: '0 4px 12px rgba(0,0,0,.25)', overflow: 'visible'
    });
    const r = bubble.getBoundingClientRect();
    menu.style.left = Math.max(8, Math.min(r.left - 150, innerWidth - 180)) + 'px';
    menu.style.top = Math.max(8, r.top - (profiles.length * 34 + 12)) + 'px';
    profiles.forEach((p, i) => {
      const b = document.createElement('div');
      b.textContent = p.label || p.name || ('Profile ' + (i + 1));
      Object.assign(b.style, { padding: '8px 14px', cursor: 'pointer', borderRadius: '6px', minWidth: '130px' });
      b.onmouseenter = () => (b.style.background = '#eef3fd');
      b.onmouseleave = () => (b.style.background = '');
      b.onclick = () => { closeMenu(); fill(i); };
      menu.appendChild(b);
    });
    toTop(menu);
  }
  const closeMenu = () => { menu?.remove(); menu = null; };

  // ---------- bubble ----------
  const BUBBLE_SIZE = 100;
  const clamp = (v, max) => Math.max(0, Math.min(v, max));

  function placeBubble() {
    if (!bubble) return;
    const pos = settings.bubblePos;
    if (pos) {
      Object.assign(bubble.style, {
        left: clamp(pos.left, innerWidth - BUBBLE_SIZE) + 'px',
        top: clamp(pos.top, innerHeight - BUBBLE_SIZE) + 'px',
        right: 'auto', bottom: 'auto'
      });
    } else {
      Object.assign(bubble.style, { left: 'auto', top: 'auto', right: '24px', bottom: '24px' });
    }
  }

  function makeBubble() {
    bubble = document.createElement('div');
    bubble.textContent = '⚡';
    Object.assign(bubble.style, {
      inset: 'auto', margin: '0', border: 'none', padding: '0', position: 'fixed',
      width: `${BUBBLE_SIZE}px`, height: `${BUBBLE_SIZE}px`, borderRadius: '50%', background: '#1a73e8',
      color: '#fff', fontSize: '44px', display: 'flex', alignItems: 'center',
      justifyContent: 'center', cursor: 'pointer', boxShadow: '0 4px 12px rgba(0,0,0,.3)',
      userSelect: 'none', overflow: 'visible'
    });
    placeBubble();
    syncTitle();

    let dragging = false, moved = false, offX = 0, offY = 0;
    bubble.addEventListener('mousedown', e => {
      dragging = true; moved = false;
      const r = bubble.getBoundingClientRect();
      offX = e.clientX - r.left; offY = e.clientY - r.top;
      e.preventDefault();
    });
    document.addEventListener('mousemove', e => {
      if (!dragging) return;
      moved = true;
      Object.assign(bubble.style, {
        left: clamp(e.clientX - offX, innerWidth - BUBBLE_SIZE) + 'px',
        top: clamp(e.clientY - offY, innerHeight - BUBBLE_SIZE) + 'px',
        right: 'auto', bottom: 'auto'
      });
    });
    document.addEventListener('mouseup', () => {
      if (!dragging) return;
      dragging = false;
      if (moved) {
        const r = bubble.getBoundingClientRect();
        save({ bubblePos: { left: Math.round(r.left), top: Math.round(r.top) } });
      } else {
        trigger();
      }
    });
    document.addEventListener('mousedown', e => {
      if (menu && !menu.contains(e.target) && e.target !== bubble) closeMenu();
    });
    toTop(bubble);
  }

  function syncTitle() {
    if (bubble) bubble.title = `Autofill bank form (${settings.hotkey.label})`;
  }
  function syncBubble() {
    syncTitle();
    placeBubble();
    if (bubble && !settings.showBubble) { bubble.remove(); bubble = null; closeMenu(); }
    if (!settings.showBubble) removePanel(); else renderPanel();
  }

  // ---------- all-tabs floating panel ----------
  let panel = null;
  const EMPTY_STATS = { formTabs: 0, filled: 0, submitted: 0 };
  const readStats = async () => (await chrome.storage.local.get({ bulk: EMPTY_STATS })).bulk;
  const panelMsg = t => { const m = panel?.querySelector('[data-msg]'); if (m) m.textContent = t; };
  const setBusy = on => panel?.querySelectorAll('button').forEach(b => { b.disabled = on; });

  function makePanel() {
    panel = document.createElement('div');
    Object.assign(panel.style, {
      inset: 'auto', margin: '0', position: 'fixed', left: '24px', bottom: '24px', width: '250px',
      background: '#fff', color: '#222', border: '1px solid #ccc', borderRadius: '12px', padding: '12px',
      font: '13px system-ui, sans-serif', boxShadow: '0 4px 14px rgba(0,0,0,.3)', overflow: 'visible'
    });
    panel.innerHTML = `
      <div style="font-weight:600;margin-bottom:6px">⚡ All open tabs</div>
      <div data-stats style="line-height:1.6"></div>
      <div style="display:flex;gap:6px;margin-top:10px">
        <button data-act="fill" style="flex:1;padding:8px;border:0;border-radius:6px;background:#1a73e8;color:#fff;cursor:pointer">Fill all</button>
        <button data-act="submit" style="flex:1;padding:8px;border:0;border-radius:6px;background:#b00020;color:#fff;cursor:pointer">Submit all</button>
      </div>
      <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
        <span data-msg style="color:#555;font-size:12px;max-width:160px"></span>
        <button data-act="reset" style="padding:4px 8px;border:0;border-radius:6px;background:#eee;cursor:pointer;font-size:12px">Reset</button>
      </div>`;
    panel.querySelector('[data-act=fill]').onclick = runPanelFill;
    panel.querySelector('[data-act=submit]').onclick = runPanelSubmit;
    panel.querySelector('[data-act=reset]').onclick = () => save({ bulk: EMPTY_STATS });
    toTop(panel);
    renderPanel();
  }

  function removePanel() { panel?.remove(); panel = null; }

  async function renderPanel() {
    if (!panel) return;
    const s = await readStats();
    panel.querySelector('[data-stats]').innerHTML =
      `Form tabs found: <b>${s.formTabs}</b><br>Filled: <b>${s.filled}</b><br>Submitted: <b>${s.submitted}</b>`;
  }

  async function runPanelFill() {
    setBusy(true); panelMsg('Filling open tabs…');
    const res = await chrome.runtime.sendMessage({ type: 'bankFill' }).catch(() => []);
    setBusy(false);
    panelMsg(`Filled ${res.filter(r => r.ok).length} of ${res.length} form tab(s). Review, then Submit all.`);
    renderPanel();
  }

  async function runPanelSubmit() {
    setBusy(true); panelMsg('Checking tabs…');
    const checks = await chrome.runtime.sendMessage({ type: 'bankCheck' }).catch(() => []);
    const ready = checks.filter(r => r.matches).length;
    if (!ready) {
      setBusy(false);
      panelMsg('No tab is filled with the active profile. Press Fill all first.');
      return;
    }
    await load();
    const p = currentProfile() || {};
    if (!confirm(`Click Transfer on ${ready} tab(s) using profile "${p.label || p.name || 'Profile'}"?\n\n${profileDetails(p)}\n\nThis submits real transfers and cannot be undone from here.`)) {
      setBusy(false);
      panelMsg('Cancelled. Nothing was submitted.');
      return;
    }
    panelMsg('Submitting…');
    const res = await chrome.runtime.sendMessage({ type: 'bankSubmit' }).catch(() => []);
    setBusy(false);
    panelMsg(`Transfer clicked on ${res.filter(r => r.ok).length} of ${ready} tab(s).`);
    renderPanel();
  }

  // ---------- hotkey ----------
  document.addEventListener('keydown', e => {
    const h = settings.hotkey;
    if (!h || e.code !== h.code) return;
    if (e.altKey !== h.alt || e.ctrlKey !== h.ctrl || e.shiftKey !== h.shift || e.metaKey !== h.meta) return;
    if (!hasForm()) return;
    e.preventDefault();
    e.stopPropagation();
    fill();
  }, true);

  // ---------- watch the page ----------
  setInterval(() => {
    const found = hasForm();
    if (found && settings.showBubble && !bubble) makeBubble();
    if (!found && bubble) { bubble.remove(); bubble = null; closeMenu(); }
    if (found && settings.showBubble && !panel) makePanel();
    if (!found && panel) removePanel();

    // If a modal dialog opened after the bubble, lift the bubble and panel above it again
    const modal = document.querySelector('dialog:modal');
    if (modal && modal !== lastModal) {
      for (const el of [bubble, panel]) {
        if (!el) continue;
        try { el.hidePopover(); el.showPopover(); } catch (e) {}
      }
    }
    lastModal = modal;
  }, 1000);
})();
