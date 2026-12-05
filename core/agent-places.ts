import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { settingText } from "./settings.ts";

export type Places = {
  agent: "claude" | "antigravity";
  skills: string;
  rules: string;
  projectSkills: (cwd: string) => string;
  projectRules: (cwd: string) => string;
};

export const AGY_RULE_HEAD = "---\ntrigger: always_on\n---\n";

export function claudePlaces(): Places {
  const claude = settingText("claudeHome") ?? join(homedir(), ".claude");
  return {
    agent: "claude", skills: join(claude, "skills"), rules: join(claude, "rules"),
    projectSkills: (cwd) => join(cwd, ".claude", "skills"), projectRules: (cwd) => join(cwd, ".claude", "rules"),
  };
}

export function agyPlaces(): Places {
  const config = join(dirname(settingText("antigravityHome") ?? join(homedir(), ".gemini", "antigravity-cli")), "config");
  return {
    agent: "antigravity", skills: join(config, "skills"), rules: join(config, "rules"),
    projectSkills: (cwd) => join(cwd, ".agents", "skills"), projectRules: (cwd) => join(cwd, ".agents", "rules"),
  };
}

export const places = (): Places => (settingText("saveFor") === "antigravity" ? agyPlaces() : claudePlaces());

export const ruleText = (text: string, p = places()): string =>
  p.agent === "antigravity" && !/^---\r?\n/.test(text) ? AGY_RULE_HEAD + text : text;
