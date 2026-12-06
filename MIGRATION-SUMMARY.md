# DCIM-204 (Lab Manager) — סיכום פרויקט ומעבר למחשב חדש
נכתב: 2026-12-06

## 1. מהו הפרויקט
Lab Manager / DCIM-204: מערכת ניהול למעבדה (Lab 204). רשימת ציוד לפי ארונות ושלפים, בעלים (owners),
מכשירי PDU ו-KVM, ניטור ping והתראות במייל, חשבונות משתמשים, וקונסולת KVM דרך proxy.
האתר בעברית/אנגלית; טקסט ה-UI נשאר באנגלית, והתקשורת עם הבעלים רק בעברית.

## 2. מבנה
| תיקייה | תוכן |
|---|---|
| `backend/` | FastAPI + SQLite/SQLAlchemy; `app/routers/` (devices, kvms, pdus, kvm_proxy, pxe, pdu_maintenance), `drivers/` (raritan_kvm ועוד), `tests/` |
| `frontend/` | React + Vite; `src/pages`, `src/components`, `src/api`; `dist/` נכלל ב-git בכל release |
| `lab-twin/` | תאום תלת-ממדי (Three.js). **כבוי** מאז v2.46.20 (דגל `TWIN_ENABLED`); לא לגעת אלא אם הבעלים מבקש |
| `scripts/` | `install-monitoring.py`, `lab-service.py`, `vm-auto-update.py` |
| `tools/` | `team-room.mjs`, `codex-worker.mjs` (סקירת Codex לקריאה בלבד) |
| `docs/` | runbook ל-VM, user-accounts, ping-monitoring, ai-team/ ועוד |
| `.claude/agents/`, `.cursor/agents/` | הגדרות התפקידים של הצוות (dcim-team-lead, backend, frontend, qa, release…) |

## 3. מצב נוכחי (חשוב)
- ענף: `feat/lab-manager-v3-accounts`. ה-remote הראשי `origin` (חשבון aizyaguev-bot/DCIM-204); יש גם remote בשם `backup`.
- **התיקייה המקומית ישנה יותר מ-origin.** ב-origin יש עבודה עד **v2.47.1 (26.11.2026)**: טאב Manage, חלון לכל פריט,
  Delete/Restore, סנכרון חי בכל המסכים, 3D כבוי, VM auto-update. המקומי הכיל גרסה v2.37.1 + שינויים שלא נשמרו.
- ב-6.12.2026 נעשה commit מקומי (`973b173`) של כל העבודה הלא שמורה: PXE (התקנה מרחוק, מצב סימולציה),
  תחזוקת PDU, כלי הצוות ועוד. **הוא לא נדחף**, כי ה-origin התקדם ודחיפה רגילה נדחתה (נדרש מיזוג; force אסור).
- צפויים קונפליקטים במיזוג ב: `backend/app/routers/kvm_proxy.py`, הטסטים שלו, `CHANGELOG.md`, `backend/version.txt`, `frontend/dist`.

## 4. מה עוד פתוח
| משימה | מצב |
|---|---|
| PXE (התקנה מרחוק) | קיים רק ב-commit המקומי. סימולציה עובדת; החיבור האמיתי ל-Raritan לא נבדק מול מכשיר. ברירת מחדל `PXE_ENABLED` כבוי |
| מיזוג ה-snapshot עם origin | נדרש לפני שחרור; לפתור קונפליקטים ידנית |
| בדיקת חומרה אמיתית ל-PXE | ממתינה שהבעלים יבחר מחשב ייעודי |
| חדר הצוות (overview) | תוכנן, לא נבנה |

## 5. כללי עבודה
- הבעלים מדבר רק עם הסוכן הראשי (team lead); עברית לבעלים.
- עבודה אוטונומית; לשאול רק על סוד שחסר או פעולה בלתי הפיכה מחוץ לריפו.
- אין force-push. אחרי כל שינוי מאומת: העלאת גרסה + CHANGELOG + commit + push ל-`feat/lab-manager-v3-accounts` + אימות ב-VM דרך `/api/version`.
- ה-VM (Linux) מושך עדכונים לבד (`scripts/vm-auto-update.py`); SSH חסום.
- לא להדפיס סודות. `.env`, `.team/`, `.agents/`, `.claude/settings.local.json` לא ב-git.

## 6. הרצה ובדיקות
- Python: `.venv\Scripts\python.exe`. טסטים מתוך `backend/`:
  `..\.venv\Scripts\python.exe -m pytest tests -q -p no:cacheprovider --ignore=tests/test_kvm_regression.py`
  (בלי משתני `ACCOUNTS_*`, `PING_MONITOR_ENABLED`, `EMAIL_ALERTS_ENABLED` בסביבה).
- Frontend מתוך `frontend/`: `npm ci`, `npm run test:inventory`, `npm run build`.
- הרצה מקומית: `start.bat` / `dev.bat`.

## 7. הקמה במחשב החדש (צעד אחר צעד)
1. התקן: Git, Python 3, Node.js, Claude Code, ו-Codex (`npm i -g @openai/codex`).
2. `git clone https://github.com/aizyaguev-bot/DCIM-204.git` ואז `git checkout feat/lab-manager-v3-accounts` (זו הגרסה העדכנית, v2.47.1).
3. את ה-snapshot הישן (`973b173`) להביא רק אם צריך את ה-PXE: העבר אותו מהמחשב הישן (או מענף גיבוי, אם נדחף) והשווה/מזג ידנית.
4. העתק ידנית מהמחשב הישן (לא ב-git): `%USERPROFILE%\.claude\` (skills, זיכרון), `.team\`, `.agents\`, וכל קובץ `*.local.*` (למשל `.team/ops/release.local.json`).
5. צור venv: `python -m venv .venv` ואז `.venv\Scripts\pip install -r backend\requirements.txt`; `cd frontend && npm ci`.
6. הרץ את הטסטים (סעיף 6) לאימות.
7. פתח Claude Code בתיקייה והתחל בהנחיה: "קרא את MIGRATION-SUMMARY.md, ORCA-HANDOFF.md, CLAUDE.md ו-AGENTS.md והמשך כ-dcim-team-lead".
