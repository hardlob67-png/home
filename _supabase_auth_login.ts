// Supabase Edge Function: auth_login
//
// 배포 방법 (둘 중 하나):
//   A) Dashboard UI: Edge Functions → New Function → name=auth_login → 이 코드 붙여넣기 → Deploy
//   B) CLI: supabase functions deploy auth_login
//
// 배포 후 환경변수 확인:
//   - SUPABASE_URL (자동 주입)
//   - SUPABASE_SERVICE_ROLE_KEY (자동 주입)
//   - JWT_SECRET (Project Settings → API → JWT Secret 값을 복사해서 추가)
//     ※ SUPABASE_ 접두사는 예약어라 사용 불가 → 'JWT_SECRET' 으로

import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { create as signJWT, getNumericDate } from "https://deno.land/x/djwt@v3.0.2/mod.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const JWT_SECRET = Deno.env.get("JWT_SECRET")!;

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const { name, phone, password, mode } = await req.json();
    if (!phone) return json({ error: "phone required" }, 400);

    const sb = createClient(SUPABASE_URL, SERVICE_KEY);

    let user: any = null;

    if (mode === "clinic_admin") {
      // 클리닉 어드민: 전화번호 + 비밀번호(bcrypt, 관리자가 회원 수정 창에서 지정) — DB 함수 clinic_admin_login(12-12)
      if (!password) return json({ error: "password required" }, 400);
      const { data, error } = await sb.rpc("clinic_admin_login", { p_phone: String(phone), p_raw: String(password) });
      if (error) return locked(error) ? json({ error: "locked" }, 429) : json({ error: "db_error" }, 500);
      user = data?.[0] || null;
    } else {
      // 일반 로그인 — 2026-11-30 학생 본인 비밀번호: DB 함수 member_login(pw_setup.sql)이 판정.
      // 본인 비밀번호(pw_hash)를 정한 학생은 그 비밀번호로만, 안 정한 학생은 보호자번호·수험번호(2026-08-26 판과 같음).
      // 클라이언트는 입력값을 phone 필드로 보냄(하이픈 제거).
      if (!name) return json({ error: "name required" }, 400);
      const { data, error } = await sb.rpc("member_login", { p_name: name, p_raw: String(phone) });
      if (error) return locked(error) ? json({ error: "locked" }, 429) : json({ error: "db_error" }, 500);
      user = data?.[0] || null;
    }

    if (!user) return json({ error: "invalid_credentials" }, 401);

    // 세션 번호(12-12): 비밀번호를 바꾸면 DB 의 token_ver 가 올라가 그 전 토큰은 바로 무효.
    // 12-13: 로그인 함수가 비밀번호를 확인한 바로 그 행의 token_ver 를 함께 돌려준다(따로 읽으면 그 사이 바뀐 번호를 받을 수 있음).
    //        1212j 적용 전 DB(돌려주지 않음)에서만 따로 읽고, 읽기에 실패하면 토큰을 만들지 않는다.
    let tv: number;
    if (user.token_ver !== undefined && user.token_ver !== null) {
      tv = Number(user.token_ver);
    } else {
      const { data: tvRow, error: tvErr } = await sb.from("members").select("token_ver").eq("id", user.id).maybeSingle();
      if (tvErr || !tvRow) return json({ error: "db_error" }, 500);
      tv = Number(tvRow.token_ver ?? 0);
    }
    if (!Number.isFinite(tv)) return json({ error: "db_error" }, 500);
    delete user.token_ver;

    // Supabase JWT secret으로 sign — auth.jwt()가 자동으로 인식
    const key = await crypto.subtle.importKey(
      "raw", new TextEncoder().encode(JWT_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false, ["sign"]
    );

    const now = getNumericDate(0);
    const token = await signJWT(
      { alg: "HS256", typ: "JWT" },
      {
        iss: "supabase",                          // Supabase 표준
        aud: "authenticated",                     // Supabase 표준 audience
        sub: user.id,
        role: "authenticated",                    // Supabase 표준 role
        app_role: user.role || "user",            // 'admin', 'user', 'clinic_admin'
        tv,                                       // 세션 번호(is_admin·app_role 가 회원 표와 대조)
        name: user.name,
        email: `${user.id}@meta-english.local`,   // Supabase가 종종 요구
        iat: now,
        exp: getNumericDate(60 * 60 * 8),         // 8시간
      },
      key
    );

    return json({ token, user });
  } catch (e) {
    console.error(e);
    return json({ error: "server_error" }, 500);
  }
});

// 같은 이름(클리닉은 같은 전화번호)으로 15분 안에 5번 틀리면 DB 함수가 'login_locked' 를 던진다(12-12)
function locked(error: { message?: string } | null) {
  return String(error?.message || "").includes("login_locked");
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}
