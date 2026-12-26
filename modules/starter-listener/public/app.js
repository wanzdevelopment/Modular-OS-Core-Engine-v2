const seenIds = new Set();
const feedEl = document.getElementById('feed');
const emptyEl = document.getElementById('empty');

function appendEvent(eventName, payload) {
  if (emptyEl) emptyEl.style.display = 'none';

  const item = document.createElement('div');
  item.className = 'item';

  const meta = document.createElement('div');
  meta.className = 'meta';

  const source = document.createElement('strong');
  source.style.color = '#34d399';
  source.textContent = `${eventName} • ${payload?.sender || 'unknown'}`;

  const time = document.createElement('span');
  time.textContent = new Date().toLocaleTimeString();

  meta.appendChild(source);
  meta.appendChild(time);

  const msg = document.createElement('div');
  msg.className = 'msg';
  msg.textContent = typeof payload?.message === 'string' ? payload.message : JSON.stringify(payload ?? {});

  item.appendChild(meta);
  item.appendChild(msg);
  feedEl.prepend(item);

  while (feedEl.children.length > 30) {
    feedEl.removeChild(feedEl.lastChild);
  }
}

window.addEventListener('message', (event) => {
  if (event.source !== window.parent) return;
  const data = event.data;
  if (!data || data.type !== 'MODULAR_OS_EVENT' || data.eventName !== 'STARTER_MESSAGE_SENT') return;

  if (data.id) {
    if (seenIds.has(data.id)) return;
    seenIds.add(data.id);
    if (seenIds.size > 200) {
      seenIds.delete(seenIds.values().next().value);
    }
  }

  appendEvent(data.eventName, data.payload);
});
