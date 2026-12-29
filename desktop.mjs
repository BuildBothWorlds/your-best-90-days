// Local adapters only. Importing this module does not inspect or change any scheduler.
// The coach must obtain approval in accountability.mjs before a test, install or removal.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const title = "Your Best 90 Days";
const messages = {
  test: "Test reminder. Let your coach know if you saw this.",
  work: "Time for the step you chose. Start small.",
  checkin: "How did today go? Check in with your coach.",
  review: "Take a moment to review your progress.",
  followup: "Still busy? A short check-in is enough.",
  return: "Ready to pick up where you left off?",
};

function run(program, args, purpose, extraEnv = {}, allowed = [0]) {
  const result = spawnSync(program, args, {
    encoding: "utf8", timeout: 20000, stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, ...extraEnv }, shell: false,
  });
  if (result.error || !allowed.includes(result.status)) {
    const code = result.error?.code || result.signal || result.status;
    throw Error(purpose + " failed (" + code + "). Check desktop access and permissions.");
  }
  return result;
}
function windows(script, purpose, data) {
  const exe = join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  return run(exe, ["-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference = 'Stop'\n" + script], purpose, data);
}

// An OS accepting a request never proves that a person actually received it.
export async function notify(kind) {
  if (typeof kind !== "string" || !Object.hasOwn(messages, kind)) throw Error("Unknown desktop reminder.");
  const message = messages[kind];
  if (platform() === "darwin") {
    run("/usr/bin/osascript", ["-e", "on run argv", "-e", "display notification (item 2 of argv) with title (item 1 of argv)",
      "-e", "end run", title, message], "Mac notification request");
  } else if (platform() === "linux") {
    run("/usr/bin/notify-send", [title, message], "Desktop notification request");
  } else if (platform() === "win32") {
    windows(`
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$icon = New-Object System.Windows.Forms.NotifyIcon
try {
  $icon.Icon = [System.Drawing.SystemIcons]::Information
  $icon.Text = $env:BBW_TITLE
  $icon.Visible = $true
  $icon.ShowBalloonTip(5000, $env:BBW_TITLE, $env:BBW_BODY, [System.Windows.Forms.ToolTipIcon]::Info)
  Start-Sleep -Seconds 5
} finally { $icon.Dispose() }
`, "Windows notification request", { BBW_TITLE: title, BBW_BODY: message });
  } else throw Error("Desktop notifications are unavailable here.");
}

const root = dirname(realpathSync(fileURLToPath(import.meta.url)));
const script = join(root, "accountability.mjs");
const node = process.execPath;
const id = "com.buildbothworlds.checkin." + createHash("sha256").update(root).digest("hex").slice(0, 20);
function result(installed, running) {
  const detail = running ? "Registered for this user at login and every five minutes. Delivery requires a separate test."
    : installed ? "Installed but inactive. Check your desktop scheduler." : "No reminder schedule installed for this folder.";
  return { installed, running, detail: detail + " (" + id + ")" };
}

