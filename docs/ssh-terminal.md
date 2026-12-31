# Browser SSH terminal

An Operator can open a terminal to a lab server in the browser. The VM connects to that server on port 22 the same way
`ssh root@server` does in the shell of the VM account that runs Lab Manager. No password is needed or asked for. Only
servers the site already knows (from the Ping monitor and from the names on PDU outlets and KVM ports) can be reached, and
only while SSH is allowed for them (section 4). The browser never chooses a host, a port or a key. Every session is logged
without its contents.

The site can also tell who uses a server over SSH, what was left running on it, or that it is free: an option that is off
until an Admin turns it on (section 8a).

All commands below run on the VM as the account that owns `~/DCIM-204`, unless a step says "on the server".

## 1. Before you start

- **User accounts must be on** (`ACCOUNTS_ENABLED=true`). With one shared password the site opens no terminal.
- **The site runs on plain HTTP.** Everything typed into the terminal (including any `sudo` password) and everything the
  server prints travels between the browser and the VM unencrypted, so anyone on that network path could read or change it.
  The terminal therefore stays off until the owner accepts this risk. Add this line to the VM's `.env`:

  ```bash
  SSH_ALLOW_INSECURE_TRANSPORT=true
  ```

  Then restart the site with `backend/.venv/bin/python scripts/lab-service.py restart`. Without the line every SSH button
  is off, and the SSH settings name the missing line. Keep the line when the site gets HTTPS: this version opens no
  terminal without it.
- **The SSH package (`asyncssh`) must be installed** in the VM's venv. The installer adds it automatically (section 9).
  Until it is installed, SSH is off and the SSH settings say that SSH support is not installed on the Lab Manager server.
  The rest of the site keeps working.

## 2. Who can do what

| Role | Can |
|---|---|
| Viewer | No SSH button and no SSH settings. While SSH use is on, see which servers are in use and which are free (section 8a). See which [PXE image](pxe-images.md) every server has |
| Operator | Open terminals, read the SSH settings, and copy the command that installs the key on a server that refused the sign-in. Check the SSH use now, and name the addresses people connect from. Have the PXE images read, and burn one on a server that an Admin named for it |
| Admin | Everything an Operator can, plus change the SSH settings, turn SSH use on or off, get the commands that install the key on servers or remove it, name the servers that may be burnt, end all sessions and read the audit log |

Making or replacing the key, accepting or confirming a host key and ending all sessions each ask for the Admin's password
again.

Every Operator signs in to a server as the same remote account. The server cannot tell Operators apart, so the site's audit
log is the only per-person record.

## The SSH settings

They are under **Admin › SSH**. The first line says whether SSH works, how many servers can be opened and how Lab Manager
signs in. Under it stands one of six parts. Choose the part at the left; on a phone, in the menu above it.

| Part | What is there |
|---|---|
| **Servers** | Every known server: its address, its SSH user, whether it is allowed and, for an Admin, its last session. **Test** opens its terminal in a new tab. What has to be put right stands above the table |
| **SSH use** | Who uses the servers over SSH: the option, the last check, the servers that could not be read, and the addresses people connect from (section 8a) |
| **Sign-in keys** | **Sign in with** (section 3a), the **Lab Manager key** (section 3) and, for an Admin, the commands that install it on servers or remove it (sections 4 and 7) |
| **Allowed networks** | The servers that are left out because of their address, each with the reason, and the lab networks (section 3b) |
| **Host keys** | How the site knows that it talks to the right server (sections 5 and 6) |
| **Audit log** | For an Admin: the newest 200 sessions and changes, and the button that ends every open session (sections 7 and 8) |

An Operator sees the first five parts, and changes nothing there but the names of the addresses under **SSH use**. What an
Admin changes in the table of servers is saved together, with **Save changes** at the bottom of the page. The search field in
the bar filters the servers, the addresses, the host keys or the log.

Each part has an address: `/?tab=admin&section=ssh` is Servers; add `&show=use`, `keys`, `networks`, `host-keys` or `log` for
the others.

## The terminal page

A server's **SSH** button (on the Lab page, in Equipment, beside its console and in its window) opens its terminal in a new
tab. The page connects at once when SSH is available for that server. When it is not, the page says why and does not
connect; **Check again** asks once more, and an Admin gets **Open the SSH settings**. After a session closes,
**Reconnect** opens a new one. **Close** ends the session and closes the tab.

A terminal starts only the remote account's login shell. Lab Manager types nothing into it and writes nothing on the server.

The site also runs commands of its own on the servers. Two of them only read: the check of SSH use, which is off until an Admin
turns it on (section 8a), and the reading of the [PXE images](pxe-images.md), which runs when an Operator asks for it and once a
day while the check of SSH use is on. Only when the VM has no way of its own to the PXE server, one of the servers also fetches
the PXE menu for it. The third one changes a server: **Burn** installs an image of the PXE menu on it and erases what it had
([PXE images](pxe-images.md), section 7). It runs only on the servers that an Admin named for it, and only when an Operator asks
for it with the server's name and their own password.

## 3. The Lab Manager key

