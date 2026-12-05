import { env } from "cloudflare:workers";
import { actorFor, permits, sameOrigin } from "../../../lib/roles";

export const runtime = "edge";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({error:"Invalid request origin."},{status:403});
  const actor=await actorFor(request);
  if (!permits(actor,"owner")) return Response.json({error:"Owner access required."},{status:403});
  if (!env.DB) return Response.json({error:"Database unavailable."},{status:503});
  const data = await env.DB.prepare("SELECT p.sku,p.name,r.priority,r.movement,r.suggested_quantity,r.reason,r.inputs_json FROM recommendations r JOIN products p ON p.id=r.product_id WHERE r.id IN (SELECT MAX(id) FROM recommendations GROUP BY product_id) ORDER BY p.sku LIMIT 80").all();
  const products=(data.results||[]).map(r=>{const row=r as {sku:string;name:string;priority:string;movement:string;suggested_quantity:number|null;reason:string;inputs_json:string};const x=JSON.parse(row.inputs_json) as {available:number;salesUnits:number;observationDays:number};return {sku:row.sku,product:row.name,priority:row.priority,movement:row.movement,available:x.available,salesUnits:x.salesUnits,observationDays:x.observationDays,suggestedUnits:row.suggested_quantity,reason:row.reason};});
  if(!products.length)return Response.json({status:"unavailable",error:"Run the validated inventory rules first.",products});
  if (!env.GEMINI_API_KEY) return Response.json({status:"unconfigured",error:"Gemini key is not configured yet.",products});
  const prompt = `Explain ONLY these precomputed, owner-reviewed inventory rule outputs in concise Filipino, maximum 160 words. Mention review_required and uncertainty. Never invent products, prices, diagnoses, prescription advice or stock quantities. Do not recalculate suggestedUnits or propose automatic purchases. Data: ${JSON.stringify(products)}`;
  try {
    const res = await fetch("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent", {
      method:"POST", headers:{"Content-Type":"application/json","x-goog-api-key":env.GEMINI_API_KEY},
      body:JSON.stringify({contents:[{role:"user",parts:[{text:prompt}]}],generationConfig:{temperature:0.2,maxOutputTokens:330}}),
    });
    if (!res.ok) return Response.json({status:"unavailable",error:res.status===429?"Naabot ang free Gemini limit; available pa rin ang computed recommendations.":"Pansamantalang unavailable ang Gemini; available pa rin ang computed recommendations.",products});
    const body = await res.json() as {candidates?:{content?:{parts?:{text?:string}[]}}[]};
    const answer = body.candidates?.[0]?.content?.parts?.map(p=>p.text||"").join("\n").trim();
    if (!answer) throw new Error("Empty Gemini response");
    return Response.json({status:"ready",answer,products});
  } catch {
    return Response.json({status:"unavailable",error:"Pansamantalang unavailable ang Gemini; available pa rin ang computed recommendations.",products});
  }
}
