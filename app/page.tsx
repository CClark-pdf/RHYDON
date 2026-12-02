"use client";
import { useEffect,useState } from "react";
import Operations from "./operations";
import CustomerPortal from "./customer";

type Actor={role:"owner"|"staff"|"customer"|"guest";userId:string|null;email:string|null;displayName:string};
export default function Home() {
  const [actor,setActor]=useState<Actor|null>(null),[error,setError]=useState("");
  useEffect(()=>{fetch("/api/me",{cache:"no-store"}).then(async r=>{const result=await r.json() as Actor & {error?:string};if(!r.ok)throw Error(result.error||"Unable to load account");setActor(result);}).catch(e=>setError(e.message));},[]);
  if(error) return <main className="portal-center"><h1>Rydon Optical Clinic</h1><p role="alert">{error}</p><button className="primary" onClick={()=>location.reload()}>Try again</button></main>;
  if(!actor) return <main className="portal-center" aria-live="polite"><h1>Rydon Optical Clinic</h1><p>Loading workspace…</p></main>;
  if(actor.role==="owner"||actor.role==="staff") return <Operations role={actor.role}/>;
  return <CustomerPortal actor={actor}/>;
}
