import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
import { bookingTime,localDate,schedule } from "../../../lib/schedule";
export const runtime="edge";

export async function GET(request:Request) {
  const actor=await actorFor(request);
  const s=await schedule();
  const url=new URL(request.url);
  const rawDate=url.searchParams.get("date");
  const date=rawDate&&/^\d{4}-\d{2}-\d{2}$/.test(rawDate)&&Number.isFinite(new Date(`${rawDate}T00:00:00+08:00`).getTime())?rawDate:localDate(new Date());
  const [catalog,myBookings,events]=await env.DB!.batch([
    env.DB!.prepare("SELECT id,name,category,price,CASE WHEN on_hand>reserved THEN 1 ELSE 0 END AS available FROM products ORDER BY category,name"),
    env.DB!.prepare("SELECT id,starts_at,purpose,status FROM appointments WHERE customer_user_id=? ORDER BY starts_at DESC LIMIT 50")
      .bind(actor.userId||"no-identity"),
    env.DB!.prepare("SELECT appointment_id,type,from_status,to_status,old_starts_at,new_starts_at,created_at FROM appointment_events WHERE appointment_id IN (SELECT id FROM appointments WHERE customer_user_id=? ORDER BY starts_at DESC LIMIT 50) ORDER BY id DESC LIMIT 200")
      .bind(actor.userId||"no-identity"),
  ]);
  // Stored slots are UTC ISO strings; dates must be compared after converting Manila bounds.
  const start=new Date(`${date}T00:00:00+08:00`),end=new Date(start.getTime()+86400000);
  const slots=await env.DB!.prepare("SELECT starts_at,COUNT(*) AS count FROM appointments WHERE status IN ('requested','confirmed','in_progress') AND starts_at>=? AND starts_at<? GROUP BY starts_at")
    .bind(start.toISOString(),end.toISOString()).all();
  return noStore({catalog:catalog.results,settings:s,occupied:slots.results,appointments:permits(actor,"customer")?myBookings.results:[],events:permits(actor,"customer")?events.results:[],signedIn:actor.role!=="guest"});
}
export async function POST(request:Request) {
  if (!sameOrigin(request)) return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if (!permits(actor,"customer")||!actor.userId) return noStore({error:"Sign in as a customer to manage bookings."},403);
  const input=await request.json().catch(()=>null) as {action?:string;date?:string;time?:string;purpose?:string;name?:string;id?:number}|null;
  if (input?.action==="cancel") {
    const id=Number(input.id);
    if (!Number.isSafeInteger(id)) return noStore({error:"Invalid booking."},400);
    const result=await env.DB!.prepare("UPDATE appointments SET status='canceled' WHERE id=? AND customer_user_id=? AND status='requested' AND starts_at>?")
      .bind(id,actor.userId,new Date().toISOString()).run();
    return result.meta.changes?noStore({ok:true}):noStore({error:"Only future pending requests can be canceled here. Contact the clinic for confirmed visits."},409);
  }
  if (input?.action==="reschedule") {
    const id=Number(input.id),startsAt=bookingTime(input.date||"",input.time||"",await schedule());
    if (!Number.isSafeInteger(id)||!startsAt) return noStore({error:"Choose a valid future clinic slot."},400);
    const row=await env.DB!.prepare("SELECT starts_at FROM appointments WHERE id=? AND customer_user_id=? AND status='requested' AND starts_at>?")
      .bind(id,actor.userId,new Date().toISOString()).first<{starts_at:string}>();
    if (!row) return noStore({error:"Only a future pending request can be rescheduled here. Contact the clinic for confirmed visits."},409);
    if (row.starts_at===startsAt) return noStore({error:"Choose a different time."},400);
    try {
      const result=await env.DB!.prepare("UPDATE appointments SET starts_at=? WHERE id=? AND customer_user_id=? AND status='requested' AND starts_at=?")
        .bind(startsAt,id,actor.userId,row.starts_at).run();
      return result.meta.changes?noStore({ok:true}):noStore({error:"Booking changed. Refresh and try again."},409);
    } catch(error) {
      if (error instanceof Error&&/Appointment slot is full/i.test(error.message)) return noStore({error:"This slot has filled. Choose another time."},409);
      console.error("Reschedule failed",error);
      return noStore({error:"Could not change the schedule. Please try again."},500);
    }
  }
  if (input?.action!=="book") return noStore({error:"Invalid action."},400);
  const name=typeof input.name==="string"?input.name.trim():"";
  const purpose=typeof input.purpose==="string"?input.purpose:"";
  const s=await schedule();
  const startsAt=bookingTime(input.date||"",input.time||"",s);
  if (!name||name.length>80||!/^[\p{L}\p{M} .'’-]{2,80}$/u.test(name)||!["Eye examination","Frame consultation","Follow-up"].includes(purpose)||!startsAt)
    return noStore({error:"Enter a valid name, purpose and available future schedule."},400);
  try {
    await env.DB!.prepare("INSERT INTO appointments(client_name,starts_at,purpose,status,customer_user_id,created_at) VALUES(?,?,?,?,?,?)")
      .bind(name,startsAt,purpose,"requested",actor.userId,new Date().toISOString()).run();
    return noStore({ok:true});
  } catch(error) {
    if (error instanceof Error&&/Appointment slot is full/i.test(error.message)) return noStore({error:"This slot has filled. Choose another time."},409);
    console.error("Booking failed",error);
    return noStore({error:"Could not submit booking. Please try again."},500);
  }
}
