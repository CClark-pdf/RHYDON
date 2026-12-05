import { env } from "cloudflare:workers";

export type Role = "owner" | "staff" | "optometrist" | "customer" | "guest";
export type Actor = { role: Role; userId: string | null; email: string | null; displayName: string };

/** Site dispatch supplies verified identity headers for signed-in visitors. */
export async function actorFor(request: Request): Promise<Actor> {
  if (!env.DB) throw new Error("Database unavailable");
  const userId = request.headers.get("oai-authenticated-user-id");
  const email = request.headers.get("oai-authenticated-user-email")?.trim().toLowerCase();
  if ((!userId || !email) && process.env.NODE_ENV !== "development")
    return { role: "guest", userId: null, email: null, displayName: "Guest" };

  // Local preview has no platform identity. This account exists only in development.
  const id = userId || "local-preview-owner";
  const address = email || "local-preview@rydon.test";
  const rawName = request.headers.get("oai-authenticated-user-full-name");
  let name = address;
  if (rawName) {
    try { name = decodeURIComponent(rawName).slice(0, 100); } catch { /* use verified email */ }
  }
  const ownerEmail = env.RYDON_OWNER_EMAIL?.trim().toLowerCase();
  const invite = await env.DB.prepare("SELECT role FROM staff_invites WHERE email=?").bind(address).first<{role:string}>();
  const role: Role = (ownerEmail && ownerEmail === address) || (process.env.NODE_ENV === "development" && id === "local-preview-owner")
    ? "owner" : invite?.role === "optometrist" ? "optometrist" : invite ? "staff" : "customer";
  await env.DB.prepare("INSERT INTO users(user_id,email,display_name,role,created_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET email=excluded.email,display_name=excluded.display_name,role=excluded.role")
    .bind(id,address,name,role,new Date().toISOString()).run();
  return { role, userId: id, email: address, displayName: name };
}

export function permits(actor: Actor, ...roles: Role[]) { return roles.includes(actor.role); }
export function noStore(body: unknown, status = 200) { return Response.json(body, { status, headers: { "Cache-Control": "no-store" } }); }
export function sameOrigin(request: Request) {
  const origin = request.headers.get("origin");
  return !origin || origin === new URL(request.url).origin;
}
