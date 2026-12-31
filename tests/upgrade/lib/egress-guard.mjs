// Loopback-only networking for the verification runner process. Every outgoing TCP connection must reach
// 127.0.0.0/8 or ::1, including names resolved through a custom lookup (SNI fixtures map their host to 127.0.0.1).
import dns from 'node:dns';
import net from 'node:net';

export function isLoopback(address) {
  if (net.isIPv4(address)) return address.startsWith('127.');
  if (net.isIPv6(address)) return address === '::1' || address.toLowerCase().startsWith('::ffff:127.');
  return false;
}

function blocked(host, onBlocked) {
  onBlocked(host);
  const error = new Error(`verify egress guard: connection to ${host} refused (loopback only)`);
  error.code = 'EVERIFYEGRESS';
  return error;
}

function guardLookup(lookup, onBlocked) {
  if (lookup.__verifyGuard) return lookup;
  const guarded = (hostname, lookupOptions, done) => {
    if (typeof lookupOptions === 'function') { done = lookupOptions; lookupOptions = {}; }
    lookup(hostname, lookupOptions, (error, address, family) => {
      if (error) return done(error);
      const addresses = Array.isArray(address) ? address.map(entry => entry.address) : [address];
      const outside = addresses.find(entry => !isLoopback(entry));
      if (outside) return done(blocked(`${hostname} (${outside})`, onBlocked));
      return done(null, address, family);
    });
  };
  guarded.__verifyGuard = true;
  return guarded;
}

export function installEgressGuard(onBlocked) {
  if (net.Socket.prototype.connect.__verifyGuard) return;
  const original = net.Socket.prototype.connect;
  function guardedConnect(...args) {
    let options;
    if (Array.isArray(args[0])) {
      options = args[0][0]; // net.connect() passes its internally normalized [options, callback]
    } else if (args[0] !== null && typeof args[0] === 'object') {
      options = args[0];
    } else if (typeof args[0] === 'string' && Number.isNaN(Number(args[0]))) {
      return original.apply(this, args); // named pipe / unix socket
    } else {
      const callback = args.find(arg => typeof arg === 'function');
      const host = typeof args[1] === 'string' ? args[1] : undefined;
      return guardedConnect.call(this, { port: args[0], host }, callback);
    }
    if (!options || options.path) return original.apply(this, args);
    const host = options.host ?? 'localhost';
    if (net.isIP(host)) {
      if (!isLoopback(host)) {
        const error = blocked(host, onBlocked);
        process.nextTick(() => this.destroy(error));
        return this;
      }
      return original.apply(this, args);
    }
    // Mutated in place: the normalized array carries an internal marker that a copy would lose.
    options.lookup = guardLookup(options.lookup ?? dns.lookup, onBlocked);
    return original.apply(this, args);
  }
  guardedConnect.__verifyGuard = true;
  net.Socket.prototype.connect = guardedConnect;
}
