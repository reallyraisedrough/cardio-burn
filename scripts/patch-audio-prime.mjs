/**
 * Applies the set-complete alarm fix in place, without reformatting anything.
 *
 * lib/audio.ts builds its AudioContext lazily inside notifySetComplete(), which
 * the workout timer calls from a completion callback - outside any user gesture.
 * Browsers refuse resume() there and `catch { return; }` hides it, so the beep
 * never sounds. This patch:
 *   1. exports primeAudio(): creates and resumes the single shared context;
 *   2. makes a refused resume visible instead of swallowing it;
 *   3. calls primeAudio() in beginWorkout(), beside startMusic(), inside the tap.
 *
 * Idempotent: exits 0 with "already applied" if primeAudio is present.
 * Every anchor is checked before writing; on any mismatch nothing is written.
 *
 * Run: node scripts/patch-audio-prime.mjs
 * Then: npx tsc --noEmit && npm run build
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const AUDIO = join(root, "lib/audio.ts");
const CLIENT = join(root, "components/WorkoutClient.tsx");

const BEEP_DOC = "/** Short Web Audio beep alarm (no external assets). */";
const IMPORT = 'import { notifySetComplete } from "@/lib/audio";';
const RESUME_BLOCK =
  /if \(ctx\.state === "suspended"\) \{\s*try \{\s*await ctx\.resume\(\);\s*\} catch \{\s*return;\s*\}\s*\}/;
const BEGIN =
  /(\/\/ Inside the Begin tap, so iOS\/Chrome autoplay rules allow it\.\n)([ \t]*)startMusic\(\);/;

const PRIME_FN = `/**
 * Create and resume the one shared AudioContext from inside a user gesture.
 * Browsers only allow resume() with user activation, so the workout-start tap
 * primes this context; the set-complete beep then uses the same running one.
 */
export function primeAudio(): AudioContext | null {
  const ctx = getCtx();
  if (!ctx) return null;
  if (ctx.state === "suspended") {
    void ctx.resume().catch((err: unknown) => {
      console.warn("[audio] resume failed while priming", err);
    });
  }
  return ctx;
}

`;

const RESUME_FIX = `if (ctx.state !== "running") {
    try {
      await ctx.resume();
    } catch (err) {
      console.warn("[audio] beep skipped: context is", ctx.state, err);
      return;
    }
  }`;

const audio = readFileSync(AUDIO, "utf8");
const client = readFileSync(CLIENT, "utf8");

if (audio.includes("primeAudio") && client.includes("primeAudio")) {
  console.log("patch-audio-prime: already applied.");
  process.exit(0);
}

function bad(msg) {
  console.error(`patch-audio-prime: ${msg}`);
  console.error("Nothing written.");
  process.exit(1);
}

if (!audio.includes(BEEP_DOC)) bad(`lib/audio.ts: anchor missing (${BEEP_DOC})`);
if (!RESUME_BLOCK.test(audio)) bad("lib/audio.ts: resume block not found");
if (!client.includes(IMPORT)) bad(`components/WorkoutClient.tsx: anchor missing (${IMPORT})`);
if (!BEGIN.test(client)) bad("components/WorkoutClient.tsx: beginWorkout startMusic() not found");

const nextAudio = audio
  .replace(BEEP_DOC, PRIME_FN + BEEP_DOC)
  .replace(RESUME_BLOCK, RESUME_FIX);
const nextClient = client
  .replace(IMPORT, 'import { notifySetComplete, primeAudio } from "@/lib/audio";')
  .replace(
    BEGIN,
    (_, comment, indent) =>
      `${comment}${indent}startMusic();\n${indent}primeAudio(); // same shared AudioContext as the beep`
  );

if (!nextAudio.includes("export function primeAudio")) bad("lib/audio.ts: post-check failed");
if (!nextAudio.includes('ctx.state !== "running"')) bad("lib/audio.ts: post-check failed");
if (!nextClient.includes("primeAudio();")) bad("components/WorkoutClient.tsx: post-check failed");

writeFileSync(AUDIO, nextAudio);
writeFileSync(CLIENT, nextClient);
console.log("patched lib/audio.ts: primeAudio() + visible resume failure");
console.log("patched components/WorkoutClient.tsx: primeAudio() in beginWorkout");
console.log("next: npx tsc --noEmit && npm run build");
