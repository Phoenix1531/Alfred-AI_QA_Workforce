// Usage: pnpm alfred:install-service [HH:MM] [--uninstall] — installs Alfred as systemd user services:
//   alfred-night.timer + .service  starts the nightly QA run at HH:MM (default 23:00), resuming an unfinished night first
//   alfred-resume.service          at boot/login, resumes a night that a power cut interrupted (exits if there is none)
// Both restart on failure. For the boot unit to start without anyone logging in: `loginctl enable-linger $USER`.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const dir = join(homedir(), ".config/systemd/user");
const units = ["alfred-night.timer", "alfred-night.service", "alfred-resume.service"];
const systemctl = (...args: string[]) => execFileSync("systemctl", ["--user", ...args], { stdio: "inherit" });

if (process.argv.includes("--uninstall")) {
  for (const u of ["alfred-night.timer", "alfred-resume.service"]) {
    try {
      systemctl("disable", "--now", u);
    } catch {}
  }
  for (const u of units) rmSync(join(dir, u), { force: true });
  systemctl("daemon-reload");
  console.log("Alfred services removed.");
  process.exit(0);
}

const at = process.argv.slice(2).find((a) => /^\d{1,2}:\d{2}$/.test(a)) ?? "23:00";
const repo = resolve(".");
const pnpm = execFileSync("which", ["pnpm"], { encoding: "utf8" }).trim();
// systemd starts with a bare PATH; keep node, pnpm, git, gh and tirion reachable.
const path = [dirname(process.execPath), dirname(pnpm), "/usr/local/bin", "/usr/bin", "/bin", join(homedir(), ".local/bin")].join(":");
const service = (desc: string, args: string) => `[Unit]
Description=${desc}
Wants=network-online.target
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${repo}
Environment=PATH=${path}
ExecStart=${pnpm} -s alfred:night ${args}
Restart=on-failure
RestartSec=60
`;

mkdirSync(dir, { recursive: true });
writeFileSync(join(dir, "alfred-night.service"), service("Alfred nightly QA run", "--resume"));
writeFileSync(join(dir, "alfred-resume.service"), `${service("Alfred: resume an interrupted nightly QA run", "--resume-only")}\n[Install]\nWantedBy=default.target\n`);
writeFileSync(
  join(dir, "alfred-night.timer"),
  `[Unit]\nDescription=Start Alfred's nightly QA run at ${at}\n\n[Timer]\nOnCalendar=*-*-* ${at}:00\nUnit=alfred-night.service\n\n[Install]\nWantedBy=timers.target\n`,
);
systemctl("daemon-reload");
systemctl("enable", "--now", "alfred-night.timer");
systemctl("enable", "alfred-resume.service");
console.log(`Installed. Nightly run at ${at}; interrupted nights resume at boot.`);
console.log("Logs: journalctl --user -u alfred-night -u alfred-resume -f");
console.log("To start at boot without logging in: loginctl enable-linger $USER");
