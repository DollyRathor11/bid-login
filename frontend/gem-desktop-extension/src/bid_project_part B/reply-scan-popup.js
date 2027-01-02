// Check Replies Now: starts the hourly Representation Replies scan at once and
// shows how the last scan went.
(() => {
  const STATE_KEY = 'gemRepresentationReplySync';
  const NOTE_KEY = 'gemRepresentationReplyAutoLast';
  // As REPLY_STALE_MS in background.js: no progress this long means it is over.
  const STALE_MS = 180000;
  const button = document.getElementById('replies-now');
  const output = document.getElementById('replies-state');
  let report = '';

  async function render() {
    const { [STATE_KEY]: state, [NOTE_KEY]: note } = await chrome.storage.local.get([STATE_KEY, NOTE_KEY]);
    const stateAt = Number(state?.updatedAt || 0);
    const active = ['starting', 'running'].includes(state?.status) && Date.now() - stateAt < STALE_MS;
    const useState = active || stateAt >= Number(note?.at || 0);
    const at = useState ? stateAt : Number(note?.at || 0);
    const stopped = useState && !active && ['starting', 'running'].includes(state?.status);
    const text = (useState ? state?.message : note?.message) || '';
    button.disabled = active;
    button.textContent = active ? 'Checking...' : 'Check Replies Now';
    output.className = `sync-state ${stopped ? 'failed' : useState ? state?.status || '' : ''}`;
    output.textContent = text
      ? `${stopped ? 'Stopped midway: ' : ''}${text} · Updated ${new Date(at).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}`
      : 'Not run yet on this Chrome.';
    report = [output.textContent, ...(state?.problems || []).map((item) => `${item.bidNo}: ${item.reason}`)].join('\n');
  }

  button.addEventListener('click', async () => {
    button.disabled = true;
    output.className = 'sync-state';
    output.textContent = 'Starting...';
    const reply = await chrome.runtime.sendMessage({ type: 'CHECK_REPLIES_NOW' }).catch((error) => ({ error: error.message }));
    if (!reply?.ok) {
      output.className = 'sync-state failed';
      output.textContent = reply?.error || 'The check could not start.';
      button.disabled = false;
    }
  });
  document.getElementById('replies-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(report); } catch { /* Select the text manually. */ }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes[STATE_KEY] || changes[NOTE_KEY])) render();
  });
  render();
})();
