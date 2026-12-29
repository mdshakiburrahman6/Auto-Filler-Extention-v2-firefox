chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
chrome.runtime.onInstalled.addListener(d => {
  if (d.reason === 'install') chrome.runtime.openOptionsPage();
});

// Pause between submits so the bank site is not hit with many transfers at once
const SUBMIT_GAP_MS = 800;
const BULK_TYPES = ['bankFill', 'bankCheck', 'bankSubmit', 'bankOpen'];

// Ask every open tab's content script to act. Tabs without a bank form stay silent.
async function runAll(type) {
  const tabs = await chrome.tabs.query({});
  const results = [];
  for (const tab of tabs) {
    if (tab.id == null) continue;
    const res = await chrome.tabs.sendMessage(tab.id, { type }).catch(() => null);
    if (res) results.push({ tabId: tab.id, title: tab.title || '', ...res });
    if (type === 'bankSubmit' && res?.ok) {
      await new Promise(r => setTimeout(r, SUBMIT_GAP_MS));
    }
  }
  return results;
}

// Counters shown on the floating panel, kept in storage so every tab sees the same numbers
const EMPTY_STATS = { formTabs: 0, filled: 0, submitted: 0 };
async function bumpStats(patch) {
  const { bulk } = await chrome.storage.local.get({ bulk: EMPTY_STATS });
  await chrome.storage.local.set({ bulk: { ...EMPTY_STATS, ...bulk, ...patch } });
}

async function handle(type) {
  const results = await runAll(type);
  const ok = results.filter(r => r.ok).length;

  if (type === 'bankFill') {
    await bumpStats({ formTabs: results.length, filled: ok });
  } else if (type === 'bankCheck') {
    await bumpStats({ formTabs: results.length, filled: results.filter(r => r.matches).length });
  } else if (type === 'bankSubmit') {
    // Tabs that submitted are no longer "filled"; re-check so the counter reflects the page now
    const { bulk } = await chrome.storage.local.get({ bulk: EMPTY_STATS });
    const after = await runAll('bankCheck');
    await bumpStats({
      submitted: (bulk.submitted || 0) + ok,
      filled: after.filter(r => r.matches).length
    });
  }
  return results;
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!BULK_TYPES.includes(msg?.type)) return false;
  handle(msg.type).then(sendResponse, err => sendResponse([{ ok: false, reason: String(err) }]));
  return true;
});
