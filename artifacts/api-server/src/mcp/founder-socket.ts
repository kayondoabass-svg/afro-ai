import type { Server, Socket } from "socket.io";
import type { Pool } from "pg";
import { requireMcpFounder } from "./founder-tools";
import { validDeviceSession } from "../replit_integrations/auth/deviceSessions";

/** Separate namespace: never accepts the shell admin key or emits mail bodies. */
export function registerFounderInboxSocket(io: Server, db: Pool) {
  const inbox=io.of("/founder-inbox");
  const counts=new Map<string,number>();
  async function identity(socket:Socket) {
    const req=socket.request as any, owner=req.user?.claims?.sub;
    if(!owner || typeof req.isAuthenticated!=="function" || !req.isAuthenticated() ||
        !await validDeviceSession(req.user.sid,owner)) throw new Error("Founder session required");
    await requireMcpFounder(owner,db);
    return owner as string;
  }
  inbox.use(async(socket,next)=>{
    try {
      const owner=await identity(socket);
      if((counts.get(owner)||0)>=5)throw new Error("Connection limit reached");
      socket.data.owner=owner;
      next();
    } catch { next(new Error("Verified founder session required")); }
  });
  inbox.on("connection",socket=>{
    const owner=socket.data.owner as string;
    counts.set(owner,(counts.get(owner)||0)+1);
    let last="", busy=false;
    // Database is authoritative, so changes from workers/other processes are not lost.
    const tick=async()=>{
      if(busy || !socket.connected)return;
      busy=true;
      try {
        await identity(socket); // Revocation is checked throughout the connection.
        const value=(await db.query(`SELECT
          (SELECT count(*) FROM programme_events)::text || ':' ||
          (SELECT coalesce(max(updated_at)::text,'') FROM programme_reply_drafts) || ':' ||
          (SELECT concat(count(*),':',count(*) FILTER(WHERE state='queued'),':',
            count(*) FILTER(WHERE state='sending'),':',count(*) FILTER(WHERE state='sent'),':',
            count(*) FILTER(WHERE state='uncertain')) FROM programme_mail_jobs) || ':' ||
          (SELECT coalesce(max(created_at)::text,'') FROM mcp_operations WHERE owner_id=$1) || ':' ||
          (SELECT coalesce(max(finished_at)::text,'') FROM mcp_operations WHERE owner_id=$1) AS revision`,[owner])).rows[0]?.revision;
        if(value!==last) { last=value; socket.emit("founder:inbox:changed",{refresh:true}); }
      } catch { socket.disconnect(true); }
      finally { busy=false; }
    };
    const timer=setInterval(()=>void tick(),8000);
    timer.unref();
    void tick();
    socket.on("disconnect",()=>{
      clearInterval(timer);
      const remaining=(counts.get(owner)||1)-1;
      if(remaining>0)counts.set(owner,remaining);else counts.delete(owner);
    });
  });
}
