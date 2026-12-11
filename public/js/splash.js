// @ts-check
/** Pure logic for the splash page: reading a saved board and mapping creation errors. */

import { extractPlan, migratePlan, validatePlan } from "./plan-io.js";
import { planFromJiraCsv, EMPTY_IMPORT } from "./jira-csv.js";
import { summaryLines } from "./jira-summary.js";
import { saveToken, saveName, saveNewPlanSecrets } from "./session.js";

export const SAVED_BOARD_KEY = "sprintplan:board";

/** @param {unknown} parsed @param {"file" | "restore"} mode @returns {{ ok: true, plan: any } | { ok: false, reason: string }} */
function readPlan(parsed, mode) {
  const ext = extractPlan(parsed, mode);
  if (!ext.ok) return ext;
  const mig = migratePlan(ext.plan);
  if (!mig.ok) return mig;
  return validatePlan(mig.plan);
}

/** The board an earlier version autosaved in this browser. @param {string | null} raw */
export function savedBoardFromStorage(raw) {
  if (raw === null) return { ok: /** @type {const} */ (false) };
  try {
    const r = readPlan(JSON.parse(raw), "restore");
    return r.ok ? r : { ok: /** @type {const} */ (false) };
  } catch {
    return { ok: /** @type {const} */ (false) };
  }
}

/** A downloaded board file. @param {unknown} parsed */
export function savedBoardFromFile(parsed) {
  return readPlan(parsed, "file");
}

/** @type {Record<number, string>} */
const STATUS_MESSAGES = {
  403: "The security check failed. Please try again.",
  429: "Too many plans created from here. Try again later.",
  503: "Plan creation is busy. Try again in a minute.",
};
const FILE_MESSAGES = {
  invalid_plan: "That file isn't a valid board.",
  too_large: "That board is too large to start a plan from.",
};

/**
 * @param {number} status @param {string | undefined} code the server's error code
 * @param {boolean} hasBoard whether a board file or saved board was sent
 */
export function createErrorMessage(status, code, hasBoard) {
  if (STATUS_MESSAGES[status]) return STATUS_MESSAGES[status];
  if (hasBoard && (status === 400 || status === 413)) {
    return FILE_MESSAGES[/** @type {keyof typeof FILE_MESSAGES} */ (code ?? "")] ?? FILE_MESSAGES.invalid_plan;
  }
  if (status === 400) return "Enter a plan name and your name.";
  return "Something went wrong. Try again in a moment.";
}

/**
 * Keep what this browser can of a new plan, and return where to go. The URL
 * always carries the Facilitator secret, so a browser that stores nothing is
 * still admitted as Facilitator; the board strips it before anything else.
 * @param {{ planId: string, teamSecret: string, facilitatorSecret: string, participantToken: string }} c
 * @param {string} name
 * @param {{ local: import("./session.js").KeyStore | null, tab: import("./session.js").KeyStore | null }} stores
 */
export function enterPlanUrl(c, name, { local, tab }) {
  saveToken(local, c.planId, c.participantToken);
  saveName(local, name);
  saveNewPlanSecrets(tab, c.planId, c);
  return `/plan/${c.planId}#f=${c.facilitatorSecret}`;
}

/** What the board-file zone shows for the chosen file name. @param {string | null} name */
export function fileZoneLabel(name) {
  return name ? { text: name, canRemove: true } : { text: "No file chosen", canRemove: false };
}

const UNREADABLE = "That file couldn't be read.";
const MAX_FILE_MB = 10;
const TOO_LARGE = `That file is too large. The limit is ${MAX_FILE_MB} MB.`;
const NO_TICKETS = "That Jira export has no tickets to import.";

/** @typedef {{ plan?: any, error?: string, summary?: string[], stale?: boolean }} BoardFileResult */

/**
 * Reads a chosen board file (a Jira CSV or a downloaded board JSON).
 * @param {{ name: string, size?: number, text: () => Promise<string> }} file @param {string} startDate
 * @returns {Promise<BoardFileResult>}
 */
export async function readBoardFile(file, startDate) {
  /** @type {string} */
  let text;
  if ((file.size ?? 0) > MAX_FILE_MB * 1024 * 1024) return { error: TOO_LARGE };
  try {
    text = await file.text();
  } catch {
    return { error: UNREADABLE };
  }
  if (/\.csv$/i.test(file.name)) {
    const r = planFromJiraCsv(text, startDate);
    if (r.ok && r.report) return { plan: r.plan, summary: summaryLines(r.report) };
    return { error: r.reason === EMPTY_IMPORT ? NO_TICKETS : `That file can't be used: ${r.reason}.` };
  }
  try {
    const r = savedBoardFromFile(JSON.parse(text));
    return r.ok ? { plan: r.plan } : { error: `That file can't be used: ${r.reason}.` };
  } catch {
    return { error: "That file isn't valid JSON." };
  }
}

/**
 * Tracks the latest chosen file so a slow read of an earlier one is ignored.
 * @template F
 * @param {(file: F) => Promise<BoardFileResult>} read
 */
export function createBoardFileReader(read) {
  let seq = 0;
  /** @type {Promise<BoardFileResult> | null} */
  let promise = null;
  let pending = false;
  return {
    /** @param {F | null} file */
    select(file) {
      const mine = ++seq;
      if (file === null) {
        promise = null;
        pending = false;
        return null;
      }
      pending = true;
      promise = read(file).catch(() => ({ error: UNREADABLE })).then((r) => {
        if (mine !== seq) return { stale: true };
        pending = false;
        return r;
      });
      return promise;
    },
    current: () => promise,
    busy: () => pending,
  };
}
