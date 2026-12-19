import { createSignal, flush } from "solid-js";
import { render } from "@solidjs/web";
import { Markdown } from "../../src/components/ui/markdown";
import "../../src/index.css";
import "../../styled-system/styles.css";
import "@fontsource/cormorant-garamond/400.css";
import "@fontsource/jetbrains-mono/400.css";

declare global {
  interface Window {
    setMarkdown(content: string): void;
  }
}

const [content, setContent] = createSignal("");
const mount = document.getElementById("markdown");
if (!mount) throw new Error("Missing Markdown fixture mount");
render(() => <Markdown content={content()} />, mount);
window.setMarkdown = (value) => {
  flush(() => setContent(value));
};
