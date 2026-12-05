import { env } from "cloudflare:workers";
import { actorFor,noStore,permits } from "../../../lib/roles";
import { localDate } from "../../../lib/schedule";
export const runtime="edge";
const dateOk=(s:string)=>/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(new Date(`${s}T00:00:00+08:00`).getTime())&&localDate(new Date(`${s}T00:00:00+08:00`))===s;
export async function GET(request:Request){
  const actor=await actorFor(request);
  if(!permits(actor,"owner","staff"))return noStore({error:"Clinic reports access required."},403);
  const url=new URL(request.url),today=localDate(new Date()),from=url.searchParams.get("from")||today,to=url.searchParams.get("to")||today;
  if(!dateOk(from)||!dateOk(to)||from>to)return noStore({error:"Choose a valid date range."},400);
  const start=new Date(`${from}T00:00:00+08:00`).toISOString(),end=new Date(new Date(`${to}T00:00:00+08:00`).getTime()+86400000).toISOString();
  const [sales,movements,payments,stock]=await env.DB!.batch([
    env.DB!.prepare("SELECT s.order_id,s.total,s.released_at,o.status FROM sales s JOIN sales_orders o ON o.id=s.order_id WHERE s.released_at>=? AND s.released_at<? ORDER BY s.released_at DESC LIMIT 1000").bind(start,end),
    env.DB!.prepare("SELECT e.product_id,p.sku,p.name,e.type,e.quantity,e.detail,e.created_at FROM stock_events e JOIN products p ON p.id=e.product_id WHERE e.created_at>=? AND e.created_at<? ORDER BY e.created_at DESC LIMIT 1000").bind(start,end),
    env.DB!.prepare("SELECT amount,method,created_at FROM payments WHERE created_at>=? AND created_at<? ORDER BY created_at DESC LIMIT 1000").bind(start,end),
    env.DB!.prepare("SELECT sku,name,category,variant,on_hand,reserved,on_hand-reserved AS available FROM products ORDER BY sku"),
  ]);
  const rows=sales.results as {order_id:string;total:number;released_at:string;status:string}[];
  const gross=rows.reduce((s,x)=>s+x.total,0),returns=rows.filter(x=>x.status.startsWith("returned")).reduce((s,x)=>s+x.total,0);
  const cash=(payments.results as {amount:number}[]).reduce((s,x)=>s+x.amount,0);
  const summary={releasedOrders:rows.length,grossSales:gross,returnedValue:returns,netSalesAfterReturns:gross-returns,paymentsRecorded:cash,stockMovements:movements.results.length};
  if(url.searchParams.get("format")==="csv"){
    const csv=["order_id,released_at,status,total_php",...rows.map(x=>[x.order_id,x.released_at,x.status,x.total].map(v=>`"${String(v).replaceAll('"','""')}"`).join(","))].join("\r\n");
    return new Response(csv,{headers:{"Content-Type":"text/csv; charset=utf-8","Content-Disposition":`attachment; filename="rydon-sales-${from}-${to}.csv"`,"Cache-Control":"no-store"}});
  }
  return noStore({from,to,summary,sales:rows,movements:movements.results,payments:payments.results,stock:stock.results,notes:"Payments are receipts, not net profit. Returns are shown separately; supplier, labor and other costs are not included."});
}
