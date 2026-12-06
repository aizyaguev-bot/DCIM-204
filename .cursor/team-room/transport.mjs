import http from 'node:http';

// Local monitoring only. A remote/cloud agent needs a bridge on its own machine.
export function endpoint() {
  const value = process.env.TEAM_ROOM_URL || 'http://127.0.0.1:4317';
  const url = new URL(value);
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
      || url.username || url.password) {
    throw new Error('TEAM_ROOM_URL must be an HTTP loopback address.');
  }
  url.pathname = '/api/events';
  url.search = '';
  url.hash = '';
  return url;
}

export function sendEvent(event, timeoutMs = 1000) {
  return new Promise((resolve, reject) => {
    let request;
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      request?.destroy();
      error ? reject(error) : resolve();
    };
    const deadline = setTimeout(() => finish(new Error('Monitoring timeout')), timeoutMs);
    try {
      const body = JSON.stringify(event);
      request = http.request(endpoint(), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
      }, (response) => {
        response.resume();
        // Receipt is enough; do not wait on a response body from the monitor.
        finish(response.statusCode >= 200 && response.statusCode < 300
          ? undefined : new Error('Monitoring endpoint rejected the event'));
      });
      request.on('error', finish);
      request.end(body);
    } catch (error) {
      finish(error);
    }
  });
}
