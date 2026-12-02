import { env } from "cloudflare:workers";
import { actorFor, permits, sameOrigin } from "../../../lib/roles";

export const runtime = "edge";

export async function POST(request: Request) {
  if (!sameOrigin(request)) return Response.json({error:"Invalid request origin."},{status:403});
  const actor=await actorFor(request);
  if (!permits(actor,"owner")) return Response.json({error:"Owner access required."},{status:403});
  if (!env.DB) return Response.json({error:"Database unavailable."},{status:503});
  const data = await env.DB.prepare("SELECT sku,name,category,on_hand,reserved,weekly_demand,lead_days,safety_stock FROM products ORDER BY sku LIMIT 80").all();
  const products = (data.results || []).map(p => {
    const row = p as Record<string,number|string>;
    const available = Number(row.on_hand)-Number(row.reserved);
    const daily = Number(row.weekly_demand)/7;
    const suggested = Math.max(0,Math.ceil(daily*(Number(row.lead_days)+7)+Number(row.safety_stock)-available));
    return {sku:row.sku,product:row.name,category:row.category,available,sevenDayDemand:row.weekly_demand,leadDays:row.lead_days,safetyStock:row.safety_stock,suggestedUnits:suggested};
  });
  if (!env.GEMINI_API_KEY) return Response.json({status:"unconfigured",error:"Gemini key is not configured yet.",products});
  const prompt = `You are an optical retail inventory analyst. Use ONLY the aggregate product information below. Reply in concise Filipino, maximum 160 words, with three prioritized insights. Explain stock coverage and stock reservations. Mention uncertainty when weekly demand is zero or sparse. Never invent prices, diagnoses, prescription advice, or additional stock quantities. Do not recalculate suggestedUnits. Never propose automatic purchases. Data: ${JSON.stringify(products)}`;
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
