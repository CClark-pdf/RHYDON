import { env } from "cloudflare:workers";
import { actorFor, noStore, permits, sameOrigin } from "../../../lib/roles";
export const runtime = "edge";

export async function GET(request: Request) {
  const actor = await actorFor(request);
  if (!permits(actor,"owner")) return noStore({error:"Owner access required."},403);
  const [members,invites]=await env.DB!.batch([
    env.DB!.prepare("SELECT user_id,email,display_name,role,created_at FROM users WHERE role IN ('owner','staff','optometrist') ORDER BY role,email"),
    env.DB!.prepare("SELECT email,role,created_at FROM staff_invites ORDER BY created_at DESC"),
  ]);
  return noStore({members:members.results,invites:invites.results});
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if (!permits(actor,"owner") || !actor.userId) return noStore({error:"Owner access required."},403);
  const input=await request.json().catch(()=>null) as {action?:string;email?:string;role?:string}|null;
  const email=input?.email?.trim().toLowerCase()||"";
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length>254 || email===actor.email) return noStore({error:"Enter a valid staff email."},400);
  if (input?.action==="invite") {
    if (!['staff','optometrist'].includes(input.role||'')) return noStore({error:"Choose staff or optometrist access."},400);
    await env.DB!.prepare("INSERT INTO staff_invites(email,invited_by,created_at,role) VALUES(?,?,?,?) ON CONFLICT(email) DO UPDATE SET role=excluded.role")
      .bind(email,actor.userId,new Date().toISOString(),input.role).run();
    await env.DB!.prepare("UPDATE users SET role=? WHERE email=? AND role IN ('staff','optometrist','customer')").bind(input.role,email).run();
    return noStore({ok:true});
  }
  if (input?.action==="revoke") {
    await env.DB!.batch([
      env.DB!.prepare("DELETE FROM staff_invites WHERE email=?").bind(email),
      env.DB!.prepare("UPDATE users SET role='customer' WHERE email=? AND role IN ('staff','optometrist')").bind(email),
    ]);
    return noStore({ok:true});
  }
  return noStore({error:"Invalid action."},400);
}
