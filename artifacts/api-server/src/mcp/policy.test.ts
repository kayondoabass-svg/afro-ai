// @vitest-environment node
import { describe,it,expect } from "vitest";
import { canonicalJson,digest,needScope,validRedirect,resourceSelections,type McpGrant,SCOPES } from "./policy";
const g:McpGrant={id:"connection",owner_id:"owner",client_id:"client",scopes:["chatbots:read"],
  resources:{auth:[],chatbots:["1"],ussd:[],create:[]},expires_at:new Date(Date.now()+10000),revoked_at:null};
describe("MCP policy contracts",()=>{
  it("preserves semantic hashes regardless of object property order",()=>{
    expect(digest(canonicalJson({b:2,a:{z:3,x:1}}))).toBe(digest(canonicalJson({a:{x:1,z:3},b:2})));
    expect(digest(canonicalJson({a:[1,2]}))).not.toBe(digest(canonicalJson({a:[2,1]})));
  });
  it.each(["javascript:alert(1)","https://u:p@example.com/cb","https://example.com/cb#token","http://example.com/callback"])("rejects unsafe callback %s",value=>{
    expect(validRedirect(value)).toBe(false);
  });
  it.each(["https://client.example/callback","http://127.0.0.1:4000/callback","http://localhost:5555/callback"])("allows explicit callback %s",value=>{
    expect(validRedirect(value)).toBe(true);
  });
  it("requires a product-specific permission plus the exact shared resource",()=>{
    expect(()=>needScope(g,"chatbots","read","1")).not.toThrow();
    expect(()=>needScope(g,"chatbots","read","2")).toThrow();
    expect(()=>needScope(g,"chatbots","write","1")).toThrow();
    expect(()=>needScope(g,"auth","read","1")).toThrow();
    expect(()=>needScope({...g,scopes:["chatbots:write"]},"chatbots","write",undefined,true)).toThrow();
  });
  it("bounds and validates selected project identifiers rather than granting wildcards",()=>{
    expect(resourceSelections.safeParse({...g.resources,chatbots:["*"]}).success).toBe(false);
    expect(resourceSelections.safeParse({...g.resources,chatbots:Array(101).fill("1")}).success).toBe(false);
    expect(SCOPES.includes("auth:test")).toBe(false);
  });
});
