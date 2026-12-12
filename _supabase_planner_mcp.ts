// 스터디 플래너 MCP 커넥터(2026-11-30 사용자 「해보자」) — Claude·ChatGPT 앱에서 말로 플래너 쓰기
// 배포: Dashboard → Edge Functions → Deploy a new function → name = planner-mcp → 이 코드 → Deploy
//       → 함수 설정에서 «Enforce JWT verification» 끔(커넥터는 우리 토큰 없이 부름 — 대신 주소의 개인 키로 확인)
// 연결 주소: https://<project>.supabase.co/functions/v1/planner-mcp?key=<개인 키>  (planner.html «Claude 연결»에서 발급)
// 개인 키는 SHA-256 해시만 planner_mcp_keys 에 저장. 키 하나 = 학생 한 명, 그 학생 플래너만 읽고 씀.
// MCP Streamable HTTP(JSON 응답만, 세션 없음): initialize · tools/list · tools/call · ping
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const sb = createClient(SUPABASE_URL, SERVICE_KEY);
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "content-type, mcp-protocol-version, mcp-session-id, authorization", "Access-Control-Allow-Methods": "POST, GET, OPTIONS" };
const SUBJECTS: Record<string, string> = { en: "영어", ma: "수학", ko: "국어", sc: "과학", etc: "기타" };
const SUB_ALIAS: Record<string, string> = { 영어: "en", english: "en", 수학: "ma", math: "ma", 국어: "ko", korean: "ko", 과학: "sc", science: "sc", 통합과학: "sc", 기타: "etc", other: "etc", 사회: "etc", 한국사: "etc" };
const DOW = ["월", "화", "수", "목", "금", "토", "일"];

function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } }); }
function kstToday() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
function addDays(d: string, n: number) { const t = new Date(d + "T00:00:00Z"); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); }
function dowBit(d: string) { const w = new Date(d + "T00:00:00Z").getUTCDay(); return 1 << ((w + 6) % 7); }
function sub(s?: string) { if (!s) return "etc"; const k = String(s).trim().toLowerCase(); return SUBJECTS[k] ? k : (SUB_ALIAS[k] || SUB_ALIAS[String(s).trim()] || "etc"); }
// 12-12: 날짜를 안 주면 오늘, 잘못 주면 거절(엉뚱하게 오늘 기록을 바꾸지 않게)
function okDate(d?: string) {
  if (d == null || String(d).trim() === "") return kstToday();
  const s = String(d).trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || new Date(s + "T00:00:00Z").toISOString().slice(0, 10) !== s) throw new Error(`날짜 «${s}»를 알아볼 수 없어요. YYYY-MM-DD 로 적어 주세요`);
  return s;
}
function kday(t: string) { return new Date(new Date(t).getTime() + 9 * 3600e3).toISOString().slice(0, 10); }
function hm(m: number) { return `${Math.floor(m / 60)}시간 ${m % 60}분`; }
function daysLabel(n: number) { if (n === 127) return "매일"; if (n === 31) return "평일"; if (n === 96) return "주말"; return DOW.filter((_, i) => n & (1 << i)).join("·"); }
async function sha256(s: string) { const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)); return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join(""); }

async function memberFromKey(key: string | null) {
  if (!key || key.length < 20 || key.length > 200) return null;
  const { data } = await sb.from("planner_mcp_keys").select("member_id, members(name, role)").eq("key_hash", await sha256(key)).eq("revoked", false).maybeSingle();
  if (!data) return null;
  // 반 소속일 때만(11-30 사용자 «반에서 빠지면 연결도 자동으로 멈춤») — 관리자는 예외
  let inactive = false;
  if ((data as any).members?.role !== "admin") {
    const { count } = await sb.from("class_members").select("member_id", { count: "exact", head: true }).eq("member_id", data.member_id);
    inactive = !count;
  }
  if (!inactive) sb.from("planner_mcp_keys").update({ last_used_at: new Date().toISOString() }).eq("key_hash", await sha256(key)).then(() => {});
  return { id: data.member_id as string, name: (data as any).members?.name || "", inactive };
}

