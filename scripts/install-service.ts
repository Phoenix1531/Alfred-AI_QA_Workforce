// Usage: pnpm alfred:install-service [--uninstall] — installs Alfred's nightly schedule as systemd user units:
//   alfred-night.timer    fires every 10 minutes and 2 minutes after boot (the "cron" Omega's scheduler expects)
//   alfred-night.service  one tick: `pnpm alfred:nightly` (Omega decides if tonight is due; an unfinished night resumes)
// The tick holds a systemd sleep inhibitor, so the laptop does not suspend while a night runs.
// For the boot tick to run without anyone logging in: `loginctl enable-linger $USER`.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

const dir = join(homedir(), ".config/systemd/user");
const systemctl = (...args: string[]) => execFileSync("systemctl", ["--user", ...args], { stdio: "inherit" });
const off = (unit: string) => {
  try {
    systemctl("disable", "--now", unit);
  } catch {}
};

off("alfred-resume.service"); // replaced by the tick, which resumes unfinished nights itself
rmSync(join(dir, "alfred-resume.service"), { force: true });
if (process.argv.includes("--uninstall")) {
  off("alfred-night.timer");
  for (const u of ["alfred-night.timer", "alfred-night.service"]) rmSync(join(dir, u), { force: true });
  systemctl("daemon-reload");
  console.log("Alfred services removed.");
  process.exit(0);
}

const pnpm = execFileSync("which", ["pnpm"], { encoding: "utf8" }).trim();
// systemd starts with a bare PATH; keep node, pnpm, git, gh and tirion reachable.
const path = [dirname(process.execPath), dirname(pnpm), "/usr/local/bin", "/usr/bin", "/bin", join(homedir(), ".local/bin")].join(":");
mkdirSync(dir, { recursive: true });
writeFileSync(
  join(dir, "alfred-night.service"),
  `[Unit]\nDescription=Alfred nightly QA: one Omega schedule tick\nWants=network-online.target\nAfter=network-online.target\n\n[Service]\nType=simple\nWorkingDirectory=${resolve(".")}\nEnvironment=PATH=${path}\nExecStart=/usr/bin/systemd-inhibit --what=sleep:idle:handle-lid-switch --who=Alfred --why="Nightly QA run" ${pnpm} -s alfred:nightly\n`,
);
writeFileSync(
  join(dir, "alfred-night.timer"),
  `[Unit]\nDescription=Tick Alfred's nightly schedule every 10 minutes\n\n[Timer]\nOnBootSec=2min\nOnCalendar=*:0/10\nPersistent=true\nUnit=alfred-night.service\n\n[Install]\nWantedBy=timers.target\n`,
);
systemctl("daemon-reload");
systemctl("enable", "--now", "alfred-night.timer");
systemctl("restart", "alfred-night.timer");
console.log("Installed: Omega schedule tick every 10 minutes and at boot.");
console.log("Logs: journalctl --user -u alfred-night -f   ·   per night: runs/<night>/run.log");
console.log("To tick at boot without logging in: loginctl enable-linger $USER");
