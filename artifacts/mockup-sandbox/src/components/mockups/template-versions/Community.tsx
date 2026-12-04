import html from "./_fixtures/community.html?raw";
import "./_group.css";
export function Community() {
  return <iframe title="Community design from the real renderer" srcDoc={html} sandbox="" className="template-version-frame" />;
}