Lab Manager can have a key of its own. It is used only with the second and third choice of section 3a. An Admin presses
**Generate key** under **Sign-in keys** and confirms with the password. The key is created on the VM in
`~/DCIM-204/backend/ssh/`. The folder is mode 0700 and the private key is mode 0600. The key comment has the fixed form
`dcim-204-<yyyymmdd>-<6 hex>`, for example `dcim-204-20261021-3fa9c1`; write it down, because revoking by comment uses it
(section 7).

The private key is not encrypted on disk. Three safeguards protect it:

- It is never in Git, never sent by the API, and never copied into installer backups (`.monitor-backups/`). A test checks
  the backup rule.
- The `from="<VM IP>"` option (section 4) means a stolen copy is useless from any other machine.
- You never copy it anywhere else.

## 3a. Which keys a terminal uses

The owner's servers already accept the VM account's own sign-in: on the VM, `ssh root@server` works without a password.
The site therefore signs in the same way. Under **Sign-in keys**, **Sign in with** offers three choices; an Admin picks one
and presses **Save sign-in keys**:

| Choice | How a terminal signs in |
|---|---|
| **This VM's ssh command (same as typing ssh on the VM)**, the default (`system` in the API) | Lab Manager runs the VM's own OpenSSH client (`ssh`, found on `PATH`, or `SSH_CLIENT_PATH`) as the account that runs Lab Manager, inside a terminal (PTY). Its `~/.ssh/config` and `/etc/ssh/ssh_config`, its key files, its ssh-agent, its Kerberos tickets and its `~/.ssh/known_hosts` work as they do in the shell (section 3b). The Lab Manager key is not used |
| **VM account key files** (`vm`) | Lab Manager itself reads the key files that `IdentityFile` lines name for this server (section 3c), then `~/.ssh/id_ed25519`, `~/.ssh/id_ecdsa`, `~/.ssh/id_rsa` of the account running Lab Manager (each one that exists and can be used, and only once), then the Lab Manager key from section 3 |
| **Only the Lab Manager key** (`site`) | Only the Lab Manager key |

Settings that were saved before **This VM's ssh command** existed now use it, with every lab server allowed (section 3b);
servers an Admin turned off stay off. An Admin can still choose another one, and that choice is kept.

### 3b. This VM's ssh command

- **Nothing to press.** Every known server in the lab networks is allowed by itself; nobody has to check addresses or
  confirm a host key. To turn a server off, an Admin takes its tick away under **Servers** and saves. A server with the
  same address is then off too (section 4).
- **Only lab networks.** So that an Operator cannot point the site at an arbitrary machine, a server is reached only when
  every address its saved host resolves to is inside the lab networks: the /24 (IPv4) or /64 (IPv6) around every saved PDU
  and KVM address, plus the networks in the optional setting `SSH_ALLOWED_NETWORKS` (separated by commas, for example
  `SSH_ALLOWED_NETWORKS=10.20.0.0/16,fd00:1::/48`; restart the site after a change). Addresses in the Ping monitor do not
  count, because an Operator can add those. The networks are worked out again at most every 60 seconds. A server outside
  them shows **Outside the lab networks**, and one whose name the VM cannot resolve shows **Address not found**; neither is
  allowed. The part **Allowed networks** lists both with the reason, and the networks of the PDUs and KVMs, but not the
  ones from the setting. Loopback, link-local, multicast and the VM's own addresses stay refused (section 4).
- **The exact command.** No shell is involved; the arguments are fixed:
  `ssh -tt -p 22 -o HostName=<checked address> -o BatchMode=yes -o ConnectTimeout=<SSH_CONNECT_TIMEOUT_SECONDS>
  -o ServerAliveInterval=30 -o StrictHostKeyChecking=accept-new -o ForwardAgent=no -o ForwardX11=no
  -o ClearAllForwardings=yes -o PermitLocalCommand=no -o ProxyCommand=none -o ProxyJump=none -o ControlMaster=no
  -o ControlPath=none -o ControlPersist=no -o RequestTTY=force -l <user> -- <saved host>`. `BatchMode=yes` means it never
  asks for a password or passphrase. Agent, X11 and port forwarding are always off. The connection goes straight to the
  address that was checked, so `HostName`, `ProxyJump` and `ProxyCommand` in the account's `~/.ssh/config` have no effect;
  its `Host` blocks still match the saved host, so their `IdentityFile` lines work as in the shell.
- **The environment** of the ssh process is the service's own minus everything else: only `HOME`, `USER`, `LOGNAME`,
  `PATH`, `LANG`, `LANGUAGE`, `LC_*`, `TZ`, `SHELL`, `SSH_AUTH_SOCK`, `KRB5CCNAME`, `KRB5_CONFIG` and `XDG_RUNTIME_DIR` are
  kept, and `TERM=xterm-256color`. Lab Manager secrets, tokens and passwords never reach it. A service has no login session,
  so when `SSH_AUTH_SOCK` is not set Lab Manager looks for this account's own running ssh-agent (`$XDG_RUNTIME_DIR` or
  `/run/user/<uid>`, then `/tmp/ssh-*/agent.*`; sockets owned by this account only). A key that needs its passphrase
  works only through such an agent.
- **Host keys** are checked by the VM account's `~/.ssh/known_hosts` (`accept-new`: a new server is added on first
  connection; a changed key is refused). The site's own pins (sections 5 and 6) do not apply. If a server was reinstalled,
  remove its old line on the VM as the account that runs Lab Manager: `ssh-keygen -R <IP address of the server>` (the line
  stands under the address, because `HostName` is passed, also when a name is saved for the server). The part **Host keys**
  shows this command; when the last session or reading of a server was refused for that reason, an Admin sees it with that
  server's address.
