import { actorFor, noStore } from "../../../lib/roles";
export const runtime = "edge";
export async function GET(request: Request) {
  try { return noStore(await actorFor(request)); }
  catch { return noStore({error:"Account data is unavailable."},503); }
}
