import { env } from "cloudflare:workers";
import { actorFor, permits, sameOrigin } from "../../../lib/roles";
import { bookingTime, localDate, schedule } from "../../../lib/schedule";

export const runtime = "edge";

type Product = { id: number; sku: string; name: string; category: string; price: number; on_hand: number; reserved: number; weekly_demand: number; lead_days: number; safety_stock: number };
type Action = Record<string, unknown> & { action?: string };
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const integer = (value: unknown) => Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
const text = (value: unknown, max = 120) => typeof value === "string" ? value.trim().slice(0, max) : "";
const db = () => {
  if (!env.DB) throw new Error("Database is unavailable");
  return env.DB;
};
async function product(id: number) {
  return await db().prepare("SELECT * FROM products WHERE id = ?").bind(id).first<Product>();
}

export async function GET(request: Request) {
  const actor = await actorFor(request);
  if (!permits(actor,"owner","staff")) return json({ error: "Clinic staff access required." }, 403);
  try {
    const [products, appointments, orders, stockEvents, appointmentEvents] = await db().batch([
      db().prepare("SELECT * FROM products ORDER BY category, name"),
      db().prepare("SELECT * FROM appointments ORDER BY starts_at DESC LIMIT 100"),
      db().prepare("SELECT o.*, p.name AS product_name, p.sku, a.client_name FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN appointments a ON a.id=o.appointment_id ORDER BY o.id DESC LIMIT 100"),
      db().prepare("SELECT e.*, p.name AS product_name FROM stock_events e JOIN products p ON p.id=e.product_id ORDER BY e.id DESC LIMIT 40"),
      db().prepare("SELECT appointment_id,type,from_status,to_status,old_starts_at,new_starts_at,created_at FROM appointment_events WHERE appointment_id IN (SELECT id FROM appointments ORDER BY starts_at DESC LIMIT 100) ORDER BY id DESC LIMIT 300"),
    ]);
    return json({ products: products.results, appointments: appointments.results, orders: orders.results, stockEvents: stockEvents.results, appointmentEvents: appointmentEvents.results, geminiConfigured: Boolean(env.GEMINI_API_KEY) });
  } catch (error) { return failure(error); }
}

