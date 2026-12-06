import { randomUUID } from 'node:crypto';
import { sendEvent } from './transport.mjs';

const statuses = new Set(['working', 'thinking', 'reviewing', 'blocked', 'done', 'idle']);
const allowed = new Set(['agent', 'name', 'role', 'session', 'parent', 'status', 'message', 'task', 'file', 'progress']);
const options = {};

try {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 2) {
    const key = args[i]?.replace(/^--/, '');
    if (!args[i]?.startsWith('--') || !allowed.has(key) || args[i + 1] === undefined) {
      throw new Error('Use --agent ID --status STATUS --message TEXT, with optional --name, --role, --session, --parent, --task, --file, --progress.');
    }
    options[key] = args[i + 1];
  }
  if (!options.agent || !statuses.has(options.status) || !options.message) {
    throw new Error('--agent, valid --status, and --message are required.');
  }
  const text = (value, limit) => value?.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limit);
  const event = { eventId: randomUUID(), agentId: text(options.agent, 120),
    status: options.status, message: text(options.message, 300) };
  for (const [key, field, limit] of [
    ['name', 'name', 80], ['role', 'role', 80], ['session', 'sessionId', 120],
    ['parent', 'parentId', 120], ['task', 'task', 200], ['file', 'file', 240],
  ]) if (options[key]) event[field] = text(options[key], limit);
  if (options.progress !== undefined) {
    const value = Number(options.progress);
    if (!Number.isFinite(value) || value < 0 || value > 100) throw new Error('--progress must be 0..100.');
    event.progress = value;
  }
  await sendEvent(event);
  process.stdout.write('Team Room: update delivered.\n');
} catch (error) {
  // Reporting failure is visible, but must not stop the development task.
  process.stderr.write(`Team Room: ${error.message}\n`);
  process.exitCode = 0;
}
