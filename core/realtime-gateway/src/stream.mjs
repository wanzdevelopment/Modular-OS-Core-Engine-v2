import { canReceiveEvent } from './auth.mjs';

export const STREAM_ID_RE = /^\d+-\d+$/;
export const DEFAULT_STREAM_KEY = 'modular_os_events_stream';

export function formatSseEvent(rawMessage, streamId = null) {
  const idLine = streamId && STREAM_ID_RE.test(String(streamId)) ? `id: ${streamId}\n` : '';
  return `${idLine}event: MODULAR_OS_EVENT\ndata: ${rawMessage}\n\n`;
}

function extractStreamPayload(fields) {
  if (!Array.isArray(fields)) return null;
  for (let i = 0; i + 1 < fields.length; i += 2) {
    if (fields[i] === 'data' && typeof fields[i + 1] === 'string') {
      return fields[i + 1];
    }
  }
  return null;
}

/**
 * Replay missed events from Redis Stream after Last-Event-ID while enforcing per-client scope ACLs.
 */
export async function replayMissedEvents({
  redisCmd,
  streamKey = DEFAULT_STREAM_KEY,
  lastEventId,
  client,
  writeSafe,
  count = 100,
}) {
  if (!lastEventId || !STREAM_ID_RE.test(String(lastEventId))) {
    return 0;
  }

  let entries;
  try {
    entries = await redisCmd.send(['XRANGE', streamKey, `(${lastEventId}`, '+', 'COUNT', String(count)]);
  } catch (err) {
    console.warn('[realtime-gateway] Stream replay failed:', err.message);
    return 0;
  }

  if (!Array.isArray(entries)) return 0;

  let replayed = 0;
  for (const entry of entries) {
    if (!Array.isArray(entry) || entry.length < 2) continue;
    const [streamId, fields] = entry;
    const raw = extractStreamPayload(fields);
    if (!raw) continue;

    let eventData;
    try {
      eventData = JSON.parse(raw);
    } catch {
      continue;
    }

    if (!canReceiveEvent(client.user, eventData)) continue;
    if (writeSafe(client, formatSseEvent(raw, streamId))) {
      replayed++;
    }
  }

  return replayed;
}
