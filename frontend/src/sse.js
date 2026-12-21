// sse.js — SSE client for live updates (Section 20.3)
// connectSSE(token, handlers) where handlers is a map of event name -> callback
// Returns a cleanup function (disconnectSSE can also be used)

let _cleanup = null;

/**
 * @param {string} token - Bearer token
 * @param {Object} handlers - { alert, active_alerts, family_status, join_request, queue_update, unacknowledged }
 * @returns {Function} cleanup
 */
export function connectSSE(token, handlers = {}) {
  if (_cleanup) _cleanup();

  let reader;
  let buffer = '';
  let closed = false;

  const connect = async () => {
    try {
      const res = await fetch('/api/stream', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        if (!closed) setTimeout(connect, 5000);
        return;
      }

      reader = res.body.getReader();
      const decoder = new TextDecoder();

      let eventName = 'message';
      let dataLines = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done || closed) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          if (line.startsWith('event: ')) {
            eventName = line.slice(7).trim();
          } else if (line.startsWith('data: ')) {
            dataLines.push(line.slice(6));
          } else if (line === '') {
            if (dataLines.length > 0) {
              try {
                const data = JSON.parse(dataLines.join(''));
                handlers[eventName]?.(data);
              } catch {}
              eventName = 'message';
              dataLines = [];
            }
          }
        }
      }
    } catch {
      if (!closed) setTimeout(connect, 5000);
    }
  };

  connect();

  _cleanup = () => {
    closed = true;
    reader?.cancel().catch(() => {});
  };

  return _cleanup;
}

export function disconnectSSE(cleanup) {
  if (typeof cleanup === 'function') cleanup();
  else if (_cleanup) _cleanup();
  _cleanup = null;
}
