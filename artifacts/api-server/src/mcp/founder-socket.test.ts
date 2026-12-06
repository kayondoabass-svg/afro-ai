// @vitest-environment node
import { beforeEach,afterEach,describe,it,expect,vi } from "vitest";
import { createServer } from "node:http";
import { Server } from "socket.io";
import { io as connect, type Socket } from "socket.io-client";
const mocks=vi.hoisted(()=>({session:vi.fn(),founder:vi.fn()}));
vi.mock("../db",()=>({pool:{}}));
vi.mock("./founder-tools",()=>({requireMcpFounder:mocks.founder}));
vi.mock("../replit_integrations/auth/deviceSessions",()=>({validDeviceSession:mocks.session}));
import { registerFounderInboxSocket } from "./founder-socket";
describe("founder inbox namespace",()=>{
  let server:Server,url:string;
  const sockets:Socket[]=[];
  beforeEach(async()=>{
    mocks.session.mockResolvedValue(true);mocks.founder.mockResolvedValue(undefined);
    const http=createServer();
    server=new Server(http,{path:"/shell-ws",transports:["websocket"]});
    server.engine.use((req:any,_res:any,next:any)=>{
      if(req.headers["x-test-user"]) {
        req.user={claims:{sub:req.headers["x-test-user"]},sid:"test-session"};
        req.isAuthenticated=()=>true;
      }
      next();
    });
    registerFounderInboxSocket(server,{query:async()=>({rows:[{revision:"1"}]})} as any);
    await new Promise<void>(r=>http.listen(0,"127.0.0.1",r));
    url=`http://127.0.0.1:${(http.address() as any).port}/founder-inbox`;
  });
  afterEach(async()=>{
    for(const s of sockets.splice(0))s.disconnect();
    await new Promise<void>(r=>server.close(()=>r()));
  });
  function client(owner?:string) {
    const s=connect(url,{path:"/shell-ws",transports:["websocket"],autoConnect:false,forceNew:true,reconnection:false,
      extraHeaders:owner?{"x-test-user":owner}:{},auth:{adminKey:"must-not-grant-inbox-access"}});
    sockets.push(s);return s;
  }
  it("rejects anonymous shell-key callers",async()=>{
    const s=client(), denied=new Promise<Error>(r=>s.once("connect_error",r));
    s.connect();expect((await denied).message).toMatch(/founder/i);
    expect(s.connected).toBe(false);
  });
  it("rejects expired sessions and ordinary accounts",async()=>{
    mocks.session.mockResolvedValueOnce(false);
    const s=client("owner"), denied=new Promise<Error>(r=>s.once("connect_error",r));
    s.connect();await denied;expect(s.connected).toBe(false);
    mocks.founder.mockRejectedValueOnce(new Error("not founder"));
    const other=client("other"), deniedOther=new Promise<Error>(r=>other.once("connect_error",r));
    other.connect();await deniedOther;expect(other.connected).toBe(false);
  });
  it("emits only refresh metadata and no mail or shell content",async()=>{
    const s=client("owner"), notice=new Promise<unknown>(r=>s.once("founder:inbox:changed",r));
    s.connect();expect(await notice).toEqual({refresh:true});
    expect(s.connected).toBe(true);
    expect(mocks.founder).toHaveBeenCalledWith("owner",expect.anything());
  });
});