// ---- 플래너 한 장 읽고 쓰기(planner.html 과 같은 꼴) ----
// 12-12: 못 읽으면 빈 장으로 덮어쓰지 않고 멈춘다 · 저장은 읽은 판(updated_at)이 그대로일 때만(동시 저장 덮어쓰기 방지)
type Page = { goal: string; todo: any[]; cells: Record<string, string>; log: any[]; rdone: Record<string, any>; exists?: boolean; ver?: string | null };
async function loadPage(mid: string, day: string): Promise<Page> {
  const { data, error } = await sb.from("planner_days").select("goal,todo,cells,log,rdone,updated_at").eq("member_id", mid).eq("day", day).maybeSingle();
  if (error) throw new Error("플래너를 불러오지 못했어요. 잠시 뒤 다시 해 주세요");
  return { goal: data?.goal || "", todo: Array.isArray(data?.todo) ? data!.todo : [], cells: (data?.cells && typeof data.cells === "object") ? data.cells : {}, log: Array.isArray(data?.log) ? data!.log : [], rdone: (data?.rdone && typeof data.rdone === "object" && !Array.isArray(data.rdone)) ? data.rdone : {}, exists: !!data, ver: data ? (data.updated_at ?? null) : null };
}
function minutesBySub(p: Page) {
  const m: Record<string, number> = { en: 0, ma: 0, ko: 0, sc: 0, etc: 0 };
  for (const k of Object.keys(p.cells)) m[sub(p.cells[k])] += 10;
  for (const l of p.log) m[sub(l.s)] += (l.m | 0);
  return m;
}
async function savePage(mid: string, day: string, p: Page): Promise<boolean> {
  const by = minutesBySub(p); const tot = Math.min(1440, Object.values(by).reduce((a, b) => a + b, 0));
  const row = { goal: p.goal.slice(0, 100), todo: p.todo.slice(0, 40), cells: p.cells, log: p.log.slice(0, 40), rdone: p.rdone, minutes: tot, by_sub: by, updated_at: new Date().toISOString() };
  if (p.exists) {
    let q = sb.from("planner_days").update(row).eq("member_id", mid).eq("day", day);
    q = p.ver == null ? q.is("updated_at", null) : q.eq("updated_at", p.ver);
    const { data, error } = await q.select("day");
    if (error) throw new Error("저장하지 못했어요");
    return (data || []).length > 0;
  }
  const { error } = await sb.from("planner_days").insert({ member_id: mid, day, ...row });
  if (error) { if ((error as any).code === "23505") return false; throw new Error("저장하지 못했어요"); }
  return true;
}
// 읽고-고치고-쓰기를 몇 번까지 다시 해 본다(그사이 다른 곳에서 고쳤으면 새로 읽어 다시 적용)
async function mutate(mid: string, day: string, fn: (p: Page) => string): Promise<string> {
  for (let i = 0; i < 4; i++) {
    const p = await loadPage(mid, day);
    const msg = fn(p);
    if (await savePage(mid, day, p)) return msg;
  }
  throw new Error("다른 곳에서 동시에 고치고 있어 저장하지 못했어요. 다시 해 주세요");
}
async function routinesFor(mid: string, day: string) {
  const { data } = await sb.from("planner_routines").select("id,title,subject,days,start_day,end_day").eq("member_id", mid);
  return (data || []).filter((r: any) => (r.days & dowBit(day)) && r.start_day <= day && (!r.end_day || r.end_day >= day));
}
async function homework(mid: string, day: string) {
  const { data: cls } = await sb.from("class_members").select("class_id").eq("member_id", mid);
  const ids = (cls || []).map((c: any) => c.class_id);
  if (!ids.length) return [];
  const { data: hw } = await sb.from("planner_homework").select("id,title,subject,start_day,due,quiz").in("class_id", ids).lte("start_day", day).gte("due", addDays(day, -7)).order("due");
  // 12-12: 보이는 숙제만 골라 완료를 읽고, 퀴즈 시각은 한국 날짜로 비교
  const list = hw || [], hwIds = list.map((h: any) => h.id), quizzes = [...new Set(list.filter((h: any) => h.quiz).map((h: any) => h.quiz))];
  const minStart = list.reduce((m: string, h: any) => (!m || h.start_day < m ? h.start_day : m), "");
  const { data: done } = hwIds.length ? await sb.from("planner_hw_done").select("hw_id").eq("member_id", mid).in("hw_id", hwIds) : { data: [] as any[] };
  const { data: qd } = quizzes.length ? await sb.from("quiz_done").select("quiz,at").eq("member_id", mid).in("quiz", quizzes).gte("at", minStart + "T00:00:00+09:00") : { data: [] as any[] };
  const dset = new Set((done || []).map((x: any) => x.hw_id));
  return list.map((h: any) => ({ ...h, done: dset.has(h.id) || (!!h.quiz && (qd || []).some((q: any) => q.quiz === h.quiz && kday(q.at) >= h.start_day)) }));
}

