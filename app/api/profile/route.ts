import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
export const runtime="edge";
const nameOf=(v:unknown)=>typeof v==="string"?v.trim().slice(0,80):"";
const phoneOf=(v:unknown)=>typeof v==="string"?v.trim():"";
export async function GET(request:Request){
  const actor=await actorFor(request);
  if(!permits(actor,"customer")||!actor.userId)return noStore({error:"Customer sign-in required."},403);
  const now=new Date().toISOString();
  await env.DB!.prepare("INSERT INTO customers(user_id,display_name,email,created_at,updated_at) VALUES(?,?,?,?,?) ON CONFLICT(user_id) DO NOTHING")
    .bind(actor.userId,actor.displayName,actor.email,now,now).run();
  const profile=await env.DB!.prepare("SELECT id,display_name,email,phone FROM customers WHERE user_id=?").bind(actor.userId).first();
  return noStore({profile});
}
export async function POST(request:Request){
  if(!sameOrigin(request))return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if(!permits(actor,"customer")||!actor.userId)return noStore({error:"Customer sign-in required."},403);
  const input=await request.json().catch(()=>null) as {name?:string;phone?:string}|null;
  const name=nameOf(input?.name),phone=phoneOf(input?.phone);
  if(name.length<2||name.length>80||!/^[\p{L}\p{M} .'’-]+$/u.test(name)||phone.length>20||phone&&!/^\+?[0-9 ()-]{7,20}$/.test(phone))return noStore({error:"Enter a valid name and optional contact number."},400);
  const now=new Date().toISOString();
  await env.DB!.batch([
    env.DB!.prepare("INSERT INTO customers(user_id,display_name,email,phone,created_at,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id) DO UPDATE SET display_name=excluded.display_name,phone=excluded.phone,updated_at=excluded.updated_at")
      .bind(actor.userId,name,actor.email,phone||null,now,now),
    env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)")
      .bind(actor.userId,"profile_updated","customer",actor.userId,now),
  ]);
  return noStore({ok:true});
}