- **Errors.** Nothing ssh prints on its own error output is shown or stored. A failure before the session starts (exit
  status 255) becomes one fixed reason: `auth_failed` (Permission denied), `refused` (Connection refused), `unreachable`
  (No route to host, Could not resolve hostname, Connection timed out), `host_key_changed` (REMOTE HOST IDENTIFICATION
  HAS CHANGED, Host key verification failed), `connect_timeout`, or `connection_failed`.
- **Limits.** The idle timeout, maximum length, session quotas, input rate limit, connection-attempt limit, audit log
  and ending all sessions apply as for the other choices. Closing the terminal sends SIGHUP and then SIGKILL to the
  whole ssh process group and always waits for it.
- **Linux only.** On a machine without a PTY (Windows development) or without an `ssh` command the site says "Lab Manager
  cannot run this VM's ssh command (it needs Linux and the OpenSSH client)", and an Admin has to choose another way to sign
  in.
- **Which account.** It is the account that runs the Lab Manager service. If `ssh root@server` works for you on the VM
  as a different user, run the same command as the service account to check.

### 3c. VM account key files

- **Keys that are not used.** A key file is skipped when it is protected by a passphrase, unreadable by the service account,
  readable by other users (the same rule OpenSSH applies), or not a private key. An Admin who picks this choice sees **Keys
  of this VM account**: each key file by name with its type, and **Used** or **Not used** with the reason. The service log
  records the same reason once per file, with the file name only. The site never asks for or uses a passphrase: for such a
  key, choose **This VM's ssh command** and let an ssh-agent hold it, or install the Lab Manager key (section 4).
- With the VM account keys, a terminal works before the Lab Manager key is generated. If no key can be used at all, the
  terminal says that Lab Manager has no SSH key to sign in with.
- **`~/.ssh/config`: `IdentityFile` only.** Many servers are reached with a key that `~/.ssh/config` names, not one of
  the three default files. From that file (in the same folder as the default keys) the site uses only the
  `IdentityFile` lines, the way the VM account's `ssh root@server` picks them:
  - lines before the first `Host` count for every server; a `Host` block counts when one of its patterns matches the
    server's saved host or its name (`*`, `?`, several patterns, case-insensitive; a matching `!pattern` rules the
    block out); `Match` blocks never count;
  - `~/` and the tokens `%d` (home folder), `%u` (local user), `%h` (the saved host), `%r` (the remote user) and `%%`
    are expanded; an entry with any other token, `${...}`, `~user` or a relative path is listed with the reason and
    not used;
  - keys are offered in the file's order, each file once, at most 16 from the config, then the default files the
    config did not already name; a file that does not exist is left out;
  - each file goes through the same checks as a default key (a regular file, not readable by other users, not
    passphrase-protected, a private key), so an unusable file is skipped with its reason;
  - `/etc/ssh/ssh_config` is read after `~/.ssh/config`, the way ssh reads it, by the same rules;
  - `Include` is followed for `IdentityFile` lines only (relative paths from `~/.ssh` for the user config and from
    `/etc/ssh` for the system config, `~/` expanded, globs such as `ssh_config.d/*.conf` sorted; at most 8 levels and
    32 files; an `Include` inside a `Host` block that does not match is not followed);
  - every other line has no effect: `ProxyCommand`, `ProxyJump`, `LocalCommand`, `IdentityAgent`, `CertificateFile`,
    `HostName`, `Port`, `User` and the rest are never used or run;
  - a config that is writable by other users or owned by another account (OpenSSH refuses it too) is not read; it is
    listed as `config` with the reason, and the default files still work.
- The ssh-agent, agent forwarding, X11 forwarding, port forwarding, password and keyboard-interactive logins are never
  used. The host-key pinning (sections 5 and 6) and every address check (section 4) apply unchanged.
- The key files never leave the VM. The API, the audit log and the service log carry only the file name (for example
  `id_ed25519`, or `config:id_lab` for a file `~/.ssh/config` names) and the key type (for example `ssh-ed25519`),
  never key material or a path.
- The list on the page has the keys of every `Host` block of the config; entries that depend on the server (`%h`, `%r`)
  are checked when a terminal to that server opens.
- **Who gets this access.** Every Operator who can open a terminal uses the VM account's server access. Choose **Only the
  Lab Manager key** if Operators must reach only the servers that have the restricted Lab Manager key installed
  (section 4).
- **Which servers get it.** The VM account's keys are offered only to a server an Admin allowed one by one, or to a saved
  host the Admin's last **Check addresses again** checked (section 4). Operators can add servers and change saved
  hosts in the inventory, so a new or changed address gets no keys and no connection until an Admin presses
  **Check addresses again** once.
- Tests point the key folder at a temporary fake home through the `SSH_VM_KEY_DIR` setting. On the VM, leave it unset:
  the default is `~/.ssh` of the account that runs Lab Manager.

## 4. Allow servers, then install the Lab Manager key where it is needed

Everything here is under **Admin › SSH**, in the parts **Servers** and **Sign-in keys**.

