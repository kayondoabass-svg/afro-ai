import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { CheckCircle2, AlertCircle, Mail } from "lucide-react";
import { useAuth } from "@/hooks/use-auth";
import { authDestination } from "@/lib/chat-entry";

const COPY: Record<string, { icon: any; title: string; body: string; tone: "ok" | "warn" }> = {
  pending: { icon: Mail, tone: "warn", title: "Verify your email first", body: "Open the confirmation link in your inbox to activate your account. If it hasn't arrived, you can request another below." },
  verifying: { icon: Mail, tone: "warn", title: "Confirming your email…", body: "Please wait while we check your link." },
  ok:      { icon: CheckCircle2, tone: "ok",   title: "Email confirmed!",          body: "Thanks — your email is now verified. You're all set." },
  used:    { icon: CheckCircle2, tone: "ok",   title: "Already confirmed",         body: "This link has already been used. Your email is verified." },
  expired: { icon: AlertCircle,  tone: "warn", title: "This link has expired",     body: "Verification links work for 24 hours. Request a new one from your account." },
  invalid: { icon: AlertCircle,  tone: "warn", title: "Link not recognised",       body: "We couldn't find this verification link. It may have been mistyped." },
  missing: { icon: AlertCircle,  tone: "warn", title: "No token provided",         body: "Open the link from your verification email to confirm your account." },
  signin:  { icon: Mail, tone: "warn", title: "Sign in to finish",         body: "For your safety, confirm from the account you created. Sign in with that password, or with Google or GitHub, and we'll finish confirming your email." },
  error:   { icon: AlertCircle,  tone: "warn", title: "Something went wrong",      body: "We couldn't verify right now. Please try again in a moment." },
};

// Plain wording for what is actually known about the latest email.
const DELIVERY: Record<string, string> = {
  none: "No verification email has been sent yet. Use the button below to send one.",
  sending: "Sending your verification email…",
  accepted: "Your email was handed to the email service. It hasn't confirmed delivery yet.",
  delivered: "Your email reached your mail provider. If it isn't in your inbox, check Spam or Promotions.",
  delayed: "Delivery is delayed by your mail provider. It may still arrive.",
  bounced: "Your mail provider sent the email back. Check the address is spelled correctly, or contact support.",
  complained: "This address reported our email as unwanted, so we can't send to it. Contact support.",
  suppressed: "We can't send to this address because an earlier email bounced or was reported. Contact support.",
  rejected: "The email could not be sent. Please try again later or contact support.",
  uncertain: "We couldn't confirm the email was sent. Check your inbox before sending another.",
};

export function verificationRedirect(search: string): string | null {
  const token = new URLSearchParams(search).get("token");
  return token ? `/api/auth/verify-email?token=${encodeURIComponent(token)}` : null;
}

