import { seal, unseal } from "./security.js";

const TURNS = 12;
const SUMMARIES = 3;
const DAY = 86400;
const boxId = (session, id) => `private:${session}:${id}`;
const summaryId = (session, id) => `summary:${session}:${id}`;

// Ordinary boxes retain the original IV.ciphertext format. Prefixes distinguish
// completed blocks from fresh turns without duplicating the last two messages.
const RECENT = "recent:";
const SUMMARY = "summary:";
const fresh = `private_session=? AND private_box IS NOT NULL AND instr(private_box, ':')=0
  AND id<? AND done>unixepoch()-?`;

async function readTurn(env, session, row) {
  const box = row.private_box.replace(/^recent:/, "");
  const turn = await unseal(env, boxId(session, row.id), box);
  return { date: row.done, ...JSON.parse(turn) };
}

export async function privateContext(env, job, session) {
  const empty = { private_context: [], private_summary: "", summarize_private: false };
  if (job.chat_id <= 0) return empty;
  // Bind the actual session of this lease, including the owner status checked at poll time.
  const [, history] = await env.DB.batch([
    env.DB.prepare("UPDATE jobs SET private_session=? WHERE id=? AND lease=? AND done IS NULL")
      .bind(session, job.id, job.lease),
    env.DB.prepare(`SELECT id,done,private_box FROM jobs
      WHERE private_session=? AND private_box IS NOT NULL AND id<? AND done>unixepoch()-?
      ORDER BY id DESC LIMIT ?`).bind(session, job.id, DAY, TURNS + 2 + SUMMARIES),
  ]);
  const rows = history.results.reverse();
  const turns = rows.filter(row => !row.private_box.startsWith(SUMMARY));
  const summaries = rows.filter(row => row.private_box.startsWith(SUMMARY));
  const texts = await Promise.all(summaries.map(row =>
    unseal(env, summaryId(session, row.id), row.private_box.slice(SUMMARY.length))));
  return {
    private_context: await Promise.all(turns.slice(-TURNS).map(row => readTurn(env, session, row))),
    private_summary: texts.join("\n\n"),
    summarize_private: turns.filter(row => !row.private_box.startsWith(RECENT)).length === TURNS - 1,
  };
}

function detail(text, kind) {
  return { text, truncated: false, file_kind: kind ?? null };
}

function keyPoint(part) {
  if (!part.text) return `[${part.file_kind}]`;
  const lines = part.text.split(/[。！？\n]+/).map(line => line.trim()).filter(Boolean);
  const point = lines.find(line => /记住|喜欢|偏好|决定|确认|要求|不要|必须|已完成|下一步|待办/.test(line));
  const chars = [...(point || lines[0] || part.text)];
  return chars.length > 46 ? chars.slice(0, 45).join("") + "…" : chars.join("");
}

function extract(turns) {
  return turns.map(t => `问：${keyPoint(t.user)} 答：${keyPoint(t.assistant)}`).join("\n");
}

export async function privateReply(env, job, event) {
  const session = job.private_session;
  if (!session || event.type !== "done") return { box: null };
  const message = JSON.parse(job.payload);
  const turn = {
    user: detail(message.text, message.attachment?.kind),
    assistant: detail(event.text.trim(), event.file_kind),
  };
  const box = await seal(env, boxId(session, job.id), JSON.stringify(turn));
  const db = env.DB;
  const { results: ids } = await db.prepare(`SELECT id FROM jobs WHERE ${fresh} ORDER BY id`)
    .bind(session, job.id, DAY).all();
  if (ids.length < TURNS - 1) return { box };

  let summary = typeof event.private_summary === "string" ? event.private_summary.trim() : "";
  if (!summary || [...summary].length > 1200) {
    const { results } = await db.prepare(`SELECT id,done,private_box FROM jobs WHERE ${fresh} ORDER BY id`)
      .bind(session, job.id, DAY).all();
    const prior = await Promise.all(results.map(row => readTurn(env, session, row)));
    summary = extract([...prior, turn]);
  }
  // Anchor each summary to its oldest turn so compression never restarts its 24 h lifetime.
  const first = ids[0].id, last = ids.at(-1).id;
  const packed = SUMMARY + await seal(env, summaryId(session, first), summary);
  const compact = db.prepare(`UPDATE jobs SET
      private_box=CASE WHEN id=? THEN ? WHEN id=? THEN ? || private_box END,
      private_session=CASE WHEN id IN (?,?) THEN private_session END
    WHERE private_session=? AND id<? AND private_box IS NOT NULL AND private_box NOT LIKE 'summary:%'
      AND EXISTS (SELECT 1 FROM jobs WHERE id=? AND lease=? AND done IS NOT NULL)`)
    .bind(first, packed, last, RECENT, first, last, session, job.id, job.id, job.lease);
  const trim = db.prepare(`UPDATE jobs SET private_box=NULL,private_session=NULL WHERE id IN (
    SELECT id FROM jobs WHERE private_session=? AND private_box LIKE 'summary:%'
    ORDER BY id DESC LIMIT -1 OFFSET ?)`).bind(session, SUMMARIES);
  return { box: RECENT + box, compact, trim };
}

export function expireHistory(db) {
  return db.prepare(`UPDATE jobs SET private_box=NULL,private_session=NULL
    WHERE private_box IS NOT NULL AND done<=unixepoch()-?`).bind(DAY);
}
