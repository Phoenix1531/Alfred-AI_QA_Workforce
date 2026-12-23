// alfred schedule install|uninstall — the nightly schedule as systemd user units, one pair per product:
//   alfred-<app>.timer    fires every 10 minutes and 2 minutes after boot (the "cron" Omega's scheduler expects)
//   alfred-<app>.service  one tick: `alfred nightly` in the product's .alfred folder (Omega decides if tonight is due;
//                         an unfinished night resumes). The tick holds a sleep inhibitor, so a laptop does not suspend.
// For the boot tick to run without anyone logging in: `loginctl enable-linger $USER`.
// shortcut: Linux (systemd) only; macOS launchd and CI schedules are follow-ups.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AlfredConfig } from "./config.js";
import { alfredArgs } from "./paths.js";

const units = join(homedir(), ".config/systemd/user");
const systemctl = (...args: string[]) => execFileSync("/usr/bin/systemctl", ["--user", ...args], { stdio: "inherit" });
const unitName = (config: AlfredConfig) => `alfred-${config.app.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

export function install(alfredDir: string, config: AlfredConfig) {
  const name = unitName(config);
  // systemd starts with a bare PATH; keep node, git and tirion reachable for the night's child processes.
  const path = [dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin", join(homedir(), ".local/bin")].join(":");
  const exec = [process.execPath, ...alfredArgs("nightly")].map((a) => `"${a}"`).join(" ");
  mkdirSync(units, { recursive: true });
  writeFileSync(
    join(units, `${name}.service`),
    `[Unit]\nDescription=Alfred nightly QA for ${config.app.name}: one Omega schedule tick\nWants=network-online.target\nAfter=network-online.target\n\n[Service]\nType=simple\nWorkingDirectory=${alfredDir}\nEnvironment=PATH=${path}\nExecStart=/usr/bin/systemd-inhibit --what=sleep:idle:handle-lid-switch --who=Alfred --why="Nightly QA run" ${exec}\n`,
  );
  writeFileSync(
    join(units, `${name}.timer`),
    `[Unit]\nDescription=Tick Alfred's nightly schedule for ${config.app.name} every 10 minutes\n\n[Timer]\nOnBootSec=2min\nOnCalendar=*:0/10\nPersistent=true\nUnit=${name}.service\n\n[Install]\nWantedBy=timers.target\n`,
  );
  systemctl("daemon-reload");
  systemctl("enable", "--now", `${name}.timer`);
  console.log(`Installed ${name}.timer: the schedule ticks every 10 minutes; tonight's run starts at ${config.schedule?.at ?? "23:00"}.`);
  console.log(`Logs: journalctl --user -u ${name} -f   ·   per night: ${alfredDir}/runs/<night>/run.log`);
}

export function uninstall(config: AlfredConfig) {
  const name = unitName(config);
  try {
    systemctl("disable", "--now", `${name}.timer`);
  } catch {}
  for (const u of [`${name}.timer`, `${name}.service`]) rmSync(join(units, u), { force: true });
  systemctl("daemon-reload");
  console.log(`Removed ${name}.timer and ${name}.service.`);
}