export async function POST(request: Request) {
  if (!sameOrigin(request)) return json({error:"Invalid request origin."},403);
  const actor = await actorFor(request);
  if (!permits(actor,"owner","staff")) return json({ error: "Clinic staff access required." }, 403);
  let input: Action;
  try { input = await request.json() as Action; } catch { return json({ error: "Invalid request" }, 400); }
  try {
    const now = new Date().toISOString();
    switch (input.action) {
      case "seed": {
        if (!permits(actor,"owner")) return json({error:"Owner access required."},403);
        const existing = await db().prepare("SELECT count(*) AS count FROM products").first<{count:number}>();
        if (existing?.count) return json({ error: "Sample records can only be loaded into an empty clinic." }, 409);
        const sample = [
          ["FR-101", "Aster Round", "Frames", 2490, 14, 0, 12, 5, 3],
          ["FR-102", "Luna Square", "Frames", 3190, 18, 0, 3, 7, 3],
          ["FR-103", "Cedar Classic", "Frames", 2890, 10, 0, 8, 6, 2],
          ["FR-104", "Solace Rimless", "Frames", 3690, 8, 0, 1, 7, 2],
          ["LN-201", "Single Vision Lens", "Lenses", 1890, 11, 0, 14, 5, 4],
          ["LN-202", "Blue Light Lens", "Lenses", 2290, 16, 0, 6, 7, 3],
        ];
        await db().batch(sample.map(row => db().prepare("INSERT INTO products (sku,name,category,price,on_hand,reserved,weekly_demand,lead_days,safety_stock) VALUES (?,?,?,?,?,?,?,?,?)").bind(...row)));
        const slot = (add: number, hour: number) => { const d = new Date(Date.now()+add*86400000).toLocaleDateString("en-CA",{timeZone:"Asia/Manila"}); return new Date(`${d}T${String(hour).padStart(2,"0")}:00:00+08:00`).toISOString(); };
        await db().batch([
          db().prepare("INSERT INTO appointments (client_name,starts_at,purpose,status,prescription_ref,created_at) VALUES (?,?,?,?,?,?)").bind("Demo Patient A",slot(0,10),"Eye examination","confirmed","RX-DEMO-001",now),
          db().prepare("INSERT INTO appointments (client_name,starts_at,purpose,status,created_at) VALUES (?,?,?,?,?)").bind("Demo Patient B",slot(0,14),"Frame consultation","requested",now),
          db().prepare("INSERT INTO appointments (client_name,starts_at,purpose,status,created_at) VALUES (?,?,?,?,?)").bind("Demo Patient C",slot(1,11),"Eye examination","confirmed",now),
        ]);
        const demoVisit=await db().prepare("SELECT id FROM appointments WHERE client_name='Demo Patient A' ORDER BY id DESC LIMIT 1").first<{id:number}>();
        const frame=await db().prepare("SELECT id FROM products WHERE sku='FR-101'").first<{id:number}>();
        const lens=await db().prepare("SELECT id FROM products WHERE sku='LN-201'").first<{id:number}>();
        if (demoVisit && frame && lens) await db().batch([
          db().prepare("INSERT INTO orders(appointment_id,product_id,quantity,total,paid,status,created_at) VALUES (?,?,?,?,?,?,?)").bind(demoVisit.id,frame.id,1,2490,2490,"pending_release",now),
          db().prepare("INSERT INTO orders(appointment_id,product_id,quantity,total,paid,status,created_at) VALUES (?,?,?,?,?,?,?)").bind(demoVisit.id,lens.id,2,3780,1000,"pending_release",now),
        ]);
        return json({ ok: true });
      }
      case "appointment": {
        const name = text(input.name, 80), purpose = text(input.purpose, 80) || "Eye examination";
        const date = new Date(String(input.startsAt));
        if (!name || !Number.isFinite(date.getTime())) return json({ error: "Enter a name and a future schedule." }, 400);
        const localTime=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Manila",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
        const startsAt=bookingTime(localDate(date),localTime,await schedule());
        if (!startsAt || !["Eye examination","Frame consultation","Follow-up"].includes(purpose)) return json({error:"Choose an available clinic date, time and purpose."},400);
        await db().prepare("INSERT INTO appointments (client_name,starts_at,purpose,created_at) VALUES (?,?,?,?)").bind(name,startsAt,purpose,now).run();
        return json({ ok: true });
      }
      case "appointment_status": {
        const id = integer(input.id), status = text(input.status);
        const row=await db().prepare("SELECT status,starts_at FROM appointments WHERE id=?").bind(id).first<{status:string;starts_at:string}>();
        if (!row) return json({error:"Appointment not found."},404);
        const transitions:Record<string,string[]>={requested:["confirmed","canceled"],confirmed:["in_progress","canceled","no_show"],in_progress:["completed"]};
        if (!transitions[row.status]?.includes(status)) return json({error:"This appointment step is not available."},409);
        const start=new Date(row.starts_at).getTime(),current=Date.now();
        if (status==="confirmed"&&start<=current) return json({error:"This request is already past its scheduled time."},409);
        if (status==="in_progress"&&current<start-30*60_000) return json({error:"Start the visit within 30 minutes of its schedule."},409);
        if (status==="completed"&&current<start) return json({error:"The scheduled visit has not started yet."},409);
        if (status==="no_show"&&current<start+15*60_000) return json({error:"Wait 15 minutes after the scheduled time before marking no-show."},409);
        if (["canceled","no_show"].includes(status)) {
          const active=await db().prepare("SELECT id FROM orders WHERE appointment_id=? AND status IN ('pending_release','released') LIMIT 1").bind(id).first();
          if (active) return json({error:"Resolve the linked optical order before canceling this appointment."},409);
        }
        const result=await db().prepare("UPDATE appointments SET status=? WHERE id=? AND status=? AND starts_at=?")
          .bind(status,id,row.status,row.starts_at).run();
        return result.meta.changes ? json({ ok: true }) : json({ error: "Appointment changed. Refresh and try again." }, 409);
      }
      case "appointment_reschedule": {
        const id=integer(input.id),date=new Date(String(input.startsAt));
        if (!Number.isSafeInteger(id)||!Number.isFinite(date.getTime())) return json({error:"Choose a valid new schedule."},400);
        const row=await db().prepare("SELECT status,starts_at FROM appointments WHERE id=?").bind(id).first<{status:string;starts_at:string}>();
        if (!row||!["requested","confirmed"].includes(row.status)||new Date(row.starts_at).getTime()<=Date.now()) return json({error:"Only future pending or confirmed visits can be rescheduled."},409);
        const linkedOrder=await db().prepare("SELECT id FROM orders WHERE appointment_id=? AND status IN ('pending_release','released') LIMIT 1").bind(id).first();
        if (linkedOrder) return json({error:"Resolve the linked optical order before rescheduling this visit."},409);
        const localTime=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Manila",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(date);
        const startsAt=bookingTime(localDate(date),localTime,await schedule());
        if (!startsAt||startsAt===row.starts_at) return json({error:"Choose a different available clinic slot."},400);
        const result=await db().prepare("UPDATE appointments SET starts_at=? WHERE id=? AND status=? AND starts_at=?")
          .bind(startsAt,id,row.status,row.starts_at).run();
        return result.meta.changes?json({ok:true}):json({error:"Appointment changed. Refresh and try again."},409);
      }
      case "prescription_ref": {
        const id = integer(input.id), ref = text(input.reference, 48);
        if (!ref) return json({ error: "Enter an internal prescription reference." }, 400);
        const result = await db().prepare("UPDATE appointments SET prescription_ref=? WHERE id=? AND status IN ('in_progress','completed')").bind(ref,id).run();
        return result.meta.changes ? json({ ok: true }) : json({ error: "Start the visit before adding an RX reference." }, 409);
      }
      case "product": {
        const sku = text(input.sku, 24).toUpperCase(), name = text(input.name, 90), category = text(input.category, 20);
        const price = integer(input.price), onHand = integer(input.onHand), weeklyDemand=integer(input.weeklyDemand);
        if (!sku || !name || !["Frames","Lenses"].includes(category) || price<0 || onHand<0 || weeklyDemand<0) return json({ error: "Complete the valid product fields." }, 400);
        await db().prepare("INSERT INTO products (sku,name,category,price,on_hand,weekly_demand) VALUES (?,?,?,?,?,?)").bind(sku,name,category,price,onHand,weeklyDemand).run();
        return json({ok:true});
      }
      case "adjust_stock": {
        const id = integer(input.id), change = integer(input.change), detail = text(input.detail, 160);
        if (!change || !Number.isFinite(change) || !detail) return json({ error: "Enter a nonzero quantity and reason." }, 400);
        const result = await db().prepare("UPDATE products SET on_hand=on_hand+? WHERE id=? AND on_hand+? >= reserved AND on_hand+? >= 0").bind(change,id,change,change).run();
        if (!result.meta.changes) return json({ error: "Adjustment would exceed available stock." }, 409);
        await db().prepare("INSERT INTO stock_events (product_id,type,quantity,detail,created_at) VALUES (?,?,?,?,?)").bind(id,"adjustment",change,detail,now).run();
        return json({ ok: true });
      }
      case "order": {
        const appointmentId = integer(input.appointmentId), productId=integer(input.productId), quantity=integer(input.quantity), paid=integer(input.paid);
        if (quantity<1 || quantity>50 || paid<0 || !Number.isFinite(appointmentId)) return json({ error: "Invalid order values." }, 400);
        const appt = await db().prepare("SELECT id,prescription_ref,status FROM appointments WHERE id=?").bind(appointmentId).first<{id:number;prescription_ref:string|null;status:string}>();
        const item = await product(productId);
        if (!appt || !["in_progress","completed"].includes(appt.status) || !appt.prescription_ref) return json({ error: "Start the visit and record its prescription reference first." }, 409);
        if (!item || paid>item.price*quantity) return json({ error: "Invalid product or payment." }, 400);
        await db().prepare("INSERT INTO orders (appointment_id,product_id,quantity,total,paid,status,created_at) VALUES (?,?,?,?,?,?,?)").bind(appointmentId,productId,quantity,item.price*quantity,paid,"pending_release",now).run();
        return json({ok:true});
      }
      case "payment": {
        const id=integer(input.id), amount=integer(input.amount);
        if (amount<=0) return json({ error: "Enter a positive payment." }, 400);
        const result=await db().prepare("UPDATE orders SET paid=paid+? WHERE id=? AND paid+?<=total AND status IN ('pending_release','released')").bind(amount,id,amount).run();
        return result.meta.changes ? json({ok:true}) : json({ error: "Payment exceeds balance or order is closed." }, 409);
      }
      case "order_status": {
        const id=integer(input.id), status=text(input.status);
        const row=await db().prepare("SELECT status,paid,total FROM orders WHERE id=?").bind(id).first<{status:string;paid:number;total:number}>();
        if (!row) return json({ error: "Order not found." }, 404);
        const allowed=(row.status==="pending_release" && (status==="released" || status==="canceled")) || (row.status==="released" && (status==="returned" || status==="returned_unstocked"));
        if (!allowed) return json({ error: "This order transition is not allowed." }, 409);
        if (status==="released" && row.paid<row.total) return json({ error: "Settle the remaining balance before release." }, 409);
        const result=await db().prepare("UPDATE orders SET status=? WHERE id=? AND status=?").bind(status,id,row.status).run();
        return result.meta.changes ? json({ok:true}) : json({ error: "Order was updated elsewhere; refresh and try again." }, 409);
      }
      default: return json({ error: "Unsupported action." }, 400);
    }
  } catch (error) { return failure(error); }
}

function failure(error: unknown) {
  const message = error instanceof Error ? error.message : "Unexpected error";
  if (/UNIQUE constraint|unique constraint/i.test(message)) return json({ error: "This schedule or SKU is already taken." }, 409);
  if (/Appointment slot is full/i.test(message)) return json({ error: "This appointment slot has filled. Choose another time." }, 409);
  if (/Invalid appointment transition/i.test(message)) return json({ error: "This appointment step is no longer available. Refresh and try again." }, 409);
  if (/Insufficient stock/i.test(message)) return json({ error: "Insufficient available stock; refresh and try again." }, 409);
  console.error("Clinic action failed", error);
  return json({ error: "The action could not be completed. Please try again." }, 500);
}
