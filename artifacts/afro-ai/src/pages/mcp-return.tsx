import { useEffect } from "react";
import { useSearch, Link } from "wouter";
import { CheckCircle2, XCircle } from "lucide-react";

export function safeChatReturnPath(value: string | null, origin = window.location.origin): string {
  if (!value || value.length > 300 || value.startsWith("//") || value.includes("\\")) return "/chat";
  try {
    const url = new URL(value, origin);
    if (url.origin !== origin || url.username || url.password) return "/chat";
    if (url.pathname === "/admin-command") return url.search || url.hash ? "/chat" : "/admin-command";
    if (url.pathname !== "/chat") return "/chat";
    const conversationId = url.searchParams.get("conversationId");
    if (conversationId && !/^[1-9]\d{0,14}$/.test(conversationId)) return "/chat";
    return conversationId ? `/chat?conversationId=${encodeURIComponent(conversationId)}` : "/chat";
  } catch {
    return "/chat";
  }
}

export default function McpReturnPage() {
  const search = useSearch();
  const params = new URLSearchParams(search);
  const status = params.get("result") === "connected" ? "connected" : "cancelled";
  const returnTo = safeChatReturnPath(params.get("returnTo"));

  useEffect(() => {
    try {
      if (window.opener && !window.opener.closed) {
        window.opener.postMessage({ type: "afro-ai:mcp-connection", status }, window.location.origin);
        window.close();
      }
    } catch { /* Keep the manual return link available if the browser blocks window messaging. */ }
  }, [status]);

  const connected = status === "connected";
  const command = returnTo === "/admin-command";
  const place = command ? "Command Centre" : "chat";
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-xl items-center px-4 py-10">
      <section className="w-full rounded-2xl border border-border bg-card p-6 text-center shadow-sm sm:p-8">
        {connected
          ? <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" aria-hidden="true" />
          : <XCircle className="mx-auto h-10 w-10 text-muted-foreground" aria-hidden="true" />}
        <h1 className="mt-4 text-2xl font-semibold">{connected ? "Services connected" : "Connection cancelled"}</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {connected ? command ? "Your selected founder permissions are ready in the Command Centre." : "Your selected services are ready in the Afro AI chat you started from." : `No service access was added. You can return to the ${place} and try again whenever you’re ready.`}
        </p>
        <Link href={returnTo} className="mt-6 inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
          Return to {place}
        </Link>
      </section>
    </main>
  );
}
