import html from "./_fixtures/restaurant.html?raw";
import "./_group.css";
export function Restaurant() {
  return <iframe title="Restaurant design from the real renderer" srcDoc={html} sandbox="" className="template-version-frame" />;
}
