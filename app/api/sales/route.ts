import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
export const runtime="edge";
type Line={productId?:number;quantity?:number};
type Input={action?:string;customerId?:number;appointmentId?:number|null;prescriptionId?:number|null;items?:Line[];amount?:number;method?:string;id?:string;status?:string};
const whole=(v:unknown)=>Number.isSafeInteger(Number(v))?Number(v):NaN;
export async function GET(request:Request){
  const actor=await actorFor(request);
  if(!permits(actor,"owner","staff"))return noStore({error:"Clinic access required."},403);
  const [orders,items,payments,prescriptions]=await env.DB!.batch([
    env.DB!.prepare("SELECT s.id,s.customer_id,c.display_name AS customer_name,s.appointment_id,s.prescription_id,s.total,s.paid,s.status,s.created_at,s.released_at FROM sales_orders s JOIN customers c ON c.id=s.customer_id ORDER BY s.created_at DESC LIMIT 100"),
    env.DB!.prepare("SELECT i.order_id,i.product_id,p.name,p.sku,i.quantity,i.unit_price FROM order_items i JOIN products p ON p.id=i.product_id WHERE i.order_id IN (SELECT id FROM sales_orders ORDER BY created_at DESC LIMIT 100) ORDER BY i.id"),
    env.DB!.prepare("SELECT order_id,amount,method,created_at FROM payments WHERE order_id IN (SELECT id FROM sales_orders ORDER BY created_at DESC LIMIT 100) ORDER BY id DESC LIMIT 200"),
    env.DB!.prepare("SELECT id,appointment_id,customer_id FROM prescriptions ORDER BY id DESC LIMIT 200"),
  ]);
  return noStore({orders:orders.results,items:items.results,payments:payments.results,prescriptions:prescriptions.results});
}
export async function POST(request:Request){
  if(!sameOrigin(request))return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if(!permits(actor,"owner","staff")||!actor.userId)return noStore({error:"Clinic access required."},403);
  const input=await request.json().catch(()=>null) as Input|null;
  const now=new Date().toISOString();
  try {
    if(input?.action==="create"){
      const customerId=whole(input.customerId),appointmentId=input.appointmentId===null||input.appointmentId===undefined?null:whole(input.appointmentId),prescriptionId=input.prescriptionId===null||input.prescriptionId===undefined?null:whole(input.prescriptionId),amount=whole(input.amount??0),method=input.method||"cash";
      const raw=input.items;
      if(!Number.isSafeInteger(customerId)||customerId<1||!Array.isArray(raw)||raw.length<1||raw.length>10||!Number.isSafeInteger(amount)||amount<0||!["cash","gcash","bank","other"].includes(method))return noStore({error:"Check customer, order items and payment."},400);
      const customer=await env.DB!.prepare("SELECT id FROM customers WHERE id=?").bind(customerId).first();
      if(!customer)return noStore({error:"Customer not found."},404);
      if(appointmentId!==null){
        const visit=await env.DB!.prepare("SELECT id FROM appointments WHERE id=? AND customer_id=? AND status IN ('in_progress','completed')").bind(appointmentId,customerId).first();
        if(!visit)return noStore({error:"Choose a started or completed visit for this customer."},409);
      }
      if(prescriptionId!==null){
        const rx=await env.DB!.prepare("SELECT id,appointment_id FROM prescriptions WHERE id=? AND customer_id=?").bind(prescriptionId,customerId).first<{id:number;appointment_id:number}>();
        if(!rx||appointmentId!==rx.appointment_id)return noStore({error:"Choose the linked prescription and visit."},409);
      }
      const lines:{id:number;quantity:number;price:number;requires:number}[]=[];
      for(const line of raw){
        const id=whole(line.productId),quantity=whole(line.quantity);
        if(!Number.isSafeInteger(id)||!Number.isSafeInteger(quantity)||quantity<1||quantity>50||lines.some(x=>x.id===id))return noStore({error:"Use distinct products with valid quantities."},400);
        const product=await env.DB!.prepare("SELECT id,price,requires_prescription FROM products WHERE id=?").bind(id).first<{id:number;price:number;requires_prescription:number}>();
        if(!product||product.price<0)return noStore({error:"Product not found."},404);
        lines.push({id,quantity,price:product.price,requires:product.requires_prescription});
      }
      if(lines.some(x=>x.requires===1)&&prescriptionId===null)return noStore({error:"Lens items require an optometrist-entered prescription for the linked visit."},409);
      const total=lines.reduce((sum,x)=>sum+x.price*x.quantity,0);
      if(!Number.isSafeInteger(total)||amount>total)return noStore({error:"Payment exceeds order total."},400);
      const id=crypto.randomUUID();
      const statements=[env.DB!.prepare("INSERT INTO sales_orders(id,customer_id,appointment_id,prescription_id,total,paid,status,created_at) VALUES(?,?,?,?,?,0,'pending_release',?)")
        .bind(id,customerId,appointmentId,prescriptionId,total,now),
        ...lines.map(x=>env.DB!.prepare("INSERT INTO order_items(order_id,product_id,quantity,unit_price) VALUES(?,?,?,?)").bind(id,x.id,x.quantity,x.price)),
        ...(amount>0?[env.DB!.prepare("INSERT INTO payments(order_id,amount,method,created_at) VALUES(?,?,?,?)").bind(id,amount,method,now)]:[]),
        env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,"order_created","sales_order",id,now)];
      await env.DB!.batch(statements);
      return noStore({ok:true,id,total});
    }
    if(input?.action==="payment"){
      const id=String(input.id||""),amount=whole(input.amount),method=input.method||"cash";
      if(!id||!Number.isSafeInteger(amount)||amount<=0||!["cash","gcash","bank","other"].includes(method))return noStore({error:"Enter a valid payment."},400);
      await env.DB!.batch([
        env.DB!.prepare("INSERT INTO payments(order_id,amount,method,created_at) VALUES(?,?,?,?)").bind(id,amount,method,now),
        env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,"payment_recorded","sales_order",id,now),
      ]);
      return noStore({ok:true});
    }
    if(input?.action==="status"){
      const id=String(input.id||""),status=String(input.status||"");
      if(!id||!["released","canceled","returned","returned_unstocked"].includes(status))return noStore({error:"Invalid order status."},400);
      const row=await env.DB!.prepare("SELECT status FROM sales_orders WHERE id=?").bind(id).first<{status:string}>();
      if(!row)return noStore({error:"Order not found."},404);
      const allowed=(row.status==="pending_release"&&["released","canceled"].includes(status))||(row.status==="released"&&["returned","returned_unstocked"].includes(status));
      if(!allowed)return noStore({error:"Order was already updated or transition is not allowed."},409);
      const [result]=await env.DB!.batch([
        env.DB!.prepare("UPDATE sales_orders SET status=?,released_at=CASE WHEN ?='released' THEN ? ELSE released_at END WHERE id=? AND status=?")
          .bind(status,status,now,id,row.status),
        env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,`order_${status}`,"sales_order",id,now),
      ]);
      return result.meta.changes?noStore({ok:true}):noStore({error:"Order changed. Refresh and try again."},409);
    }
    return noStore({error:"Unsupported action."},400);
  } catch(error){
    const message=error instanceof Error?error.message:"";
    if(/insufficient stock|invalid order item|payment|order transition|unpaid or empty/i.test(message))return noStore({error:"Order could not be posted: check available stock, payment and current status."},409);
    console.error("Sales action failed",error);
    return noStore({error:"Sales action failed. Please try again."},500);
  }
}
