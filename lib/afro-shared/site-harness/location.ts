import { plusCodeMapUrl } from "../plus-code";

/** Only receives codes already validated by the manifest schema (letters, digits and "+"). */
export const locationHtml = (code?: string) => code
  ? `<p class="location">Plus Code: <a href="${plusCodeMapUrl(code)}" target="_blank" rel="noopener noreferrer">${code}</a></p>`
  : "";
