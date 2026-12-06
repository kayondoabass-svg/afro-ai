import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
const mocks=vi.hoisted(()=>({save:vi.fn(),send:vi.fn(),history:[] as any[]}));
vi.mock("@/hooks/use-auth",()=>({useAuth:()=>({user:{id:"founder",isFounder:true}})}));
vi.mock("@workspace/api-client-react",()=>({
  useGetFounderProgrammeReplies:()=>({data:{recipient:"applicant@example.invalid",sender:"support@example.invalid",replies:mocks.history},
    isLoading:false,isError:false,refetch:vi.fn()}),
  useSaveFounderProgrammeReply:()=>({mutateAsync:mocks.save,isPending:false}),
  useApproveFounderProgrammeReply:()=>({mutateAsync:mocks.send,isPending:false}),
}));
import FounderReply from "@/components/programmes/FounderReply";
const reply={id:"bc61e306-cf8a-499b-8ca7-66dad9083484",revision:1,parentEmailId:8,recipient:"applicant@example.invalid",
  subject:"Re: Account",text:"Please provide details",state:"draft",mailJobId:null,createdAt:"2026-12-06T00:00:00Z",updatedAt:"2026-12-06T00:00:00Z"};
function mount(){
  return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}>
    <FounderReply programme="business" applicationId={3} emails={[{id:8,subject:"Account enquiry"}]} />
  </QueryClientProvider>);
}
beforeEach(()=>{vi.clearAllMocks();mocks.history=[];});
describe("reply beside existing application approval",()=>{
  it("saves typed content and selected email without sending, then requires review",async()=>{
    mocks.save.mockImplementation(async({data}:any)=>({...reply,...data,revision:1,state:"draft",mailJobId:null}));
    mocks.send.mockResolvedValue({...reply,state:"queued",mailJobId:"19"});
    mount();
    fireEvent.click(screen.getByRole("button",{name:"Write reply"}));
    fireEvent.change(screen.getByLabelText("Related email"),{target:{value:"8"}});
    fireEvent.change(screen.getByLabelText("Subject"),{target:{value:reply.subject}});
    fireEvent.change(screen.getByLabelText("Your reply"),{target:{value:reply.text}});
    expect(screen.getByRole("button",{name:"Review & send"})).toBeDisabled();
    fireEvent.click(screen.getByRole("button",{name:"Save draft"}));
    await waitFor(()=>expect(screen.getByRole("button",{name:"Review & send"})).toBeEnabled());
    expect(mocks.save.mock.calls[0][0]).toMatchObject({programme:"business",id:3,data:{parentEmailId:8,text:reply.text}});
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Review & send"}));
    expect(screen.getByRole("dialog")).toHaveTextContent("applicant@example.invalid");
    expect(screen.getByRole("dialog")).toHaveTextContent(reply.text);
    expect(mocks.send).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button",{name:"Approve & send"}));
    await waitFor(()=>expect(mocks.send).toHaveBeenCalledTimes(1));
    expect(mocks.send.mock.calls[0][0].data).toEqual({revision:1,confirmation:"SEND"});
    await waitFor(()=>expect(screen.getByRole("status")).toHaveTextContent("Queued"));
  });
  it("reloads saved drafts and invalidates approval on edits",()=>{
    mocks.history=[reply];
    mount();fireEvent.click(screen.getByRole("button",{name:"Continue draft"}));
    expect(screen.getByLabelText("Your reply")).toHaveValue(reply.text);
    expect(screen.getByRole("button",{name:"Review & send"})).toBeEnabled();
    fireEvent.change(screen.getByLabelText("Your reply"),{target:{value:"Changed message"}});
    expect(screen.getByRole("button",{name:"Review & send"})).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent("Unsaved changes");
  });
  it("renders saved content as text and does not offer sending an uncertain message again",()=>{
    mocks.history=[{...reply,state:"uncertain",mailJobId:"19",text:"<img src=x onerror=alert(1)>"}];
    const view=mount();
    expect(screen.getByText("Needs reconciliation")).toBeInTheDocument();
    expect(view.container.querySelector("img")).toBeNull();
    expect(screen.queryByRole("button",{name:"Continue draft"})).not.toBeInTheDocument();
  });
});
