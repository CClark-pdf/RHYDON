"use client";
import { useEffect,useState } from "react";
import Link from "next/link";
import { Eye,Glasses,Users } from "lucide-react";
import Operations from "./operations";
import CustomerPortal from "./customer";

type Role="owner"|"staff"|"optometrist"|"customer"|"guest";
type Actor={role:Role;userId:string|null;email:string|null;displayName:string};
type Kind="customer"|"operations";
const path=(kind:Kind)=>kind==="customer"?"/customer":"/operations";
const label=(kind:Kind)=>kind==="customer"?"Customer":"Staff & Admin";
export default function PortalAccess({kind,login=false}:{kind:Kind;login?:boolean}){
  const [actor,setActor]=useState<Actor|null>(null),[error,setError]=useState("");
  useEffect(()=>{fetch("/api/me",{cache:"no-store"}).then(async r=>{const result=await r.json() as Actor & {error?:string};if(!r.ok)throw Error(result.error||"Unable to load account");setActor(result);}).catch(e=>setError(e instanceof Error?e.message:"Unable to load account"));},[]);
  if(error)return <Gate kind={kind} title="Account unavailable" detail={error} action="Try again" href={kind==="customer"?"/customer/login":"/operations/login"}/>;
  if(!actor)return <main className="portal-center" aria-live="polite"><h1>Rydon Optical Clinic</h1><p>Checking access…</p></main>;
  const allowed=kind==="customer"?actor.role==="customer":actor.role==="owner"||actor.role==="staff"||actor.role==="optometrist";
  if(login){
    if(allowed)return <Gate kind={kind} title="You’re signed in" detail={`Continue to your ${label(kind).toLowerCase()} portal.`} action="Open portal" href={path(kind)}/>;
    if(actor.role!=="guest")return <WrongPortal kind={kind} actor={actor}/>;
    return <Gate kind={kind} title={kind==="customer"?"Customer sign in":"Staff & Admin sign in"} detail={kind==="customer"?"Sign in to request appointments and see your own bookings. You can browse the catalog without signing in.":"Sign in with the account approved by the clinic owner. Only the owner or invited staff can access this workspace."} action="Sign in with ChatGPT" href={`/signin-with-chatgpt?return_to=${encodeURIComponent(path(kind))}`} external secondary={kind==="customer"?{label:"Browse catalog",href:"/customer"}:undefined}/>;
  }
  if(allowed)return kind==="customer"?<CustomerPortal actor={actor}/>:<Operations role={actor.role as "owner"|"staff"|"optometrist"}/>;
  if(kind==="customer"&&actor.role==="guest")return <CustomerPortal actor={actor}/>;
  if(actor.role!=="guest")return <WrongPortal kind={kind} actor={actor}/>;
  return <Gate kind="operations" title="Clinic access required" detail="Sign in with your staff or admin account to continue." action="Go to Staff & Admin sign in" href="/operations/login"/>;
}
function WrongPortal({kind,actor}:{kind:Kind;actor:Actor}){
  const other=kind==="customer"?"operations":"customer";
  return <Gate kind={kind} title="This account uses the other portal" detail={kind==="customer"?"Your account has clinic access. Open the staff and admin workspace, or sign out to use a customer account.":"This account has customer access. Ask the clinic owner to invite your email if you need staff access."} action={`Go to ${label(other)}`} href={path(other)} secondary={{label:"Sign out and switch account",href:`/signout-with-chatgpt?return_to=${encodeURIComponent(path(kind)+"/login")}`,external:true}} email={actor.email||undefined}/>;
}
function Gate({kind,title,detail,action,href,external=false,secondary,email}:{kind:Kind;title:string;detail:string;action:string;href:string;external?:boolean;secondary?:{label:string;href:string;external?:boolean};email?:string}){
  const Icon=kind==="customer"?Glasses:Users;
  return <main className="login-page"><div className="login-card"><Link href="/" className="brand login-brand"><span className="brand-mark"><Eye size={25}/></span><span><strong>RYDON</strong><small>OPTICAL CLINIC</small></span></Link><span className="choice-icon"><Icon size={28}/></span><p className="eyebrow">{label(kind).toUpperCase()} PORTAL</p><h1>{title}</h1><p>{detail}</p>{email&&<p className="login-email">Signed in as {email}</p>}<a className="primary full" href={href} target={external?"_top":undefined}>{action}</a>{secondary&&<a className="login-secondary" href={secondary.href} target={secondary.external?"_top":undefined}>{secondary.label}</a>}<Link href="/" className="login-back">Choose a different portal</Link></div></main>;
}
