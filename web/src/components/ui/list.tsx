import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { Dynamic } from "@solidjs/web";
import { plainListClass } from "./form-styles";

type UIListProps = JSX.HTMLAttributes<HTMLUListElement | HTMLOListElement> & {
  as?: "ul" | "ol";
};

/**
 * A bullet-less list that keeps its list semantics. Panda's preflight sets
 * `list-style: none`, which makes Safari/VoiceOver drop the list role, so the
 * explicit `role="list"` is the point of this component.
 */
export function UIList(props: UIListProps) {
  const rest = omit(props, "as", "class");
  return (
    <Dynamic
      component={props.as ?? "ul"}
      role="list"
      {...rest}
      class={[plainListClass, props.class]}
    />
  );
}
