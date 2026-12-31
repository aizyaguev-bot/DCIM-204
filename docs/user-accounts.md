# User accounts and permissions

Account mode adds real server-side users, roles, profile/preferences and sessions.
It is opt-in to keep an existing VM's shared-password login working until both
frontend and backend are installed together. The HTML handoff's users and
passwords are not included. Accounts are stored in the same SQLite database as
devices, in new tables; existing device/inventory/monitoring data is preserved.

## Enable on the Linux VM after installation

The reviewed-release installer can enable accounts in the same transaction with
`--enable-accounts`. It tests account startup, real sign-in and authenticated APIs
in an isolated database before stopping the existing site. It preserves the
existing `.env` settings, backs up that file, sets `ACCOUNTS_ENABLED=true`, and
restores the previous configuration if deployment health checks fail. Health
checks use a local temporary session that expires in one minute and is deleted
after the check; users and passwords are not modified by those checks.

Merge `.env.accounts.example` into the existing project `.env`, set
`ACCOUNTS_ENABLED=true`, and restart the existing Lab Manager service. Keep the
existing `LAB_MANAGER_PASSWORD` configured for the first start. When the users
table is empty, it initializes one Admin using `ACCOUNTS_ADMIN_USERNAME` (default
`admin`) and that existing password. The password is hashed. Subsequent restarts
never reset users or passwords. If no initial password is configured, sign-in
reports that an administrator must initialize accounts; anonymous registration
cannot create the first account. Do not disable account mode as a logout method.

In account mode the old shared HTTP Basic password does not authorize API calls.
Sign in on the sign-in page. All application API reads require a session, including
inventory/layout reads that were public in legacy mode. Disabling account mode
restores the prior shared-password behavior but leaves account data in place.

## Users

**Admin › Users** (`/?tab=admin&section=users`, or **Manage users** in the account
menu) lists everybody who can sign in. Only an Admin sees the page.

- **Add user** asks for the full name, the username, the role and a temporary
  password, which is made up for you. The page then shows the address, the username
  and the password with **Copy sign-in details**, so that you can send them privately.
- At the first sign-in the person must choose a password of their own.
- Click a role in the list to change it.
- **Reset password** makes a new temporary password. It is shown only once; the
  database keeps nothing but its hash.
- The menu at the end of a row also has **End sessions**, **Disable** (or **Enable**)
  and **Remove**.
- The search field in the bar finds a user by name, username, email, role or status.

Every change asks first. A new role, a password reset, Disable and Remove also sign
the person out everywhere.

You cannot change your own role, or disable or remove your own account. Your own
password is changed in Account settings. The last active Admin stays one: the server
refuses to change that role and to disable or remove that account.

## The account menu

Your name at the right end of the bar opens the account menu: **Account settings**,
**Manage users** (only for an Admin) and **Sign out**. On a phone these entries are
the last ones in the menu of the bar.

**Account settings** (`/?tab=account`) has two parts:

- **You**: your name and email, **Change password** (it signs you out everywhere
  else), **Sign out other browsers** and **Sign out**. The username cannot be changed.
  Your role is shown there, and only an Admin can change it.
- **How the site behaves for you**: the **Start page** opens when you come to the site
  without a link to one of its pages. It can be Lab, Equipment, Power, Consoles,
  Scan & Track or Ping monitor. **Read the devices every** 5, 15, 30 or 60 seconds says
  how often the outlets and the console ports are read; it does not change the schedule
  of the ping checks. Both belong to your account, so they are the same in every browser.

Switching an outlet always asks first. There is no setting that turns the question off.

The 3D twin is switched off. When it is on, it uses the same sign-in, roles and
reading interval.

## Roles

- Viewer: reads device status, inventory, monitoring and history. Can manage their
  own profile/password/preferences. Cannot edit racks, change power, scan-write,
  change monitoring or open KVM sessions.
- Operator: Viewer access plus outlet actions, console access, label/mapping
  changes, inventory moves, rack layout/owners and monitoring configuration.
- Admin: Operator access plus device/rack creation/removal/configuration and
  account management. All role decisions are enforced on the server, including
  KVM GET console routes and WebSocket connection handshakes.

Self-registration is disabled by default. If approved for the lab, enable
`ACCOUNTS_REGISTRATION_ENABLED=true` to expose Create account. Self-registration
can only create Viewers; a lab admin assigns elevated roles.

## Sessions and password storage

Passwords use salted scrypt (`N=16384, r=8, p=5`). Sessions use random opaque tokens
in HttpOnly, SameSite=Lax cookies; only token hashes are saved in SQLite. Session
duration defaults to 12 hours. Set `ACCOUNTS_SECURE_COOKIE=true` when using HTTPS;
HTTPS requests also set Secure automatically. The existing plain-HTTP VM requires
it false until HTTPS is configured. Mutations require a session-bound CSRF header
and reject foreign browser origins. Login/register are rate-limited by username
and client address. Changing a password revokes other sessions and rotates the
current cookie and CSRF token.

"Keep me signed in" starts unticked; tick it to stay signed in. Such a session lasts
`ACCOUNTS_REMEMBER_DAYS` (365) and renews itself while it is used, so a browser
that is used stays signed in. Renewal is best effort: if the database cannot take
the write, the request still succeeds and renewal is tried again later. Kept
sessions end only when someone ends them:

- **Sign out other browsers** in Account settings ends every other session of your
  account; this browser stays signed in.
- **End sessions** on **Admin › Users** signs a user out on every browser and device
  without disabling the account or changing its password (a lost laptop, a
  replaced lab TV). Disable, a role change, a password reset and removal also end
  the user's sessions.

On plain HTTP the session cookie crosses the network unencrypted, and a copied
kept session stays valid (and renews) until it is ended as above. Serve the site
over HTTPS and set `ACCOUNTS_SECURE_COOKIE=true` to close that gap.

### The lab display TV

The entrance TV (`/?tab=display`, **Lab display** in the bar) only
reads. Create a dedicated Viewer account for it (for example `lab-display`) and
sign the TV in with "Keep me signed in" checked: it then stays signed in while the
display runs. A Viewer cannot switch power, so the browser at the door cannot
either; to retire or replace the TV, use End sessions or disable that one
account. Signed in with an Operator or Admin account, the display shows
"Signed in as Admin — use a Viewer account for this screen".

Implementation references: [OWASP password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html),
[sessions](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html),
and [CSRF prevention](https://cheatsheetseries.owasp.org/cheatsheets/Cross-Site_Request_Forgery_Prevention_Cheat_Sheet.html).

## Local preview and installation state

The design preview connected to the current VM uses its existing login and only
forwards allowlisted reads. That VM cannot show new account-management or email
delivery APIs until the backend update is installed. These new features are tested
against a separate temporary database with simulated hardware. No test sends
production power commands, changes production users or sends real email.

The deployment URL is http://ftlab.nvidia.com:8000/ (the existing
`yokbvdiprd955` VM). After an initial account-enabled installation, sign in as
`admin` (or the configured `ACCOUNTS_ADMIN_USERNAME`) with the existing site
password, then add the people of the team on **Admin › Users**.
