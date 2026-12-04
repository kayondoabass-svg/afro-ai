import html from "./_fixtures/current.html?raw";
import "./_group.css";

/** Exact pre-change renderer output; isolated from later main-app edits. */
export function Current() {
  return <iframe title="Current template layout" srcDoc={html} sandbox="" className="template-version-frame" />;
}
