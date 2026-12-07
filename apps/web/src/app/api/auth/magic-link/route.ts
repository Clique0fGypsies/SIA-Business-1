import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: string };
  const email = (body.email || "").trim().toLowerCase();

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return NextResponse.json({ error: "Enter a valid work email address." }, { status: 400 });
  }

  const supabaseUrl = process.env.SUPABASE_URL;
  const supabaseAnonKey = process.env.SUPABASE_ANON_KEY;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000";

  if (!supabaseUrl || !supabaseAnonKey) {
    return NextResponse.json(
      {
        configured: false,
        message:
          "Supabase magic-link auth is not configured in this environment yet. Set SUPABASE_URL and SUPABASE_ANON_KEY in .env.local to send live sign-in links.",
      },
      { status: 503 },
    );
  }

  const res = await fetch(`${supabaseUrl.replace(/\/$/, "")}/auth/v1/otp`, {
    method: "POST",
    headers: {
      apikey: supabaseAnonKey,
      Authorization: `Bearer ${supabaseAnonKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      email,
      create_user: true,
      email_redirect_to: `${siteUrl}/signal`,
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "Supabase OTP request failed.");
    return NextResponse.json({ error: errText || "Failed to send magic link." }, { status: 502 });
  }

  return NextResponse.json({
    configured: true,
    message: `Magic sign-in link sent to ${email}. Check your inbox to continue.`,
  });
}
