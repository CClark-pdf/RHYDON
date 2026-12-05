import { env } from "cloudflare:workers";
import { actorFor,noStore,permits,sameOrigin } from "../../../lib/roles";
import { localDate } from "../../../lib/schedule";
import { evaluateRule,type RuleConfig,type RuleProduct } from "../../../lib/inventory-rules";
export const runtime="edge";
const defaults:RuleConfig={version:1,min_history_days:30,fast_velocity:100,slow_velocity:10};
const integer=(v:unknown)=>Number.isSafeInteger(Number(v))?Number(v):NaN;
async function config():Promise<RuleConfig>{return await env.DB!.prepare("SELECT version,min_history_days,fast_velocity,slow_velocity FROM rule_config WHERE id=1").first<RuleConfig>()||defaults;}
export async function GET(request:Request){
  const actor=await actorFor(request);
  if(!permits(actor,"owner"))return noStore({error:"Owner access required."},403);
  const [products,recommendations]=await env.DB!.batch([
    env.DB!.prepare("SELECT id,sku,name,on_hand,reserved,lead_days,safety_stock,target_coverage_days,history_start_date,stockout_days_30 FROM products ORDER BY sku"),
    env.DB!.prepare("SELECT r.id,r.product_id,p.name,p.sku,r.rule_version,r.inputs_json,r.priority,r.movement,r.suggested_quantity,r.reason,r.decision,r.decision_reason,r.created_at FROM recommendations r JOIN products p ON p.id=r.product_id WHERE r.id IN (SELECT MAX(id) FROM recommendations GROUP BY product_id) ORDER BY r.created_at DESC LIMIT 100"),
  ]);
  return noStore({config:await config(),products:products.results,recommendations:recommendations.results});
}
export async function POST(request:Request){
  if(!sameOrigin(request))return noStore({error:"Invalid request origin."},403);
  const actor=await actorFor(request);
  if(!permits(actor,"owner")||!actor.userId)return noStore({error:"Owner access required."},403);
  const input=await request.json().catch(()=>null) as Record<string,unknown>|null;
  const now=new Date().toISOString();
  if(input?.action==="config"){
    const min=integer(input.minHistoryDays),fast=integer(input.fastVelocity),slow=integer(input.slowVelocity);
    if(min<7||min>90||fast<1||fast>1000||slow<0||slow>=fast)return noStore({error:"Check observation days and movement thresholds."},400);
    await env.DB!.batch([
      env.DB!.prepare("INSERT INTO rule_config(id,version,min_history_days,fast_velocity,slow_velocity,updated_at) VALUES(1,1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET version=version+1,min_history_days=excluded.min_history_days,fast_velocity=excluded.fast_velocity,slow_velocity=excluded.slow_velocity,updated_at=excluded.updated_at").bind(min,fast,slow,now),
      env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,"rule_config_updated","rule_config","1",now),
    ]);
    return noStore({ok:true});
  }
  if(input?.action==="product_params"){
    const id=integer(input.id),lead=integer(input.leadDays),safety=integer(input.safetyStock),target=integer(input.targetCoverageDays),stockout=integer(input.stockoutDays30),history=typeof input.historyStartDate==="string"?input.historyStartDate:"";
    if(!Number.isSafeInteger(id)||lead<0||lead>180||safety<0||safety>100000||target<1||target>180||stockout<0||stockout>30||history&&(!/^\d{4}-\d{2}-\d{2}$/.test(history)||history>localDate(new Date())))return noStore({error:"Check product parameters and history coverage date."},400);
    const result=await env.DB!.prepare("UPDATE products SET lead_days=?,safety_stock=?,target_coverage_days=?,stockout_days_30=?,history_start_date=? WHERE id=?").bind(lead,safety,target,stockout,history||null,id).run();
    if(!result.meta.changes)return noStore({error:"Product not found."},404);
    await env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,"product_rule_params_updated","product",String(id),now).run();
    return noStore({ok:true});
  }
  if(input?.action==="evaluate"){
    const c=await config(),today=localDate(new Date()),start=new Date(`${today}T00:00:00+08:00`),since=new Date(start.getTime()-29*86400000).toISOString(),end=new Date(start.getTime()+86400000).toISOString();
    const [products,sales]=await env.DB!.batch([
      env.DB!.prepare("SELECT id,sku,name,on_hand,reserved,lead_days,safety_stock,target_coverage_days,history_start_date,stockout_days_30 FROM products ORDER BY sku"),
      env.DB!.prepare("SELECT i.product_id,SUM(i.quantity) AS units FROM order_items i JOIN sales_orders o ON o.id=i.order_id WHERE o.status='released' AND o.released_at>=? AND o.released_at<? GROUP BY i.product_id").bind(since,end),
    ]);
    const units=new Map((sales.results as {product_id:number;units:number}[]).map(x=>[x.product_id,x.units]));
    const results=(products.results as RuleProduct[]).map(p=>evaluateRule(p,units.get(p.id)||0,c,today));
    if(!results.length)return noStore({error:"Add products before evaluating inventory."},409);
    await env.DB!.batch([...results.map(r=>env.DB!.prepare("INSERT INTO recommendations(product_id,rule_version,inputs_json,priority,movement,suggested_quantity,reason,created_at) VALUES(?,?,?,?,?,?,?,?)")
      .bind(r.productId,c.version,JSON.stringify(r.inputs),r.priority,r.movement,r.suggestedQuantity,r.reason,now)),
      env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,"recommendations_evaluated","rule_config",String(c.version),now)]);
    return noStore({ok:true,count:results.length});
  }
  if(input?.action==="decide"){
    const id=integer(input.id),decision=String(input.decision||""),reason=typeof input.reason==="string"?input.reason.trim().slice(0,240):"";
    if(!Number.isSafeInteger(id)||!["accepted","rejected","overridden"].includes(decision)||decision!=="accepted"&&!reason)return noStore({error:"Choose a decision and give a reason for rejection or override."},400);
    const result=await env.DB!.prepare("UPDATE recommendations SET decision=?,decision_reason=?,decided_by=?,decided_at=? WHERE id=? AND decision='pending'")
      .bind(decision,reason||null,actor.userId,now,id).run();
    if(!result.meta.changes)return noStore({error:"Recommendation was already decided or does not exist."},409);
    await env.DB!.prepare("INSERT INTO audit_log(actor_user_id,action,record_type,record_id,created_at) VALUES(?,?,?,?,?)").bind(actor.userId,`recommendation_${decision}`,"recommendation",String(id),now).run();
    return noStore({ok:true});
  }
  return noStore({error:"Unsupported action."},400);
}