1. **The SSH user.** Set the **Default SSH user** (`root` unless changed) and, for a server that needs another one, its own
   user in the table (small letters, digits, `_` and `-`, starting with a letter or `_`, at most 32). Click it to
   change it.
2. **With This VM's ssh command** every server in the lab networks is allowed. Take a server's tick away to turn SSH off for
   it. The rest of this section is about the other two choices, except the same-address rule in step 4.
3. **Allow every server with an address** is on unless an Admin turned it off. It allows each known server for the **saved
   host an Admin's check saw**:
   - Turning the switch on, or pressing **Check addresses again**, checks every saved host now and remembers the ones that
     passed. A server whose host the VM cannot resolve, or that points to a loopback, link-local, multicast or VM address,
     shows **No usable address** and stays off until its address is fixed and the check runs again. **Allowed networks**
     says why.
   - **New or changed servers need one Admin click.** A server added later, and one whose saved host changed since the
     check, shows **Needs address check** and cannot be opened until an Admin presses **Check addresses again**. After an
     upgrade, or on a new install, nothing is allowed this way before the first click.
   - Each connection still resolves and checks the address first.
4. **Turning SSH off for one server always wins**, whatever else is allowed. The site also remembers that server's host. Any
   other server with the same host (case and a trailing dot do not matter) is off too, and a connection is refused
   (`denied`) when its address is one the turned-off host resolves to. Another inventory name for the same machine
   therefore cannot get around it.
5. **Allowing servers one by one.** Turning the switch off leaves only the servers an Admin ticked, and forgets the checked
   hosts. A tick is saved only when the host matches the server's saved host and resolves to an address that is not
   loopback, link-local, multicast or one of the VM's own. When the saved host of a ticked server changes, SSH to it stops
   until an Admin presses **Approve this address** in the table and saves.
6. **Install the Lab Manager key** on a server that does not accept the VM account's keys, or on every server when the choice
   is **Only the Lab Manager key**. **Install the key on servers**, under **Sign-in keys**, has the command; servers that
   need the same command share one. Press **Copy the command** and run it once **on each of these servers**, as its SSH user,
   from the KVM console or your usual admin access. It appends one restricted line to `~/.ssh/authorized_keys`:

   ```text
   from="<VM IP>",no-agent-forwarding,no-port-forwarding,no-X11-forwarding,no-user-rc ssh-ed25519 AAAA... dcim-204-20261021-3fa9c1
   ```

   - `from="<VM IP>"`: the key works only for connections from the VM. The site fills in the VM's address. When it
     cannot find it, the page says so: put the address in place of `<VM IP>` yourself.
   - `no-agent-forwarding`, `no-port-forwarding`, `no-X11-forwarding`: the session cannot be used as a tunnel or to reach
     other machines.
   - `no-user-rc`: `~/.ssh/rc` is not run at login.

   Copy the command exactly as the site shows it. It creates `~/.ssh` (0700) and sets `authorized_keys` to 0600.

   Before you run it, check that the `from=` address is the VM address the servers actually see. `hostname -I` on the VM
   lists all of the VM's addresses. If the site picked a container or bridge address, put the right address in the command;
   otherwise the server refuses the key.
7. Two other ways to the same command: **Or run it from the Lab Manager VM** gives one command per server that you type on
   the VM; it asks for the server user's password once and adds the same restricted line. And after a server refused the
   keys, its terminal page shows the command for that server, also to an Operator.

With **This VM's ssh command** the key is not used, so its commands are folded away at the end of **Sign-in keys**.

**Never install this key on the VM itself.** The site refuses the VM's own addresses as targets. An entry in the VM's
own `authorized_keys` would still let anyone holding the key log in to the VM.

## 5. First connection pins the host key

Sections 5 and 6 are about **VM account key files** and **Only the Lab Manager key**. With **This VM's ssh command** the
VM account's `known_hosts` decides (section 3b).

On the first connection the site records the key the server presents ("trust on first use"), and a note on the terminal page
says that the key is pinned but not yet confirmed. The pin stays **unconfirmed** until an Admin checks it:

1. On that server's KVM console run the command that the part **Host keys** shows. It prints every host key of the server:

   ```bash
   for f in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -lf "$f"; done
   ```

2. Compare the `SHA256:` values with the fingerprint of that server under **Host keys**. One of them must be the same.
3. If it is, press **Confirm key**, tick that it matches, and enter your password. The pin becomes confirmed.
4. If none is, do not use the terminal for that server. Another machine answered at that name or address: a DNS or
   IP mistake, or someone in the middle. Fix the server's saved host first.

## 6. When the host key changes

Pins are kept per server. Any key or algorithm that differs from the pin counts as a change. The site then refuses to
connect, the terminal page says that the host key of the server changed, and **Host keys** shows the server as **Changed,
connections refused** with the old and the new fingerprint.

The offered fingerprint is recorded but not trusted. This is expected after a server is reinstalled or its SSH host keys are
regenerated. If neither happened, treat it as a possible interception and do not continue.

There is no blind "forget" button. To move to the new key, an Admin:

1. Checks the new fingerprint on the server's KVM console, as in section 5.
2. Presses **Accept new key** under **Host keys**, ticks that it matches, and enters the password.

The replacement succeeds only if both fingerprints still match what the Admin saw: the old pin, and the offered value the
site recorded. If anything changed in between, nothing is saved, and the page reads the values again. The new pin is
confirmed immediately.

