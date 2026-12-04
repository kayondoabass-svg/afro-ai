import html from "./_fixtures/portfolio.html?raw";
import "./_group.css";
export function Portfolio() {
  return <iframe title="Photography design from the real renderer" srcDoc={html} sandbox="" className="template-version-frame" />;
}
