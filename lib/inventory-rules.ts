export type RuleConfig={version:number;min_history_days:number;fast_velocity:number;slow_velocity:number};
export type RuleProduct={id:number;sku:string;name:string;on_hand:number;reserved:number;lead_days:number;safety_stock:number;target_coverage_days:number;history_start_date:string|null;stockout_days_30:number};
export type RuleResult={productId:number;priority:string;movement:string;suggestedQuantity:number|null;reason:string;inputs:{sku:string;available:number;salesUnits:number;observationDays:number;velocity:number|null;coverageDays:number|null;reorderPoint:number|null;targetStock:number|null;leadDays:number;safetyStock:number;targetCoverageDays:number;stockoutDays:number;historyStartDate:string|null}};
export function evaluateRule(p:RuleProduct,salesUnits:number,config:RuleConfig,today:string):RuleResult{
  const available=p.on_hand-p.reserved;
  const days=p.history_start_date?Math.floor((Date.parse(`${today}T00:00:00Z`)-Date.parse(`${p.history_start_date}T00:00:00Z`))/86400000)+1:0;
  const D=Math.min(30,days);
  const base={sku:p.sku,available,salesUnits,observationDays:D,velocity:null as number|null,coverageDays:null as number|null,reorderPoint:null as number|null,targetStock:null as number|null,leadDays:p.lead_days,safetyStock:p.safety_stock,targetCoverageDays:p.target_coverage_days,stockoutDays:p.stockout_days_30,historyStartDate:p.history_start_date};
  const result=(priority:string,movement:string,suggestedQuantity:number|null,reason:string,inputs=base):RuleResult=>({productId:p.id,priority,movement,suggestedQuantity,reason,inputs});
  if(!p.history_start_date||!Number.isFinite(days)||days<config.min_history_days||p.stockout_days_30>0||available<0||salesUnits<0||p.lead_days<0||p.safety_stock<0||p.target_coverage_days<1||config.min_history_days<1)
    return result("review_required","unknown",null,"Historical coverage, stockout period or approved parameters need review before a quantity can be calculated.");
  const velocity=salesUnits/D;
  const movement=salesUnits===0?"zero":velocity>=config.fast_velocity/100?"fast":velocity<=config.slow_velocity/100?"slow":"normal";
  if(salesUnits===0)return result("review_demand",movement,null,"No sales in a complete observation window; review demand rather than assume a reorder quantity.",{...base,velocity:0});
  const coverage=available/velocity,R=Math.ceil(velocity*p.lead_days+p.safety_stock),U=Math.ceil(velocity*(p.lead_days+p.target_coverage_days)+p.safety_stock),qty=Math.max(0,U-available);
  const inputs={...base,velocity,coverageDays:coverage,reorderPoint:R,targetStock:U};
  if(available===0||coverage<=p.lead_days)return result("high",movement,qty,`Critical: ${available} available; ${coverage.toFixed(1)} days of cover against ${p.lead_days}-day lead time.`,inputs);
  if(available<=R)return result("medium",movement,qty,`Reorder point ${R} reached; suggest ${qty} units to cover lead time and target days.`,inputs);
  if(movement==="slow")return result("review_excess",movement,null,"Slow movement with stock above the reorder point; review purchasing and possible excess.",inputs);
  return result("monitor",movement,0,`Available stock exceeds reorder point ${R}; continue monitoring.`,inputs);
}
