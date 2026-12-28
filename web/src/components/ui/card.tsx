import type { JSX } from "@solidjs/web";
import { omit } from "solid-js";
import { Dynamic } from "@solidjs/web";
import { css } from "../../../styled-system/css";

const cardClass = css({
  bg: "zodiac.void/72",
  borderColor: "zodiac.gold/22",
  borderRadius: "l3",
  borderWidth: "1px",
  color: "zodiac.cream",
  p: "5",
});

const glassClass = css({
  backdropFilter: "[blur(8px)]",
});

type UICardProps = JSX.HTMLAttributes<HTMLElement> & {
  as?: keyof JSX.IntrinsicElements;
  glass?: boolean;
};

export function UICard(props: UICardProps) {
  const rest = omit(props, "as", "class", "glass");
  return (
    <Dynamic
      component={props.as ?? "section"}
      {...rest}
      class={[cardClass, props.glass && glassClass, props.class]}
    />
  );
}
