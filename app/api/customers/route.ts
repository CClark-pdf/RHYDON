import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
export const runtime="edge";
const valid=(name:string,phone:string)=>name.length>=2&&name.length<=80&&/^[\p{L}\p{M} .'’-]+$/u.test(name)&&phone.length<=20&&(!phone||/^\+?[0-9 ()-]{7,20}$/.test(phone));
export async function GET(request:Request){
  const actor=await actorFor(request);
  if(!permits(actor,"owner","staff","optometrist"))return noStore({error:"Clinic access required."},403);
  const profileId=Number(new URL(request.url).searchParams.get("profileId"));
  if(Number.isSafeInteger(profileId)&&profileId>0){
    const customer=await env.DB!.prepare("SELECT id,display_name,email,phone,created_at FROM customers WHERE id=?").bind(profileId).first();
    if(!customer)return noStore({error:"Customer not found."},404);
    const [appointments,orders]=await env.DB!.batch([
      env.DB!.prepare("SELECT id,starts_at,purpose,status,prescription_ref FROM appointments WHERE customer_id=? ORDER BY starts_at DESC LIMIT 50").bind(profileId),
      env.DB!.prepare("SELECT id,total,paid,status,created_at FROM sales_orders WHERE customer_id=? ORDER BY created_at DESC LIMIT 50").bind(profileId),
    ]);
    return noStore({customer,appointments:appointments.results,orders:orders.results});
  }
  const q=new URL(request.url).searchParams.get("q")?.trim().slice(0,80)||"";
  const rows=await env.DB!.prepare("SELECT id,display_name,email,phone,created_at,updated_at FROM customers WHERE display_name LIKE ? OR email LIKE ? OR phone LIKE ? ORDER BY updated_at DESC LIMIT 100")
    .bind(`%${q}%`,`%${q}%`,`%${q}%`).all();
  return noStore({customers:rows.results});
}
export async function POST(request:Request){
  if(!sameOrigin(request))return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if(!permits(actor,"owner","staff")||!actor.userId)return noStore({error:"Staff access required."},403);
  const input=await request.json().catch(()=>null) as {id?:number;name?:string;phone?:string;email?:string}|null;
  const id=Number(input?.id),name=typeof input?.name==="string"?input.name.trim():"",phone=typeof input?.phone==="string"?input.phone.trim():"",email=typeof input?.email==="string"?input.email.trim().toLowerCase():"";
  if(!valid(name,phone)||email.length>254||email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return noStore({error:"Enter valid customer details."},400);
  const now=new Date().toISOString();
  if(input?.id!==undefined){
    if(!Number.isSafeInteger(id)||id<=0)return noStore({error:"Invalid customer."},400);
    const result=await env.DB!.prepare("UPDATE customers SET display_name=?,phone=?,email=CASE WHEN user_id IS NULL THEN ? ELSE email END,updated_at=? WHERE id=?")
      .bind(name,phone||null,email||null,now,id).run();
    if(!result.meta.changes)return noStore({error:"Customer not found."},404);
    await env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,"customer_updated","customer",String(id),now).run();
    return noStore({ok:true,id});
  }
  const result=await env.DB!.prepare("INSERT INTO customers(display_name,email,phone,created_at,updated_at) VALUES(?,?,?,?,?)")
    .bind(name,email||null,phone||null,now,now).run();
  await env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)")
    .bind(actor.userId,"customer_created","customer",String(result.meta.last_row_id),now).run();
  return noStore({ok:true,id:result.meta.last_row_id});
}
