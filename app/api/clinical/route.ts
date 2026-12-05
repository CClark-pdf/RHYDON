import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
export const runtime="edge";
const diopter=(value:unknown)=>{if(value===null||value===undefined||value==="")return null;const n=Number(value);return Number.isFinite(n)&&n>=-30&&n<=30&&Math.abs(n*4-Math.round(n*4))<1e-8?Math.round(n*100):null;};
const axis=(value:unknown)=>{if(value===null||value===undefined||value==="")return null;const n=Number(value);return Number.isInteger(n)&&n>=0&&n<=180?n:null;};
export async function GET(request:Request){
  const actor=await actorFor(request);
  if(!permits(actor,"optometrist"))return noStore({error:"Optometrist access required."},403);
  const [appointments,prescriptions]=await env.DB!.batch([
    env.DB!.prepare("SELECT a.id,a.customer_id,a.client_name,a.starts_at,a.purpose,a.status,a.prescription_ref,c.display_name FROM appointments a LEFT JOIN customers c ON c.id=a.customer_id WHERE a.status IN ('confirmed','in_progress','completed') ORDER BY a.starts_at DESC LIMIT 100"),
    env.DB!.prepare("SELECT p.*,c.display_name,a.starts_at FROM prescriptions p JOIN customers c ON c.id=p.customer_id JOIN appointments a ON a.id=p.appointment_id ORDER BY p.updated_at DESC LIMIT 100"),
  ]);
  return noStore({appointments:appointments.results,prescriptions:prescriptions.results});
}
export async function POST(request:Request){
  if(!sameOrigin(request))return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if(!permits(actor,"optometrist")||!actor.userId)return noStore({error:"Optometrist access required."},403);
  const input=await request.json().catch(()=>null) as Record<string,unknown>|null;
  const appointmentId=Number(input?.appointmentId),odSphere=diopter(input?.odSphere),odCylinder=diopter(input?.odCylinder),odAxis=axis(input?.odAxis),osSphere=diopter(input?.osSphere),osCylinder=diopter(input?.osCylinder),osAxis=axis(input?.osAxis),pd=Number(input?.pdMm),add=input?.addPower===""||input?.addPower===null||input?.addPower===undefined?null:diopter(input.addPower);
  if(!Number.isSafeInteger(appointmentId)||appointmentId<=0||[odSphere,odCylinder,odAxis,osSphere,osCylinder,osAxis].some(x=>x===null)||input?.pdMm===""||input?.pdMm===null||input?.pdMm===undefined||!Number.isFinite(pd)||pd<20||pd>90||Math.abs(pd*10-Math.round(pd*10))>1e-8||add===null&&input?.addPower!==""&&input?.addPower!==null&&input?.addPower!==undefined)
    return noStore({error:"Check prescription measurements and appointment."},400);
  const row=await env.DB!.prepare("SELECT customer_id,status FROM appointments WHERE id=?").bind(appointmentId).first<{customer_id:number|null;status:string}>();
  if(!row?.customer_id||!["in_progress","completed"].includes(row.status))return noStore({error:"A linked customer and started visit are required."},409);
  const now=new Date().toISOString();
  await env.DB!.batch([
    env.DB!.prepare("INSERT INTO prescriptions(customer_id,appointment_id,optometrist_user_id,od_sphere,od_cylinder,od_axis,os_sphere,os_cylinder,os_axis,pd_mm,add_power,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(appointment_id) DO UPDATE SET od_sphere=excluded.od_sphere,od_cylinder=excluded.od_cylinder,od_axis=excluded.od_axis,os_sphere=excluded.os_sphere,os_cylinder=excluded.os_cylinder,os_axis=excluded.os_axis,pd_mm=excluded.pd_mm,add_power=excluded.add_power,updated_at=excluded.updated_at,optometrist_user_id=excluded.optometrist_user_id")
      .bind(row.customer_id,appointmentId,actor.userId,odSphere,odCylinder,odAxis,osSphere,osCylinder,osAxis,Math.round(pd*10),add,now,now),
    env.DB!.prepare("UPDATE appointments SET prescription_ref=? WHERE id=?").bind(`RX-${appointmentId}`,appointmentId),
    env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)")
      .bind(actor.userId,"prescription_saved","appointment",String(appointmentId),now),
  ]);
  return noStore({ok:true,reference:`RX-${appointmentId}`});
}