// ---- 도구 ----
const DATE = { type: "string", description: "날짜 YYYY-MM-DD (없으면 오늘, 한국 시간)" };
const TOOLS = [
  { name: "get_day", description: "그날 플래너를 본다: 목표, 할 일(반복 포함, 완료 여부), 선생님 숙제, 과목별 공부 시간, 한 일 기록.", inputSchema: { type: "object", properties: { date: DATE }, additionalProperties: false } },
  { name: "add_todo", description: "할 일을 추가한다. repeat 를 주면 반복 할 일(매일·평일·주말·요일)로 만든다.", inputSchema: { type: "object", properties: { title: { type: "string", description: "할 일 (80자 이내)" }, subject: { type: "string", description: "과목: 영어·수학·국어·과학·기타" }, date: DATE, repeat: { type: "string", description: "none | daily | weekdays | weekends | 요일 목록(예: 월,수,금)" } }, required: ["title"], additionalProperties: false } },
  { name: "complete_todo", description: "할 일(반복 할 일 포함)을 완료로 표시한다. 제목 일부로 찾는다.", inputSchema: { type: "object", properties: { title_contains: { type: "string" }, date: DATE, undo: { type: "boolean", description: "true 면 완료 취소" } }, required: ["title_contains"], additionalProperties: false } },
  { name: "log_study", description: "공부한 것을 기록한다(계획에 없던 공부도). 과목별 공부 시간에 더해진다.", inputSchema: { type: "object", properties: { what: { type: "string", description: "무엇을 했나 (80자 이내)" }, subject: { type: "string" }, minutes: { type: "integer", minimum: 5, maximum: 600 }, date: DATE }, required: ["what", "minutes"], additionalProperties: false } },
  { name: "set_goal", description: "그날 목표 한 줄을 정한다.", inputSchema: { type: "object", properties: { goal: { type: "string" }, date: DATE }, required: ["goal"], additionalProperties: false } },
  { name: "week_summary", description: "최근 7일 공부 시간(과목별·날짜별)과 연속 공부 일수.", inputSchema: { type: "object", properties: {}, additionalProperties: false } },
];

function parseRepeat(r?: string): number {
  if (!r) return 0; const s = r.trim().toLowerCase();
  if (["none", "안 함", "no", ""].includes(s)) return 0;
  if (["daily", "매일", "everyday"].includes(s)) return 127;
  if (["weekdays", "평일"].includes(s)) return 31;
  if (["weekends", "주말"].includes(s)) return 96;
  // 12-12: 낱말 단위로 정확히 맞춘다(«월요일»을 월·일로 읽던 문제)
  const en = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  let n = 0;
  for (let tok of s.split(/[\s,·/、]+/).filter(Boolean)) {
    tok = tok.replace(/요일$/, "");
    const k = DOW.indexOf(tok); if (k >= 0) { n |= 1 << k; continue; }
    const e = en.findIndex((x) => tok === x || (tok.length >= 3 && x.startsWith(tok.slice(0, 3)) && /^[a-z]+$/.test(tok)));
    if (e >= 0) { n |= 1 << e; continue; }
    throw new Error(`반복 요일 «${tok}»를 알아볼 수 없어요. 매일·평일·주말 또는 월,수,금 처럼 적어 주세요`);
  }
  return n;
}