// LaunchAgent files use string arguments. User paths are XML data, never shell code.
function mac(uid) {
  const text = value => "<string>" + value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;") + "</string>";
  const label = id + ".plist";
  const domain = "gui/" + uid;
  const target = domain + "/" + id;
  const plist = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>Label</key>${text(id)}
  <key>WorkingDirectory</key>${text(root)}
  <key>ProgramArguments</key><array>${[node, script, "tick"].map(text).join("")}</array>
  <key>RunAtLoad</key><true/>
  <key>StartInterval</key><integer>300</integer>
</dict></plist>
`;
  const control = (args, allowed) => run("/bin/launchctl", args, "User LaunchAgent " + args[0], {}, allowed);
  return {
    dirs: ["Library", "LaunchAgents"], files: { [label]: plist },
    active: () => control(["print", target], [0, 113]).status === 0,
    enable: dir => control(["bootstrap", domain, join(dir, label)]),
    disable: () => control(["bootout", target]),
  };
}

function linux() {
  if (process.env.XDG_CONFIG_HOME && process.env.XDG_CONFIG_HOME !== join(homedir(), ".config")) {
    throw Error("Custom configuration location. Use a calendar alert instead.");
  }
  const timer = id + ".timer";
  const service = id + ".service";
  // systemd handles quoted arguments, % specifiers and environment substitutions separately.
  const literal = value => JSON.stringify(value.replaceAll("%", "%%").replaceAll("$", () => "$$"));
  const control = (args, allowed) => run("/usr/bin/systemctl", ["--user", ...args], "User timer " + args[0], {}, allowed);
  return {
    dirs: [".config", "systemd", "user"],
    files: {
      [service]: `[Unit]
Description=Your Best 90 Days reminder check
[Service]
Type=oneshot
WorkingDirectory=${root.replaceAll("%", "%%")}
ExecStart=${literal(node)} ${literal(script)} tick
StandardOutput=null
`,
      [timer]: `[Unit]
Description=Your Best 90 Days reminders
[Timer]
OnActiveSec=1s
OnUnitActiveSec=5min
AccuracySec=1s
[Install]
WantedBy=default.target
`,
    },
    active: () => control(["is-active", "--quiet", timer], [0, 3, 4]).status === 0,
    enabled: () => control(["is-enabled", "--quiet", timer], [0, 1, 4]).status === 0,
    enable() { control(["daemon-reload"]); control(["enable", "--now", timer]); },
    disable() { control(["disable", "--now", timer]); },
    reload() { control(["daemon-reload"]); },
  };
}

// The task belongs to this signed-in account. The registration flag is CREATE
// only. Task Scheduler receives file paths as data and stores no password.
function windowsSchedule(operation) {
  const response = windows(String.raw`
$service = New-Object -ComObject Schedule.Service
$service.Connect()
$folder = $service.GetFolder('\')
$user = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$name = $env:BBW_ID
$description = 'Your Best 90 Days reminder check for ' + $name
$arguments = '"' + $env:BBW_SCRIPT + '" tick'
function ReadTask {
  try { $task = $folder.GetTask($name) }
  catch {
    $err = $_.Exception
    while ($err.InnerException) { $err = $err.InnerException }
    if ($err.HResult -eq -2147024894) { return $null }
    throw
  }
  $d = $task.Definition
  $a = $d.Actions.Item(1)
  $owner = $d.Principal.UserId
  if ($owner -notlike 'S-1-*') {
    $owner = ([System.Security.Principal.NTAccount]::new($owner)).Translate([System.Security.Principal.SecurityIdentifier]).Value
  }
  if ($d.RegistrationInfo.Description -ne $description -or $owner -ne $user -or
      $d.Actions.Count -ne 1 -or $a.Path -ne $env:BBW_NODE -or $a.Arguments -ne $arguments -or
      $a.WorkingDirectory -ne $env:BBW_FOLDER) { throw 'Task name is already in use.' }
  return $task
}
$existing = ReadTask
if ($env:BBW_OP -eq 'install' -and !$existing) {
  $d = $service.NewTask(0)
  $d.RegistrationInfo.Description = $description
  $d.Principal.UserId = $user
  $d.Principal.LogonType = 3
  $d.Principal.RunLevel = 0
  $d.Settings.DisallowStartIfOnBatteries = $false
  $d.Settings.StopIfGoingOnBatteries = $false
  $login = $d.Triggers.Create(9)
  $login.UserId = $user
  $timer = $d.Triggers.Create(1)
  $timer.StartBoundary = (Get-Date).AddSeconds(10).ToString('yyyy-MM-ddTHH:mm:ss')
  $timer.Repetition.Interval = 'PT5M'
  $action = $d.Actions.Create(0)
  $action.Path = $env:BBW_NODE
  $action.Arguments = $arguments
  $action.WorkingDirectory = $env:BBW_FOLDER
  $null = $folder.RegisterTaskDefinition($name, $d, 2, $user, $null, 3, $null)
} elseif ($env:BBW_OP -eq 'remove' -and $existing) {
  $folder.DeleteTask($name, 0)
}
$current = ReadTask
if (!$current) { 'missing' }
elseif ($current.Enabled -and $current.State -in 2,3,4) { 'ready' }
else { 'inactive' }
`, "Windows user task " + operation, {
    BBW_OP: operation, BBW_ID: id, BBW_SCRIPT: script, BBW_NODE: node, BBW_FOLDER: root,
  }).stdout.trim();
  if (!["ready", "inactive", "missing"].includes(response)) throw Error("Could not verify the Windows user task.");
  return result(response !== "missing", response === "ready");
}

function stat(file) { return lstatSync(file, { throwIfNoEntry: false }); }
function userFolder(dirs, create) {
  let path = realpathSync(homedir());
  for (const part of dirs) {
    path = join(path, part);
    if (!stat(path) && create) mkdirSync(path, { mode: 0o700 });
    if (stat(path) && !stat(path).isDirectory()) throw Error("Use a regular personal scheduler folder.");
  }
  return path;
}

export async function scheduler(operation) {
  if (!["status", "install", "remove"].includes(operation)) throw Error("Unknown reminder schedule request.");
  if (operation === "install" && (!stat(script)?.isFile() || /[\x00-\x1f]/u.test(root + node))) {
    throw Error("Use the complete original folder with an ordinary path.");
  }
  if (platform() === "win32") return windowsSchedule(operation);
  if (!["darwin", "linux"].includes(platform())) {
    if (operation !== "install") return result(false, false);
    throw Error("Scheduling is unavailable here. Use a calendar alert instead.");
  }
  const uid = process.getuid();
  if (uid === 0) throw Error("Use your normal desktop account.");
  const adapter = platform() === "darwin" ? mac(uid) : linux();
  const dir = userFolder(adapter.dirs, operation === "install");
  const files = Object.entries(adapter.files).map(([file, value]) => [join(dir, file), value]);
  function owned([path, value]) {
    const info = stat(path);
    if (!info) return false;
    if (!info.isFile() || info.nlink !== 1 || info.uid !== uid || info.size !== Buffer.byteLength(value)
      || readFileSync(path, "utf8") !== value) {
      throw Error("Existing scheduler file differs. Left it untouched. Check " + id + " in your desktop scheduler.");
    }
    return true;
  }
  const present = files.filter(owned);
  if (present.length && present.length !== files.length) throw Error("Incomplete schedule. Inspect " + id + " before changing it.");
  const active = adapter.active();
  if (!present.length && active) throw Error("This schedule name is already active. No changes made. Check " + id + ".");
  if (!present.length && operation !== "install") return result(false, false);
  if (operation === "status") return result(true, active && (adapter.enabled?.() ?? true));
  if (operation === "remove") {
    if (active || adapter.enabled?.()) adapter.disable();
    if (adapter.active() || adapter.enabled?.()) throw Error("Could not verify that the schedule stopped.");
    for (const file of present) if (owned(file)) unlinkSync(file[0]);
    adapter.reload?.();
    return result(false, false);
  }
  if (active && (adapter.enabled?.() ?? true)) return result(true, true);
  const created = [];
  try {
    if (!present.length) for (const file of files) {
      writeFileSync(file[0], file[1], { flag: "wx", mode: 0o600 });
      created.push(file);
    }
    adapter.enable(dir);
  } catch (error) {
    // Never remove an existing or modified file. A timed-out scheduler may
    // have accepted the request, so check again before clearing new files.
    if (created.length && !adapter.active() && !adapter.enabled?.()) {
      for (const file of created) if (owned(file)) unlinkSync(file[0]);
    }
    throw error;
  }
  return result(true, adapter.active() && (adapter.enabled?.() ?? true));
}
