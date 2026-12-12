// Supabase Edge Function: auth_oauth — 외부 수강생 구글(카카오) 로그인 → 우리 토큰(2026-11-30)
// 흐름: oauth.html 이 Supabase Auth 로 구글 로그인 → 받은 access_token 을 여기로 보냄
//   → Supabase Auth 에 그 토큰이 진짜인지 물어봄(/auth/v1/user) → members.auth_uid 로 회원 찾기
//   → 없으면 이름·휴대폰·동의를 받아 learner 로 새로 만듦(기존 학원생과 이름·번호가 같으면 자동 연결하지 않고 거절)
//   → auth_login 과 같은 방식으로 우리 JWT(app_role = 회원 역할) 발급
// 배포: Dashboard → Edge Functions → Deploy a new function → name = auth_oauth → 이 코드 → Deploy (JWT_SECRET 은 auth_login 과 공유)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { create as signJWT, getNumericDate } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const JWT_SECRET = Deno.env.get("JWT_SECRET")!;
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
function json(body: unknown, status = 200) { return new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } }); }

async function issue(user: any) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(JWT_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const token = await signJWT({ alg: "HS256", typ: "JWT" }, {
    iss: "supabase", aud: "authenticated", sub: user.id, role: "authenticated",
    app_role: user.role || "learner", tv: Number(user.token_ver ?? 0), name: user.name, email: `${user.id}@meta-english.local`,   // 12-13: tv = 세션 번호(user_id() 가 대조)
    iat: getNumericDate(0), exp: getNumericDate(60 * 60 * 8),
  }, key);
  return { token, user: { id: user.id, name: user.name, phone: user.contact_phone || user.phone, student_phone: null, role: user.role || "learner" } };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
    const { access_token, name, phone, agree } = await req.json();
    if (!access_token || typeof access_token !== "string") return json({ error: "token required" }, 400);
    // 1) 구글 로그인 토큰이 진짜인지 Supabase Auth 에 확인
    const ur = await fetch(`${SUPABASE_URL}/auth/v1/user`, { headers: { apikey: SERVICE_KEY, Authorization: `Bearer ${access_token}` } });
    if (!ur.ok) return json({ error: "invalid_token" }, 401);
    const au = await ur.json();
    if (!au?.id) return json({ error: "invalid_token" }, 401);
    const provider = au.app_metadata?.provider || "oauth";
    const email = au.email || null;
    const hint = au.user_metadata?.full_name || au.user_metadata?.name || "";
    const sb = createClient(SUPABASE_URL, SERVICE_KEY);
    // 2) 이미 이어진 회원이면 바로 로그인
    const { data: found, error: fe } = await sb.from("members").select("id, name, phone, contact_phone, role, token_ver").eq("auth_uid", au.id).maybeSingle();
    if (fe) return json({ error: "db_error" }, 500);
    if (found) return json(await issue(found));
    // 3) 처음: 이름·휴대폰·동의가 없으면 받아 오라고 알림
    const nm = String(name || "").trim(), ph = String(phone || "").replace(/\D/g, "");
    if (!nm || !ph || !agree) return json({ need_profile: true, name_hint: hint, email });
    if (nm.length > 30 || !/^01\d{8,9}$/.test(ph)) return json({ error: "bad_profile" }, 400);
    // 인강 계정은 학원 계정과 별개(11-30 사용자 «학원생도 인강은 구글 로그인으로 신청») — 기존 학원 계정과 자동 연결하지 않음.
    // members.phone 은 (이름, 번호) 고유 제약이 있어 학원생과 겹치지 않게 «g_구글id» 로 두고, 실제 연락처는 contact_phone 에.
    const { data: created, error: ce } = await sb.from("members")
      .insert({ name: nm, phone: "g_" + au.id, contact_phone: ph, role: "learner", auth_uid: au.id, email, provider, agreed_at: new Date().toISOString() })
      .select("id, name, phone, contact_phone, role, token_ver").single();
    if (ce) return json({ error: "db_error", detail: ce.message }, 500);
    return json(await issue(created));
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
});