export default function VerifyEmailPage() {
  const [, setLocation] = useLocation();
  const { user, logout } = useAuth();
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [status, setStatus] = useState<string>("missing");
  const [mail, setMail] = useState<{ email: string; state: string } | null>(null);
  const [checks, setChecks] = useState(0);
  const waiting = status === "pending" && !!user && !user.emailVerified;

  // The first email is sent in the background, so look again for a short while.
  useEffect(() => {
    if (!waiting) return;
    let cancelled = false;
    let timer: number | undefined;
    void (async () => {
      try {
        const response = await fetch("/api/auth/verification-status", { credentials: "include" });
        if (!response.ok) return;
        const data = await response.json();
        if (cancelled || typeof data?.state !== "string") return;
        setMail({ email: data.email, state: data.state });
        if (data.retryAfterSec > 0) setCooldown(current => current || data.retryAfterSec);
        if (["none", "sending", "accepted", "delayed"].includes(data.state) && checks < 8) {
          timer = window.setTimeout(() => setChecks(checks + 1), 5000);
        }
      } catch { /* The general instructions and resend button stay available. */ }
    })();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [waiting, checks]);

  useEffect(() => {
    if (user && !user.emailVerified && window.location.pathname !== "/verify-email") {
      try { sessionStorage.setItem("after_login_redirect", window.location.pathname + window.location.search); } catch { /* Storage unavailable. */ }
    }
    const params = new URLSearchParams(window.location.search);
    const redirect = verificationRedirect(window.location.search);
    if (redirect) {
      setStatus("verifying");
      // Google/GitHub sign-in leaves the saved return address behind; drop it
      // or "Continue" would bring the person back to this link again.
      try {
        if (sessionStorage.getItem("after_login_redirect")?.startsWith("/verify-email")) sessionStorage.removeItem("after_login_redirect");
      } catch { /* Storage unavailable. */ }
      // Support verification emails sent before the backend link was corrected.
      window.location.replace(redirect);
      return;
    }
    const s = params.get("status") || (user && !user.emailVerified ? "pending" : "missing");
    setStatus(s);
    document.title = "Verify your email — Afro AI";
  }, [user]);

  useEffect(() => {
    if (!cooldown) return;
    const timer = window.setTimeout(() => setCooldown(cooldown - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  async function resend() {
    if (sending || cooldown) return;
    setSending(true);
    setMessage("");
    try {
      const response = await fetch("/api/auth/send-verification", { method: "POST", credentials: "include" });
      const data = await response.json();
      if (response.status === 429) setCooldown(data.retryAfterSec || 60);
      if (data.state) setMail(current => current && { ...current, state: data.state });
      if (!response.ok) throw new Error(data.error || "Could not send verification email.");
      if (data.alreadyVerified) {
        window.location.replace(authDestination(sessionStorage.getItem("after_login_redirect")));
        return;
      }
      setCooldown(60);
      setMessage("The email service accepted the request, but we can't confirm it reached your inbox. Check the address you signed up with, then look in Spam or Promotions. It can take a few minutes to arrive.");
      setChecks(0);
      setMail(current => current && { ...current, state: "accepted" });
    } catch (error: any) {
      setMessage(error.message || "Could not send verification email.");
    } finally {
      setSending(false);
    }
  }

  function signInToConfirm() {
    const link = new URLSearchParams(window.location.search).get("link") || "";
    try { sessionStorage.setItem("after_login_redirect", `/verify-email?token=${encodeURIComponent(link)}`); } catch { /* Open the email link again. */ }
    window.location.assign("/login");
  }

  const c = COPY[status] || COPY.error;
  const Icon = c.icon;

  return (
    <div className="min-h-screen flex items-center justify-center bg-background p-6">
      <Card className="max-w-md w-full">
        <CardContent className="p-8 text-center space-y-4">
          <div className={`mx-auto w-14 h-14 rounded-full flex items-center justify-center ${c.tone === "ok" ? "bg-green-500/10 text-green-500" : "bg-amber-500/10 text-amber-500"}`}>
            <Icon className="w-7 h-7" />
          </div>
          <h1 className="text-2xl font-bold font-serif" data-testid="text-verify-title">{c.title}</h1>
          <p className="text-muted-foreground" data-testid="text-verify-body">{waiting && mail ? "Confirm your email to activate your account. The link in the email works for 24 hours." : c.body}</p>
          {waiting && mail && (
            <div className="rounded-md border p-3 text-sm space-y-1 text-left" role="status" data-testid="status-verify-delivery">
              <p className="font-mono break-all">{mail.email}</p>
              <p>{DELIVERY[mail.state] || DELIVERY.uncertain}</p>
              <p className="text-muted-foreground">Wrong address? Sign out and create an account with the correct one.</p>
            </div>
          )}
          {c.tone === "ok" ? (
            <Button className="w-full" onClick={() => window.location.replace(authDestination(sessionStorage.getItem("after_login_redirect")))} data-testid="button-go-dashboard">
              Continue to Afro AI
            </Button>
          ) : status === "signin" ? (
            <div className="space-y-2">
              {user ? <>
                <p className="text-sm">You're signed in to a different account. Sign out, then open the email link again.</p>
                <Button className="w-full" onClick={() => logout()}>Sign out</Button>
              </> : <Button className="w-full" onClick={signInToConfirm} data-testid="button-signin-confirm">Sign in to confirm</Button>}
              <Link href="/forgot-password" className="text-sm text-muted-foreground hover:text-primary block">Didn't choose the password? Reset it first</Link>
            </div>
          ) : (
            <div className="space-y-2">
              {user ? <>
                <Button className="w-full" onClick={resend} disabled={sending || cooldown > 0 || status === "verifying"} data-testid="button-resend-verify">
                  <Mail className="w-4 h-4 mr-2" /> {sending ? "Sending…" : cooldown ? `Resend in ${cooldown}s` : "Resend verification email"}
                </Button>
                <Button variant="ghost" onClick={() => window.location.reload()}>I've verified — check again</Button>
                <Button variant="ghost" onClick={() => logout()}>Sign out</Button>
              </> : <Button className="w-full" onClick={() => setLocation("/login")}>Sign in to request a new link</Button>}
              {message && <p role="status" className="text-sm">{message}</p>}
              <Link href="/" className="text-sm text-muted-foreground hover:text-primary block" data-testid="link-home">Back to home</Link>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