## 6a. Why a connection failed

When a terminal cannot open, the browser receives one fixed reason and turns it into a sentence. The same reason is
written to the audit log. The SSH library's own error text is never shown or stored.

| Reason | In the audit log | Meaning | What the page says, for example |
|---|---|---|---|
| `unreachable` | No answer | The server did not answer, has no route, or the VM cannot resolve its name | `OPT106 did not answer. Check that it is powered on and connected to the network.` |
| `refused` | Port 22 closed | Nothing listens on port 22 | `Port 22 on OPT106 is closed. Check that the SSH service (sshd) is running on it.` |
| `auth_failed` | Keys not accepted | The server accepted none of the offered keys | `OPT106 did not accept the sign-in of this VM's ssh command for root. ...` |
| `host_key_changed` | Host key changed | The server's host key is not the one that was saved (section 6) | `The host key of OPT106 changed. ...` |
| `denied` | Not in the list on the page (section 8) | The saved address points to a loopback, link-local, multicast or VM address, or to an address SSH is turned off for (section 4) | `Lab Manager did not allow this SSH session to OPT106: ...` |
| `connect_timeout` | Connection timed out | The server answered but the SSH login did not finish in time | `OPT106 did not answer in time. ...` |
| `connection_failed` | Connection failed | Any other SSH failure | `Could not open an SSH session to OPT106. ...` |

Refusals by the site itself (SSH turned off for the server, session limits, no usable key) have a sentence of their own.
There is no password fallback: the page never asks for a server password.

## 7. Remove or replace the key

**Remove the key from a server.** Under **Sign-in keys**, **Remove a key from servers (revoke)** has the commands, for the
current key and for every key that was replaced. A command removes the line by matching the key itself. Run it **on the
server**. The list has the servers that SSH may reach; for another one, for example a server that is turned off here, remove
the line by its fixed comment instead. Replace the comment with yours:

```bash
cp -p ~/.ssh/authorized_keys ~/.ssh/authorized_keys.bak
grep -v ' dcim-204-20261021-3fa9c1$' ~/.ssh/authorized_keys.bak > ~/.ssh/authorized_keys
chmod 600 ~/.ssh/authorized_keys
grep -c 'dcim-204-' ~/.ssh/authorized_keys   # 0 when no DCIM-204 key is left
```

**Replace the key on the site.** Press **Replace key** on the card **Lab Manager key**, under **Sign-in keys**:

- It asks for your password, and it applies only to the fingerprint you are looking at.
- Tick **Also end all open SSH sessions now** to close open terminals at the same time.
- The old key's fingerprint stays listed, with the commands that remove it.
- Install the new key (section 4) on every server that should stay reachable, and run the command that removes the old key
  on each of them.

**Stop everything at once.** **End N open sessions**, in the **Audit log**, asks for your password and closes every open
terminal within about 30 seconds. People can connect again afterwards. To switch the feature off, set
`SSH_TERMINAL_ENABLED=false` in `.env` and run `backend/.venv/bin/python scripts/lab-service.py restart`.

## 8. Limits and logging

| `.env` setting | Default | Meaning |
|---|---|---|
| `SSH_TERMINAL_ENABLED` | `true` | Master switch |
| `SSH_ALLOW_INSECURE_TRANSPORT` | `false` | Must be `true`, or no terminal opens (section 1) |
| `SSH_ALLOWED_NETWORKS` | empty | More networks that count as lab networks (section 3b) |
| `SSH_CLIENT_PATH` | empty | The full path of the `ssh` command (section 3a); empty means the one on `PATH` |
| `SSH_CONNECT_TIMEOUT_SECONDS` | `10` | Time to reach the server |
| `SSH_IDLE_TIMEOUT_SECONDS` | `1800` | Closes a terminal with no keystrokes for 30 minutes |
| `SSH_MAX_SESSION_SECONDS` | `3600` | Hard limit on one terminal's lifetime |
| `SSH_MAX_SESSIONS_PER_USER` | `4` | Open terminals per person |
| `SSH_MAX_SESSIONS_TOTAL` | `20` | Open terminals on the whole site |
| `SSH_MAX_CONNECT_ATTEMPTS_PER_MINUTE` | `12` | Terminal attempts per person per minute on all servers (sessions, failed connections and denials); checked before any lookup |
| `SSH_VM_KEY_DIR` | empty | Folder of the VM account keys (section 3c); empty means `~/.ssh` of the account running Lab Manager |

An open terminal re-checks its sign-in at least every 30 seconds. It closes when the user signs out, is disabled, loses
the Operator role or the login expires.

**What is logged.** Each terminal is recorded in the `ssh_sessions` table:

- who opened it (user and name);
- the browser's address;
- the server, its host and the address actually connected;
- the host-key fingerprint;
- the choice of section 3a in use (`system`, `vm` or `site`) and, with the last two, the type and file name of the key the
  server accepted (for example `ssh-ed25519` and `id_ed25519`, `config:id_lab` for a file `~/.ssh/config` names, or
  `lab-manager` for the site key), never the key itself;
- start and end time, and why it ended (section 6a);
- how many bytes went each way.

