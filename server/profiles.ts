import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

export const JukeProfileLabel = "juke.profile";
const profilesPath = () => join(process.env.PASEO_HOME || join(homedir(), ".paseo"), "plugin-data", "juke-profiles.json");
const strict = { profile: "strict" } as const;

/** Understand legacy entries with a judge choice, but always assess in the role's own session. */
export async function profileFor(labels: Record<string, string> | null | undefined) {
  if (!labels) return null;
  if (labels[JukeProfileLabel] === "strict") return strict;
  try {
    const map = JSON.parse(await readFile(profilesPath(), "utf8"));
    for (const [key, value] of Object.entries(labels)) {
      const entry = map.labels?.[key]?.[value];
      if (entry === "same-session:strict" || entry === "strict" || entry?.profile === "strict") return strict;
    }
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
  return null;
}
