import { env } from "cloudflare:workers";

export type Schedule={open_hour:number;close_hour:number;slot_minutes:number;slot_capacity:number;weekdays:string};
export const defaultSchedule:Schedule={open_hour:9,close_hour:18,slot_minutes:30,slot_capacity:3,weekdays:"1,2,3,4,5,6"};
export async function schedule():Promise<Schedule> {
  return (await env.DB!.prepare("SELECT open_hour,close_hour,slot_minutes,slot_capacity,weekdays FROM clinic_settings WHERE id=1").first<Schedule>())||defaultSchedule;
}
export function validSchedule(s:Schedule) {
  const days=s.weekdays.split(",").map(Number);
  return Number.isInteger(s.open_hour)&&s.open_hour>=6&&s.open_hour<=20&&Number.isInteger(s.close_hour)&&s.close_hour>s.open_hour&&s.close_hour<=22&&
    [15,30,60].includes(s.slot_minutes)&&Number.isInteger(s.slot_capacity)&&s.slot_capacity>=1&&s.slot_capacity<=10&&
    days.length>=1&&days.length<=7&&days.every(n=>Number.isInteger(n)&&n>=0&&n<=6)&&new Set(days).size===days.length;
}
export function localDate(time:Date) { return time.toLocaleDateString("en-CA",{timeZone:"Asia/Manila"}); }
export function bookingTime(date:string,time:string,s:Schedule) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)||!/^\d{2}:\d{2}$/.test(time)) return null;
  const [hour,minute]=time.split(":").map(Number);
  if (hour<s.open_hour||hour>=s.close_hour||minute<0||minute>=60||(hour*60+minute-s.open_hour*60)%s.slot_minutes!==0||hour*60+minute+s.slot_minutes>s.close_hour*60) return null;
  const parsed=new Date(`${date}T${time}:00+08:00`);
  if (!Number.isFinite(parsed.getTime())||localDate(parsed)!==date||parsed.getTime()<Date.now()+60_000||parsed.getTime()>Date.now()+90*86400000) return null;
  const weekday=new Date(`${date}T12:00:00+08:00`).getUTCDay(); // UTC date is same calendar day at Philippine noon.
  if (!s.weekdays.split(",").includes(String(weekday))) return null;
  return parsed.toISOString();
}
