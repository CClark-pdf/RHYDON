import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
import { schedule,validSchedule,type Schedule } from "../../../lib/schedule";
export const runtime="edge";
export async function GET(request:Request) {
  const actor=await actorFor(request);
  if (!permits(actor,"owner")) return noStore({error:"Owner access required."},403);
  return noStore(await schedule());
}
export async function POST(request:Request) {
  if (!sameOrigin(request)) return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if (!permits(actor,"owner")) return noStore({error:"Owner access required."},403);
  const input=await request.json().catch(()=>null) as Schedule|null;
  const value:Schedule={open_hour:Number(input?.open_hour),close_hour:Number(input?.close_hour),slot_minutes:Number(input?.slot_minutes),slot_capacity:Number(input?.slot_capacity),weekdays:String(input?.weekdays||"")};
  if (!validSchedule(value)) return noStore({error:"Check clinic hours, operating days and slot capacity."},400);
  // Existing bookings remain valid; a lower capacity applies to future requests.
  await env.DB!.prepare("INSERT INTO clinic_settings(id,open_hour,close_hour,slot_minutes,slot_capacity,weekdays) VALUES(1,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET open_hour=excluded.open_hour,close_hour=excluded.close_hour,slot_minutes=excluded.slot_minutes,slot_capacity=excluded.slot_capacity,weekdays=excluded.weekdays")
    .bind(value.open_hour,value.close_hour,value.slot_minutes,value.slot_capacity,value.weekdays).run();
  return noStore({ok:true});
}