async function callTool(m: { id: string; name: string }, name: string, a: any): Promise<string> {
  const day = okDate(a?.date);
  if (name === "get_day") {
    const p = await loadPage(m.id, day), rt = await routinesFor(m.id, day), hw = await homework(m.id, day), by = minutesBySub(p);
    const lines = [`${day} ${m.name} 플래너`, `목표: ${p.goal || "(없음)"}`];
    const todos = [...rt.filter((r: any) => p.rdone[r.id] !== "skip").map((r: any) => `${p.rdone[r.id] === true ? "✓" : "□"} ${r.title} [반복 ${daysLabel(r.days)} · ${SUBJECTS[sub(r.subject)]}]`), ...p.todo.map((t: any) => `${t.done ? "✓" : "□"} ${t.t} [${SUBJECTS[sub(t.s)]}]`)];
    lines.push("할 일:", ...(todos.length ? todos : ["(없음)"]));
    lines.push("선생님 숙제:", ...(hw.length ? hw.map((h: any) => `${h.done ? "✓" : "□"} ${h.title} (~${h.due})`) : ["(없음)"]));
    const bySub = Object.entries(by).filter(([, v]) => v).map(([k, v]) => `${SUBJECTS[k]} ${v}분`).join(", ");
    lines.push(`공부 시간: ${hm(Object.values(by).reduce((x, y) => x + y, 0))}` + (bySub ? ` (${bySub})` : ""));
    if (p.log.length) lines.push("한 일 기록:", ...p.log.map((l: any) => `- ${l.t} ${l.m}분 [${SUBJECTS[sub(l.s)]}]`));
    return lines.join("\n");
  }
  if (name === "add_todo") {
    const title = String(a.title || "").trim().slice(0, 80); if (!title) throw new Error("할 일 제목이 비었어요");
    const days = parseRepeat(a.repeat);
    if (days) {
      const { count } = await sb.from("planner_routines").select("id", { count: "exact", head: true }).eq("member_id", m.id).or(`end_day.is.null,end_day.gte.${kstToday()}`);   // 끝난 반복은 세지 않음
      if ((count || 0) >= 30) throw new Error("반복 할 일은 30개까지예요");
      const { error } = await sb.from("planner_routines").insert({ member_id: m.id, title, subject: sub(a.subject), days, start_day: day });
      if (error) throw new Error(error.message);
      return `반복 할 일 «${title}» 추가 (${daysLabel(days)}, ${day}부터)`;
    }
    return await mutate(m.id, day, p => {
      if (p.todo.length >= 40) throw new Error("할 일은 하루 40개까지예요");
      p.todo.push({ id: Date.now(), t: title, s: sub(a.subject), done: false });
      return `${day} 할 일 «${title}» 추가`;
    });
  }
  if (name === "complete_todo") {
    const q = String(a.title_contains || "").trim(); if (!q) throw new Error("찾을 제목이 비었어요");
    const undo = !!a.undo, rts = await routinesFor(m.id, day);
    return await mutate(m.id, day, p => {
      // 12-12: 제목이 정확히 같은 것 먼저, 아니면 일부가 맞는 것 중 바꿀 수 있는 것 — 둘 이상이면 고르게 묻는다
      type C = { label: string; apply: () => void; done: boolean };
      const cands: C[] = [
        ...p.todo.map((x: any): C => ({ label: String(x.t), done: !!x.done, apply: () => { x.done = !undo; } })),
        ...rts.filter((r: any) => p.rdone[r.id] !== "skip").map((r: any): C => ({ label: String(r.title), done: p.rdone[r.id] === true, apply: () => { if (undo) delete p.rdone[r.id]; else p.rdone[r.id] = true; } })),
      ];
      const exact = cands.filter((c) => c.label === q);
      let pick = exact.length ? exact : cands.filter((c) => c.label.includes(q));
      if (pick.length > 1) { const open = pick.filter((c) => c.done === undo); if (open.length) pick = open; }
      if (!pick.length) throw new Error(`${day}에 «${q}»가 들어간 할 일이 없어요`);
      if (pick.length > 1) throw new Error(`«${q}»에 맞는 할 일이 여러 개예요: ${pick.map((c) => "«" + c.label + "»").join(", ")} — 제목을 정확히 알려 주세요`);
      pick[0].apply();
      return `«${pick[0].label}» ${undo ? "완료 취소" : "완료"} (${day})`;
    });
  }
  if (name === "log_study") {
    const what = String(a.what || "").trim().slice(0, 80), mins = Math.min(600, Math.max(5, Math.round(Number(a.minutes) || 0)));
    if (!what) throw new Error("무엇을 했는지 비었어요");
    return await mutate(m.id, day, p => {
      if (p.log.length >= 40) throw new Error("기록은 하루 40개까지예요");
      const now = Object.values(minutesBySub(p)).reduce((x, y) => x + y, 0);
      if (now + mins > 1440) throw new Error(`하루는 24시간이라 더 기록할 수 없어요(지금 ${hm(now)})`);   // 12-12: 합계가 하루를 넘지 않게
      p.log.unshift({ t: what, s: sub(a.subject), m: mins });
      return `${day} «${what}» ${mins}분 기록 (${SUBJECTS[sub(a.subject)]})`;
    });
  }
  if (name === "set_goal") {
    const goal = String(a.goal || "").trim().slice(0, 100);
    return await mutate(m.id, day, p => { p.goal = goal; return `${day} 목표: ${goal}`; });
  }
  if (name === "week_summary") {
    const today = kstToday(), from = addDays(today, -400);   // 12-12: 연속 일수 계산 범위와 맞춤
    const { data } = await sb.from("planner_days").select("day,minutes,by_sub").eq("member_id", m.id).gte("day", from);
    const H: Record<string, any> = {}; (data || []).forEach((d: any) => H[d.day] = d);
    const tot: Record<string, number> = { en: 0, ma: 0, ko: 0, sc: 0, etc: 0 }; const rows: string[] = []; let all = 0;
    for (let i = 6; i >= 0; i--) { const d = addDays(today, -i), x = H[d]; const mm = x?.minutes || 0; all += mm; rows.push(`${d} ${hm(mm)}`); for (const k of Object.keys(tot)) tot[k] += (x?.by_sub?.[k] | 0); }
    let st = 0, d = today; if (!(H[d]?.minutes)) d = addDays(d, -1); while ((H[d]?.minutes || 0) > 0 && st < 400) { st++; d = addDays(d, -1); }
    return [`최근 7일 합계 ${hm(all)} · 연속 ${st}일`, "과목별: " + Object.entries(tot).filter(([, v]) => v).map(([k, v]) => `${SUBJECTS[k]} ${hm(v)}`).join(", "), ...rows].join("\n");
  }
  throw new Error("없는 도구: " + name);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const key = new URL(req.url).searchParams.get("key");
  const m = await memberFromKey(key);
  let msg: any; try { msg = await req.json(); } catch (_) { return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }, 400); }
  const one = async (r: any) => {
    const id = r?.id ?? null;
    if (r?.id === undefined) return null;   // 알림(notifications/*) — 응답 없음
    if (!m) return { jsonrpc: "2.0", id, error: { code: -32001, message: "연결 주소의 키가 맞지 않아요. 플래너 «AI 앱 연결»에서 주소를 다시 받아 주세요." } };
    if (m.inactive) return { jsonrpc: "2.0", id, error: { code: -32002, message: "지금은 반에 소속돼 있지 않아 플래너를 쓸 수 없어요. 선생님께 문의해 주세요." } };
    try {
      if (r.method === "initialize") return { jsonrpc: "2.0", id, result: { protocolVersion: r.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "META 스터디 플래너", version: "0.1.0" }, instructions: `${m.name} 학생의 스터디 플래너. 날짜는 한국 시간 기준. 할 일 추가·완료, 공부 기록, 목표, 숙제, 주간 요약을 다룬다.` } };
      if (r.method === "ping") return { jsonrpc: "2.0", id, result: {} };
      if (r.method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
      if (r.method === "tools/call") {
        try { return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: await callTool(m, r.params?.name, r.params?.arguments || {}) }] } }; }
        catch (e) { return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text: String((e as Error).message || e) }], isError: true } }; }
      }
      return { jsonrpc: "2.0", id, error: { code: -32601, message: "method not found: " + r.method } };
    } catch (e) { return { jsonrpc: "2.0", id, error: { code: -32603, message: String((e as Error).message || e) } }; }
  };
  if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(one))).filter(Boolean); return out.length ? json(out) : new Response(null, { status: 202, headers: CORS }); }
  const out = await one(msg);
  return out ? json(out) : new Response(null, { status: 202, headers: CORS });
});