Admin actions are logged in the same table: key generated or replaced, settings saved (`config_updated`),
"allow every server" switched on or off (`auto_allow_on`, `auto_allow_off`), sign-in keys switched (`key_source_changed`),
host key accepted, sessions ended, denied attempts, and connections that failed before a session started
(`connect_failed`, for example an unresolvable name). So is what is done under **SSH use**: turned on or off, or another
interval (`use_check_on`, `use_check_off`, `use_check_changed`), and an address that was named or whose **Counts as use**
changed (`use_address_named`, `use_address_changed`, with the address). A change of the settings of the PXE images is in it too
(`image_menu_changed`, and `burn_servers_changed` for the servers that may be burnt), and so is every burn: `burn_started` and
`burn_cancelled` with who did it, and how it ended (`burn_done`, `burn_failed`, `burn_unknown`). The checks and the readings
themselves are no sessions and are not in this log. **Keystrokes and
terminal output are never stored.** The part **Audit log** shows the newest 200 entries without the denied attempts;
`GET /api/ssh/sessions?denials=true` gives those.

## 8a. Who uses a server (SSH use)

This option answers two questions for every server: does somebody use it over SSH, and does something still run on it? So the
map and the table show which servers can be taken now and who is on the others.

**Turn it on or off.** An Admin opens **Admin › SSH › SSH use** and presses **Check who uses the servers**. The first check
starts at once, and its result appears on the page by itself. **Every … minutes** says how often the servers are read: 2, 5, 10,
15, 30 or 60, and 5 unless an Admin changes it. Under it stand the last check, the next one and the result; a number of the
result, for example **20 free**, opens those servers on the map. Pressed again, the switch turns the check off: nothing is read
any more, and nothing of it shows on the map, in the table or in the filters. The names of the addresses stay, and so does who
used a server last. The check needs user accounts and `SSH_TERMINAL_ENABLED`, but not `SSH_ALLOW_INSECURE_TRANSPORT`. When the
VM cannot check, the page says why.

| The site says | It means |
|---|---|
| **In use** | Somebody is connected and active: a program runs in the session, a key was pressed within the last hour, or data goes through the connection (a file copy, a tunnel somebody works through). Somebody at the server's own console counts too, and so does a key in a terminal that no SSH connection explains, for example of a VNC desktop: the site then says **At its console** |
| **Running a job** | Nobody is active, but a program that somebody started still runs: in `tmux` or `screen`, after `nohup`, from `at` or `systemd-run`, as a virtual machine, or in a container that needs at least half a processor core. Or the processor has been busy for the last five minutes |
| **Idle session** | Somebody is connected, but nothing runs and no key was pressed for an hour. A tunnel, an open file window (WinSCP) and the way to another server (`ssh -J`) are idle sessions as well while nothing goes through them |
| **Free** | Nobody is connected and nothing was left running |
| **Not known** | The server could not be read, and the site says why. It is never shown as free |

**Since when.** **In use** counts from the start of the oldest session that somebody works in, **Running a job** from the start
of the oldest program that was left running, both as the server itself tells them. Where it tells no time (the SSH user is not
`root`, only the processor is busy, or the session is idle), the site says **seen since**: when a check saw it for the first time.

**Who it is.** People sign in with the same account, so the address a connection comes from tells them apart: the person's VM.
The site shows the name that was given to the address, else its DNS name without the domain, else the address. A terminal of this
site shows the person who is signed in to the site, and so does what they left running in it. **Where people connect from** lists every address that was seen, with the
servers it is connected to now or when it was seen last. An Operator presses **Add a name** there; the person who opened a
terminal of this site from the same address is offered first, then the engineers of the lab. The window of a server says in one
sentence how this is known, and **Admin › Help & About** in a few more.

**Before a server is cut off.** The question before its power or its outlet is switched off, before all outlets of a PDU are
shut down and before Remote install says who is connected or what runs, and reads the server again meanwhile. It also says who
the server is assigned to, with this option on or off. What could not be read is named: "Who uses it over SSH could not be read."

**A tool is not a person.** A dashboard that connects to many servers would make all of them "in use". An Admin takes away its
tick **Counts as use**: its connections then count for nothing. A program that it has kept running for more than two minutes is
still a job.

**What is read.** The VM signs in to every server that SSH is allowed for, six at a time, exactly as the terminal does: the
same approvals, networks, keys and host keys (sections 3 to 6), but without a terminal. It runs one fixed command (`SCRIPT` in
`backend/app/server_use.py`, given to `/bin/sh -s` over standard input) that only reads: the open SSH connections and their
addresses (`ss` or `netstat`), when a key was last pressed in each terminal, the running programs (`ps`), the login sessions
(`loginctl`), the load and the number of processor cores. Where the SSH user is not `root`, the check sees from which addresses
people are connected, but not since when nor what each of them does, so every connection counts as **In use**.

**What is not counted:**

- the check itself: its connection, its programs and its login session;
- a connection that nobody has signed in to yet;
- a shell, an editor, a viewer such as `less`, `tail` or `top`, `tmux` itself, a browser and the programs of a desktop, and the
  bar with which MobaXterm watches a server: they are no work of their own, so a session with nothing else is idle after an hour
  without a key;
- what the system starts by itself, for example cron. It only shows in the load;
- a program that runs in the background as a service, a container that needs less than half a processor core, and what `nohup`
  left on a server without systemd, where nothing tells it from a service. When they keep the processor busy (a five-minute load
  of at least one core, and at least 5 % of the cores), the server is **Running a job** and the site names the busiest programs.

