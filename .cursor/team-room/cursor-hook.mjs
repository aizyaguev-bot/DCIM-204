import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { sendEvent } from './transport.mjs';

const permissionHooks = new Set([
  'preToolUse', 'subagentStart', 'beforeShellExecution', 'beforeMCPExecution',
  'beforeReadFile', 'beforeTabFileRead',
]);

export function hookResponse(hook) {
  if (hook === 'beforeSubmitPrompt') return { continue: true };
  return permissionHooks.has(hook) ? { permission: 'allow' } : {};
}

const cleanId = (value) => typeof value === 'string'
  ? value.replace(/[^a-zA-Z0-9_.:-]/g, '_').slice(0, 120) : '';
const cleanKind = (value) => typeof value === 'string'
  ? value.replace(/[^a-zA-Z0-9_.:-]/g, '').slice(0, 64) : '';

function relativeFile(input) {
  if (typeof input.file_path !== 'string') return undefined;
  // Never transmit the user's home path. No file contents or edits are read.
  const platformPath = /^[a-z]:[\\/]/i.test(input.file_path) ? path.win32 : path;
  const roots = Array.isArray(input.workspace_roots) ? input.workspace_roots : [];
  for (const root of roots) {
    if (typeof root !== 'string') continue;
    const relative = platformPath.relative(root, input.file_path);
    if (relative && relative !== '..' && !relative.startsWith(`..${platformPath.sep}`)
        && !platformPath.isAbsolute(relative)) return relative.replaceAll('\\', '/').slice(0, 240);
  }
  return platformPath.basename(input.file_path).slice(0, 240) || undefined;
}

function toolLabel(input) {
  const name = cleanKind(input.tool_name);
  const known = { Shell: 'פעולה בטרמינל', Read: 'קריאת קובץ', Write: 'עריכת קובץ',
    Grep: 'חיפוש בקוד', Delete: 'פעולת קבצים', Task: 'חלוקת עבודה לסוכן משנה' };
  if (known[name]) return known[name];
  if (name.startsWith('MCP:')) return 'פעולת כלי חיצוני';
  return 'פעולת כלי';
}

export function mapHook(input, hook) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const conversation = cleanId(input.conversation_id || input.session_id);
  const explicitSubagent = cleanId(input.subagent_id);
  const parentConversation = cleanId(input.parent_conversation_id);
  if (!conversation && !explicitSubagent) return null;

  const event = {
    eventId: randomUUID(),
    agentId: `cursor:${explicitSubagent || conversation}`,
    sessionId: parentConversation || conversation || explicitSubagent,
    status: 'working',
    message: '',
  };
  if (parentConversation) event.parentId = `cursor:${parentConversation}`;
  const kind = cleanKind(input.subagent_type) || 'generalPurpose';

  switch (hook) {
    case 'sessionStart':
      event.name = 'סוכן Cursor'; event.role = 'ניהול פיתוח';
      event.status = 'idle'; event.message = 'נפתחה שיחת פיתוח'; break;
    case 'beforeSubmitPrompt':
      event.status = 'thinking'; event.message = 'התקבלה משימה חדשה'; break;
    case 'preToolUse':
      event.message = `התחיל: ${toolLabel(input)}`; break;
    case 'postToolUse':
      event.message = `הסתיים: ${toolLabel(input)}`; break;
    case 'postToolUseFailure':
      event.status = input.is_interrupt ? 'idle' : 'blocked';
      event.message = input.is_interrupt ? 'הפעולה נעצרה לבקשת המשתמש'
        : input.failure_type === 'permission_denied' ? 'הפעולה ממתינה להרשאה'
        : input.failure_type === 'timeout' ? 'פעולת כלי חרגה מזמן ההמתנה' : 'פעולת כלי נכשלה';
      break;
    case 'beforeShellExecution': event.message = 'התחילה פעולה בטרמינל'; break;
    case 'afterShellExecution': event.message = 'הסתיימה פעולה בטרמינל'; break;
    case 'beforeMCPExecution': event.message = 'התחילה פעולת כלי חיצוני'; break;
    case 'afterMCPExecution': event.message = 'הסתיימה פעולת כלי חיצוני'; break;
    case 'beforeReadFile':
      event.message = 'קורא קובץ'; event.file = relativeFile(input); break;
    case 'afterFileEdit':
      event.message = 'עודכן קובץ'; event.file = relativeFile(input); break;
    case 'subagentStart':
      if (!explicitSubagent) return null;
      event.name = `סוכן משנה · ${kind}`; event.role = 'סוכן משנה';
      event.message = 'סוכן משנה קיבל עבודה'; break;
    case 'subagentStop':
      if (!explicitSubagent) {
        // The documented stop payload does not guarantee subagent_id. Do not
        // incorrectly finish the parent or guess which parallel child ended.
        event.agentId = `cursor:unlinked:${conversation}`;
        event.name = 'אירוע סוכן משנה ללא שיוך'; event.role = 'אירוע מערכת';
        delete event.parentId;
      }
      event.status = input.status === 'completed' ? 'done'
        : input.status === 'aborted' ? 'idle' : 'blocked';
      event.message = input.status === 'completed' ? 'סוכן משנה סיים'
        : input.status === 'aborted' ? 'עבודת סוכן משנה בוטלה' : 'סוכן משנה דיווח על כשל';
      if (!explicitSubagent) event.message += ' · Cursor לא מסר מזהה לשיוך';
      break;
    case 'afterAgentResponse':
      event.message = 'נשלח עדכון בשיחת Cursor'; break;
    case 'afterAgentThought':
      // This receipt is after a thinking block, not evidence of current thinking.
      event.message = 'הסתיים שלב תכנון'; break;
    case 'preCompact':
      event.message = 'מתבצע סיכום הקשר העבודה'; break;
    case 'stop':
      event.status = input.status === 'completed' ? 'done'
        : input.status === 'aborted' ? 'idle' : 'blocked';
      event.message = input.status === 'completed' ? 'הסוכן סיים את סבב העבודה'
        : input.status === 'aborted' ? 'סבב העבודה נעצר' : 'סבב העבודה הסתיים בשגיאה';
      break;
    case 'sessionEnd':
      event.status = input.reason === 'error' ? 'blocked'
        : input.reason === 'completed' ? 'done' : 'idle';
      event.message = 'שיחת הפיתוח נסגרה'; break;
    default: return null;
  }
  return event;
}

async function main() {
  let hook = process.argv[2] || '';
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    // Valid permission JSON is essential even when monitoring fails.
    process.stdout.write(`${JSON.stringify(hookResponse(hook))}\n`, () => process.exit(0));
  };
  const timer = setTimeout(finish, 1000);
  try {
    let raw = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) {
      raw += chunk.toString('utf8');
      if (Buffer.byteLength(raw) > 1024 * 1024) throw new Error('Oversize input');
    }
    const input = JSON.parse(raw);
    hook ||= typeof input.hook_event_name === 'string' ? input.hook_event_name : '';
    const event = mapHook(input, hook);
    if (event) await sendEvent(event, 850);
  } catch {
    // A closed dashboard, invalid stdin, or monitoring bug never blocks Cursor.
  } finally {
    clearTimeout(timer);
    finish();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  await main();
}
