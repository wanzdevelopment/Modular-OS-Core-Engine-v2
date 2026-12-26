const seenIds = new Set();
const feedEl = document.getElementById('feed');
const emptyEl = document.getElementById('empty');
const countEl = document.getElementById('count');
const clearBtn = document.getElementById('clear');
let totalReceived = 0;

function appendEvent(eventName, payload) {
  if (emptyEl) emptyEl.style.display = 'none';
  totalReceived += 1;
  if (countEl) countEl.textContent = String(totalReceived);

  const row = document.createElement('div');
  row.className = 'row';

  const head = document.createElement('div');
  head.className = 'row-head';

  const meta = document.createElement('span');
  const nameEl = document.createElement('span');
  nameEl.className = 'event-name';
  nameEl.textContent = eventName;
  meta.appendChild(nameEl);
  meta.appendChild(document.createTextNode(`  src=${payload?.sender || 'unknown'}`));

  const time = document.createElement('span');
  time.textContent = new Date().toLocaleTimeString();

  head.appendChild(meta);
  head.appendChild(time);

  const msg = document.createElement('div');
  msg.className = 'msg';
  msg.textContent = typeof payload?.message === 'string' ? payload.message : JSON.stringify(payload ?? {});

  row.appendChild(head);
  row.appendChild(msg);
  feedEl.prepend(row);

  while (feedEl.children.length > 50) {
    feedEl.removeChild(feedEl.lastChild);
  }
}

if (clearBtn) {
  clearBtn.addEventListener('click', () => {
    totalReceived = 0;
    if (countEl) countEl.textContent = '0';
    Array.from(feedEl.querySelectorAll('.row')).forEach((el) => el.remove());
    if (emptyEl) emptyEl.style.display = 'block';
  });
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
