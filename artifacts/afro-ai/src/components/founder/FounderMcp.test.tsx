import { beforeEach, describe, expect, it, vi } from "vitest";
import { render,screen,fireEvent,waitFor } from "@testing-library/react";
import { QueryClient,QueryClientProvider } from "@tanstack/react-query";
const mocks=vi.hoisted(()=>({decide:vi.fn(),operations:[] as any[],scopes:["founder:read","founder:reply"],founder:true}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({user:{id:"test-owner",isFounder:mocks.founder}})}));
vi.mock("@/components/programmes/FounderReply",()=>({default:()=>null}));
vi.mock("socket.io-client",()=>({io:()=>({on:vi.fn(),removeAllListeners:vi.fn(),disconnect:vi.fn(),io:{on:vi.fn(),removeAllListeners:vi.fn()}})}));
vi.mock("@workspace/api-client-react",async original=>{
  const actual=await original<any>();
  return {...actual,
    useGetProductChatConnection:()=>({data:{connected:true,scopes:mocks.scopes},refetch:vi.fn()}),
    useGetMcpManagement:()=>({data:{operations:mocks.operations},refetch:vi.fn()}),
    useConnectProductChat:()=>({mutateAsync:vi.fn()}),
    useDisconnectProductChat:()=>({mutateAsync:vi.fn()}),
    useRequestFounderMcpAction:()=>({mutateAsync:vi.fn()}),
    useDecideMcpOperation:()=>({mutateAsync:mocks.decide,isPending:false}),
    useGetFounderProgrammeReplies:()=>({data:{replies:[]}}),
  };
});
import FounderMcp,{ buildSendArgs, hasFounderReplyScope } from "./FounderMcp";
import { safeChatReturnPath } from "@/pages/mcp-return";

describe("FounderMcp helpers", () => {
  beforeEach(()=>{
    mocks.operations=[];mocks.scopes=["founder:read","founder:reply"];mocks.founder=true;
    mocks.decide.mockReset().mockResolvedValue({status:"succeeded"});
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue({ok:true,json:async()=>({items:[]})}));
  });
  const view=()=>render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><FounderMcp/></QueryClientProvider>);
  it("builds send args only from saved history", () => {
    const reply = { id: "r1", revision: 3, parentEmailId: null, recipient: "a@x.org", subject: "S", text: "T",
      state: "draft", mailJobId: null, createdAt: "", updatedAt: "" } as never;
    expect(buildSendArgs("business", 7, reply, "team@afro")).toEqual({ programme: "business", applicationId: 7,
      replyId: "r1", revision: 3, recipient: "a@x.org", subject: "S", text: "T", sender: "team@afro" });
  });
  it("requires founder:reply", () => {
    expect(hasFounderReplyScope(["founder:read"])).toBe(false);
    expect(hasFounderReplyScope(["founder:reply"])).toBe(true);
  });
  it("explains permissions plainly and keeps the mobile connect action wrappable", () => {
    view();
    expect(screen.getByText("Read applications:")).toBeInTheDocument();
    expect(screen.getByText("Draft replies:")).toBeInTheDocument();
    expect(screen.getByText("Send approved replies:")).toBeInTheDocument();
    expect(screen.getByTestId("button-founder-connect")).toHaveClass("w-full", "whitespace-normal");
    expect(screen.getByTestId("text-gmail-not-connected")).toHaveTextContent("not connected");
    expect(mocks.decide).not.toHaveBeenCalled();
  });
  it("allows exact /admin-command return only", () => {
    const o = "https://a.test";
    expect(safeChatReturnPath("/admin-command", o)).toBe("/admin-command");
    expect(safeChatReturnPath("/admin-command?x=1", o)).toBe("/chat");
    expect(safeChatReturnPath("https://evil.test/admin-command", o)).toBe("/chat");
  });
  it("renders exact arguments as text and never approves on opening",async()=>{
    mocks.operations=[{id:"review-one",tool:"founder_reply_send",status:"pending",impact:"Queues an email",
      expiresAt:new Date(Date.now()+60000).toISOString(),argsJson:JSON.stringify({text:"<b>Untrusted email body</b>",recipient:"applicant@example.invalid"})}];
    view();
    expect(screen.getByTestId("text-op-args-review-one")).toHaveTextContent("<b>Untrusted email body</b>");
    expect(screen.getByTestId("text-op-args-review-one").querySelector("b")).toBeNull();
    expect(mocks.decide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("button-approve-op-review-one"));
    await waitFor(()=>expect(mocks.decide).toHaveBeenCalledWith({id:"review-one",data:{approve:true}}));
  });
  it("does not allow approving an expired request",()=>{
    mocks.operations=[{id:"expired",tool:"founder_reply_save",status:"pending",
      expiresAt:new Date(0).toISOString(),argsJson:"{}"}];
    view();expect(screen.getByTestId("button-approve-op-expired")).toBeDisabled();
    expect(screen.getByText(/saves the displayed draft only/)).toBeInTheDocument();
  });
  it("does not render founder controls for another account",()=>{
    mocks.founder=false;view();expect(screen.queryByTestId("founder-mcp")).toBeNull();
  });
});