**What a server notices.** Every check is one more sign-in from the VM in the server's own log, as the SSH user of the settings
and as often as the check runs. To see fewer of them, choose a longer interval. The start files of the account (`.bashrc` and the
like) run as at every sign-in; what they print is not read, but what they leave running counts as a job. Choose `root`, or an
account nobody works with: where systemd has `RemoveIPC=yes`, the shared memory of any other account goes away when its last
session ends, and that may be the one of the check.

**A server that refuses or does not get well.** After a refused sign-in or a changed host key the next try is an hour later, so
that nothing locks the VM out. The same goes for a server on which one of the commands hangs, and for one whose SSH connection
has been failing for ten minutes. **Check all now** and the check of that one server try earlier, but not within two and a half
minutes of the last try: **Check now** then says when the server was tried and from when it can be checked again. One user
starts at most 20 checks of single servers in a minute, and the VM never signs in to more than ten servers at the same moment.

| Reason | The site says | Where it is put right |
|---|---|---|
| `auth_failed` | It did not accept Lab Manager's sign-in | **Sign-in keys** (sections 3a and 4) |
| `no_key` | Lab Manager has no SSH key to sign in with | **Sign-in keys** (section 3) |
| `host_key_changed` | Its host key changed | **Host keys** (section 6; with this VM's ssh command section 3b) |
| `outside`, `unresolved` | It is outside the lab networks, or its address could not be found | **Allowed networks** (section 3b) |
| `not_allowed` | SSH is not allowed for it | **Servers** (section 4) |
| `unreachable`, `refused`, `connect_timeout`, `connection_failed` | It did not answer, its SSH port is closed, or the connection failed | At the server: is it on, has it a network, does `sshd` run? |
| `no_answer` | It signed in, but its answer could not be read | At the server: the command needs Linux with `/bin/sh`, `ps` and `ss` or `netstat`, and none of them may hang (a network drive that is gone does that) |
| `waiting` | It was not checked yet | Nothing to do: the round that runs now reads it |
| `late` | It was not read lately: the last reading is older than 15 minutes, or than two and a half rounds when that is longer | The page says when the VM cannot check |

**Who sees what.** Everybody who is signed in sees the state of a server, since when, how many programs were left running, and
the names that were given to addresses or belong to a terminal of this site. Only Operators and Admins see addresses, DNS names,
remote users, program names and the load. Operators check now and name addresses. Only an Admin turns the check on or off, says
how often it runs and what counts as use.

**What leaves a server and what is kept.** Of a program only its name leaves the server, and for a script the name of its file
(`bringup.py`): never an argument, a command that was given as text, a path or a value. Lab Manager keeps the last reading of
each server and who used it last, no history. An address that has no name and counts as use is forgotten when it was not seen
for 90 days, and no more than 3,000 are kept.

**For the next developer:**

- `backend/app/server_use.py` has the command, how its answer is read (`parse`), the states (`state_of`) and the rounds;
  `backend/app/routers/server_use.py` has the requests (section 10). The tables are `server_use` (one row per server),
  `server_use_addresses` and `server_use_state` (the option, and which process runs the round, so that two never do).
- A finished round, a check of one server and every change move the domain `use` of the change feed (`/api/changes`), so open
  pages follow without a reload.
- The words of the states and reasons are in `frontend/src/api/serverUse.js`. The part of the settings is
  `frontend/src/ssh/UsePart.jsx`, its rules `serverUseModel.js` and its data `useServerUse.js`.
- When the command changes, it must still only read, and send no argument of a program: `backend/tests/test_server_use.py`
  checks both. A server's answer is anybody's text: reading it may never take longer than its length explains, because the whole
  site waits for it (`test_no_answer_keeps_the_site_waiting`). `DCIM_TEST_SERVER_USE=1` gives the local fixture made-up servers
  (`tests/browser/server_use_fixture.py`) for `tests/browser/server-use-settings.cjs` and `server-use.cjs`.

## 9. How the SSH package gets onto the VM

`scripts/install-monitoring.py` is run by `scripts/vm-auto-update.py` for every release, or by hand as in
`docs/vm-runbook.md`. Before its smoke test, while the old site keeps running, it compares the release's
`backend/requirements.txt` with the VM's `backend/.venv`:

- **Nothing missing.** A local check that cannot reach any index prints
  `Backend Python packages already match backend/requirements.txt.` and the step ends.
- **Something missing**, for example `asyncssh==2.17.0` or `anthropic==1.15.0`. Only those packages are **added**:
  1. Every package already in the venv is pinned to its current version.
  2. pip downloads from the fixed index `https://pypi.org/simple`: wheels only, no `pip.conf` or `PIP_*` settings, no
     trusted-host exceptions. This download is the dry run.
  3. The installer inspects the downloaded files. If any installed package would change version, it installs nothing.
  4. Otherwise it installs exactly the new wheels, offline and with `--no-deps`.

  On success it prints `Backend Python packages added: asyncssh 2.17.0, ...`.
- **A different version is already installed.** That package is never upgraded or downgraded automatically. The
  installer prints a `NOTE: ... these stay as they are` line.
- **The proxy.** The download uses the proxy and CA settings saved by `vm-auto-update.py install`. They are passed to pip
  only, as environment variables; the backend never sees them. A setting that may contain credentials is never saved or
  used.
- **Time limits.** The download stops after 10 minutes and the local install after 3. pip's whole process group is then
  stopped.
- **Failure is never fatal.** If anything in this step fails, the installer prints `WARNING: backend Python packages were
  not added: <reason>. The update continues; ...` and installs the release anyway. The SSH settings then say that SSH
  support is not installed on the Lab Manager server, and the AI assistant stays in demo mode with the reason
  `sdk_missing`. The next release tries again.
- **Logs.** pip's output, with any `user:password@` removed, is kept in `.monitor-backups/<backup>/pip.log`. The package
  list before the step is in `python-packages-before.txt` in the same folder. Downloaded wheels are not kept. Auto-update
  runs also print these lines in `.monitor-backups/auto-update/<UTC time>-<commit>.log`.

To add the packages by hand with the same guarantee (installed versions stay pinned), run on the VM:

```bash
cd ~/DCIM-204
backend/.venv/bin/python -m pip list --format=freeze > .monitor-backups/pinned-now.txt
backend/.venv/bin/python -m pip install -c .monitor-backups/pinned-now.txt asyncssh==2.17.0
backend/.venv/bin/python scripts/lab-service.py restart
```

If pip refuses because a pinned package would have to change, stop there: that change needs a reviewed release.

## 10. API summary (for the site's pages)

- `GET /api/ssh/status` (Viewer): `enabled`, `available`, `installed`, `key_exists`, `auto_allow`, and per server
  `key`, `name`, host-key state, `allowed`, `approval` (`explicit`, `auto`, `denied`, `skipped`, `address_changed`,
  `none`, or with key source `system` also `outside` and `unresolved`). Operators also get `default_user`, `key_source`
  (`system`, `vm` or `site`), `system_ssh` (`{"available", "reason"}`), and per server `host`, `approved_host`, `user` and
  `not_allowed_reason`. Admins also get `config_revision` (the value for `If-Match`).
- `GET /api/ssh/config` (Admin): `default_user`, `per_server_user`, `targets`, `denied`, `auto_allow`, `key_source`,
  `auto_skipped`, `auto_hosts` (the saved hosts the last check allowed), `denied_hosts` (the host of each
  turned-off server, recorded when it was turned off; these three are kept by the site and ignored in a `PUT`) and
  `vm_keys` (`[{"name": "id_ed25519", "type": "ssh-ed25519", "usable": true, "reason": ""}]`, existing files only, by
  name; a key that `~/.ssh/config` names is `"config:<file name>"`, and an unusable config itself is a row named
  `"config"`). The `ETag` covers the saved settings only.
- `PUT /api/ssh/config` (Admin, `If-Match` required): any subset of `default_user`, `per_server_user`, `targets`, `denied`,
  `auto_allow` and `key_source`; fields left out keep their saved values. `{"auto_allow": true}` alone re-runs the address
  check. The answer is the same shape as `GET`, plus `skipped: [{key, name, host, reason}]` when servers were left out.
- `WS /api/ssh/<server>/terminal` (Operator): the first message carries the CSRF token. The server sends
  `{"type": "status", "state": "connecting" | "connected" | "closed", "reason": ...}` and `{"type": "output", "data": ...}`.
  A failed connection closes with one of the reasons in section 6a. There is no password message.
- `GET /api/ssh/key`: the public key with install and revoke commands. Without `?server=<key>` it lists every server that
  SSH may reach and is Admin-only. An Operator must name the server (`?server=<key>`, as the terminal page does). The VM's
  source address per host is looked up in parallel with a 15-second total limit and remembered for 2 minutes. A row that
  could not be looked up shows `<VM IP>` with a reason.
- `GET /api/ssh/use` (Viewer): `enabled`, `interval_minutes`, `intervals`, `can_check` with `why_not`, `checking`, `checked_at`,
  `next_at`, and `servers`: per server key `name`, `state`, `reason`, `checked_at`, `since`, `since_seen` (true when `since` is
  only the time of the check that saw it first), `people`, `jobs_total`, `last_used`.
  Operators also get `jobs`, `load`, `cores`, `busy`, `busiest` and everything about the people. `servers` is empty while the
  option is off.
- `PUT /api/ssh/use` (Admin): `enabled` and `interval_minutes`, either one; the answer is that of the `GET`. `409` when the VM
  cannot check. `POST /api/ssh/use/check` (Operator) starts a round now, `POST /api/ssh/use/<server>/check` (Operator) reads one
  server and answers with it (with its last reading when that is less than 15 seconds old, 150 for one that refused; `again_at`
  then says from when that one can be checked again, and is `null` otherwise); `409` while the option is off, `429` after 20
  single checks of one user in a minute.
- `GET /api/ssh/use/addresses` (Operator): `address`, `host`, `name`, `suggested`, `counts`, `first_seen`, `last_seen` and
  `servers` (where it is connected now). `PUT /api/ssh/use/addresses` takes `address` with `name` (Operator, at most 60
  characters, empty takes it away) or `counts` (Admin).
- `GET /api/ssh/sessions` (Admin): the newest 200 log rows, including `key_source`, `key_type` and `key_name`, and the newest 50
  about names of addresses (`use_address_*`). Denied attempts are left out; `?denials=true` gives only those.
