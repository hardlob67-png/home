// Supabase Edge Function: odabi_reports (2026-11-30)
// 관리자 «성적 현황»(reports-admin.html)이 부른다 — 반 하나의 학생들 오다비 성적표를 서버에서 모아 돌려준다.
// 오다비 외부 API 는 다른 사이트(브라우저 Origin)에서 부르면 403 이라 서버에서 대신 가져온다(Origin 없이 200).
// 관리자만: Authorization 의 우리 JWT(auth_login 발급)를 JWT_SECRET 으로 검증하고 app_role = admin 확인.
// 배포: Dashboard → Edge Functions → Deploy a new function → name=odabi_reports → 이 코드 → Deploy (환경변수 JWT_SECRET 은 auth_login 과 공유)

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { verify } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const JWT_SECRET = Deno.env.get("JWT_SECRET")!;
const ODABI = "https://lms-web-api.odabi.net/external/api/classes";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });
}

async function isAdmin(req: Request): Promise<boolean> {
  const tok = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) return false;
  try {
    const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    const p: any = await verify(tok, key);
    return p && p.app_role === "admin";
  } catch (_) {
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  try {
    if (!(await isAdmin(req))) return json({ error: "admin only" }, 403);
    const { class_id } = await req.json();
    if (!class_id) return json({ error: "class_id required" }, 400);
    const sb = createClient(SUPABASE_URL, SERVICE_KEY);
    const { data: cls, error: ce } = await sb.from("classes").select("id, name, odabi_class_id").eq("id", class_id).single();
    if (ce || !cls) return json({ error: "no class" }, 404);
    if (!cls.odabi_class_id) return json({ error: "no odabi class" }, 400);
    const { data: cms, error: me } = await sb.from("class_members")
      .select("member_id, members(id, name, role, odabi_legacy_id)").eq("class_id", class_id);
    if (me) return json({ error: "db_error" }, 500);
    const students = (cms || []).map((x: any) => x.members).filter((m: any) => m && (m.role || "user") === "user");

    const sessions = new Map<number, string | null>();   // 회차 → 날짜
    const items = new Map<string, string>();             // 항목 이름 → 종류(SCORE/LIST/TEXT)
    const out: any[] = [];
    let i = 0;
    async function worker() {
      while (i < students.length) {
        const m = students[i++];
        if (!m.odabi_legacy_id) { out.push({ member_id: m.id, name: m.name, linked: false }); continue; }
        const url = `https://www.odabi.net/class/${cls.odabi_class_id}/${m.odabi_legacy_id}/report`;
        try {
          const r = await fetch(`${ODABI}/${cls.odabi_class_id}/students/${m.odabi_legacy_id}/report-cards`);
          if (!r.ok) { out.push({ member_id: m.id, name: m.name, linked: true, url, error: r.status }); continue; }
          const d = (await r.json()).data || {};
          const rows: Record<string, Record<string, string>> = {};
          const rids: Record<string, number> = {};   // 회차 → 오다비 성적 입력 화면 번호(분반마다 다름, 11-30)
          for (const a of d.announcements || []) if (!sessions.has(a.seq) || (!sessions.get(a.seq) && a.date)) sessions.set(a.seq, a.date || null);
          for (const x of d.reports || []) {
            if (!sessions.has(x.seq) || (!sessions.get(x.seq) && x.date)) sessions.set(x.seq, x.date || null);
            const t = x.type === "MANUAL_INPUT_SCORE" ? "SCORE" : x.type === "MANUAL_INPUT_TEXT" ? "TEXT" : "LIST";
            if (!items.has(x.curriculumName)) items.set(x.curriculumName, t);
            (rows[x.seq] = rows[x.seq] || {})[x.curriculumName] = x.testResult ?? "";
            if (x.reportId) rids[x.seq] = x.reportId;
          }
          out.push({ member_id: m.id, name: m.name, linked: true, url, group: d.classGroupName || null, rows, rids });
        } catch (_) {
          out.push({ member_id: m.id, name: m.name, linked: true, url, error: "fetch" });
        }
      }
    }
    await Promise.all(Array.from({ length: 16 }, worker));   // 11-30: 8 → 16 (빠르게)
    out.sort((a, b) => String(a.name).localeCompare(String(b.name), "ko"));
    const result = {
      class: { id: cls.id, name: cls.name, odabi_class_id: cls.odabi_class_id },
      sessions: [...sessions.entries()].sort((a, b) => a[0] - b[0]).map(([seq, date]) => ({ seq, date })),
      items: [...items.entries()].map(([name, type]) => ({ name, type })),
      students: out,
      fetched_at: new Date().toISOString(),
    };
    // 저장(11-30): 관리자 화면이 다음에 열 때 바로 보여 주고, 오래되면 뒤에서 새로 부른다 — odabi_report_cache(관리자만)
    await sb.from("odabi_report_cache").upsert({ class_id: cls.id, data: result, fetched_at: result.fetched_at });
    return json(result);
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
});
